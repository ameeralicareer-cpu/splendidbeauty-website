# Restore an encrypted backup into a DISPOSABLE local PostgreSQL on this Windows computer (never into Supabase) and check it.
#   powershell -ExecutionPolicy Bypass -File restore-test-windows.ps1 -File C:\Users\you\splendid-backups\sb-staging-....sql.enc
# Needs PostgreSQL 15+ (winget install --id PostgreSQL.PostgreSQL.17 -e). Run it in a NORMAL (not administrator) PowerShell window.
# The passphrase is typed at a hidden prompt. The temporary folder (database, logs, decrypted copy) is always deleted at the end.
# Every external program runs with a time limit, its exit code is checked, and its output goes to log files that are shown (redacted) on failure.
param([Parameter(Mandatory = $true)][string]$File, [int]$StepTimeoutSec = 600, [switch]$KeepFolderOnFailure)
$ErrorActionPreference = 'Stop'
$script:T0 = Get-Date
function Say([string]$m) { Write-Host ('[{0,5:N0}s] {1}' -f ((Get-Date) - $script:T0).TotalSeconds, $m) }
function Read-Secret([string]$Prompt) { $s = Read-Host -AsSecureString $Prompt; $b = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($s); try { [Runtime.InteropServices.Marshal]::PtrToStringBSTR($b) } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($b) } }
# Finds one PostgreSQL program and always returns a single plain string path (or $null). Order: PATH, PGBIN, the PostgreSQL service's own folder, then explicit install folders.
function Find-PgTool([string]$Tool) {
  $tried = New-Object System.Collections.Generic.List[string]
  $dirs = New-Object System.Collections.Generic.List[string]
  $cmd = @(Get-Command $Tool -CommandType Application -ErrorAction SilentlyContinue) | Select-Object -First 1
  if ($cmd -and $cmd.Source) { $tried.Add("PATH -> $($cmd.Source)"); if ([IO.File]::Exists([string]$cmd.Source)) { return [string]$cmd.Source } } else { $tried.Add('PATH -> not found') }
  if ($env:PGBIN) { $dirs.Add([string]$env:PGBIN) }
  try { foreach ($svc in @(Get-CimInstance Win32_Service -Filter "Name like 'postgresql%'" -ErrorAction SilentlyContinue)) { if ($svc.PathName -match '"([^"]+\\bin)\\[^"\\]+\.exe"') { $dirs.Add($Matches[1]) } } } catch { }
  foreach ($root in @($env:ProgramFiles, ${env:ProgramFiles(x86)}, 'C:\Program Files', 'C:\Program Files (x86)')) { if ($root) { foreach ($v in 18, 17, 16, 15, 14, 13) { $dirs.Add((Join-Path $root "PostgreSQL\$v\bin")) } } }
  foreach ($d in ($dirs | Select-Object -Unique)) { $f = Join-Path $d "$Tool.exe"; if ([IO.File]::Exists($f)) { return [string]$f } else { $tried.Add("missing: $f") } }
  $script:ToolTrail[$Tool] = ($tried -join "`n      ")
  return $null
}
function Redact([string]$t) { if (-not $t) { return '' }; $t = $t -replace '(?im)^(CONTEXT:\s+COPY [^,]+, line \d+).*$', '$1: [row data redacted]'; $t = $t -replace '(?im)^(DETAIL:\s+Failing row contains).*$', '$1 [row data redacted]'; $t = $t -replace '(?im)^(.*\bKey \([a-z_]+\)=\()[0-9a-f-]{36}(\).*)$', '$1[id]$2'; if ($script:Pass) { $t = $t.Replace($script:Pass, '[redacted]') }; $t = $t -replace '(?i)(password|passphrase)\s*[=:]\s*\S+', '$1=[redacted]'; $t.Replace(('Users\' + $env:USERNAME), 'Users\[user]') }
function Show-Logs([string[]]$Paths) { foreach ($p in $Paths) { if ($p -and (Test-Path $p)) { Write-Host "---- $(Split-Path $p -Leaf) (last lines, redacted) ----" -ForegroundColor Yellow; Redact ((Get-Content $p -Tail 25 -ErrorAction SilentlyContinue) -join "`n") | Write-Host } } }
# Kills a process tree without ever waiting more than 15 seconds.
function Stop-Tree([int]$ProcessId) { try { $k = Start-Process -FilePath "$env:SystemRoot\System32\taskkill.exe" -ArgumentList "/PID $ProcessId /T /F" -WindowStyle Hidden -PassThru; $null = $k.Handle; if (-not $k.WaitForExit(15000)) { $k.Kill() } } catch { } }
function Quote([string]$s) { if ($s -match '[\s"]') { '"' + $s.Replace('"', '\"') + '"' } else { $s } }

# Runs one program with a time limit. Output goes to files (never to a pipe that a child could hold open). Throws on timeout or non-zero exit.
function Run([string]$Label, [string]$Exe, [string[]]$Arguments, [int]$TimeoutSec, [switch]$AllowFail) {
  $o = Join-Path $script:Dir ("$Label.out.log"); $e = Join-Path $script:Dir ("$Label.err.log")
  Say "$Label ..."
  $p = Start-Process -FilePath $Exe -ArgumentList (($Arguments | ForEach-Object { Quote $_ }) -join ' ') -NoNewWindow -PassThru -RedirectStandardOutput $o -RedirectStandardError $e
  $null = $p.Handle   # keeps the exit code readable in Windows PowerShell 5.1
  if (-not $p.WaitForExit($TimeoutSec * 1000)) {
    Stop-Tree $p.Id
    Show-Logs @($o, $e); throw "$Label did not finish within $TimeoutSec seconds and was stopped."
  }
  $code = $p.ExitCode
  if ($code -ne 0 -and -not $AllowFail) { Show-Logs @($o, $e); throw "$Label failed (exit code $code)." }
  Say "$Label done (exit code $code)"
  return @{ Code = $code; Out = $o; Err = $e }
}
function Psql([string]$Label, [string[]]$Extra, [int]$TimeoutSec = 120) {
  Run $Label $script:psql (@('-X', '-q', '-h', '127.0.0.1', '-p', "$script:Port", '-U', 'postgres', '-v', 'ON_ERROR_STOP=1') + $Extra) $TimeoutSec
}
function Q([string]$Label, [string]$Sql) { $r = Psql $Label @('-t', '-A', '-d', 'restored', '-c', $Sql); ((Get-Content $r.Out -Raw) + '').Trim() }

# ---- checks before anything is created ----
if (([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
  throw 'This window is running as Administrator. PostgreSQL refuses to start that way. Close it and open a normal PowerShell window.'
}
if (-not (Test-Path $File)) { throw "Backup file not found: $File" }
$script:ToolTrail = @{}; $tools = [ordered]@{}; $missing = @()
foreach ($t in 'initdb', 'postgres', 'pg_ctl', 'psql') {
  $path = Find-PgTool $t
  if ($path) { $ver = ''; try { $ver = ((& $path --version 2>&1 | Out-String).Trim()) } catch { $ver = '(could not run --version: ' + $_.Exception.Message + ')' }; $tools[$t] = $path; Write-Host ("  [ok]      {0,-9} {1}   {2}" -f $t, $path, $ver) }
  else { $missing += $t; Write-Host ("  [MISSING] {0,-9} searched:`n      {1}" -f $t, $script:ToolTrail[$t]) -ForegroundColor Red }
}
if ($missing.Count -gt 0) { throw ('These PostgreSQL programs were not found: ' + ($missing -join ', ') + '. PostgreSQL is not reinstalled by this script. Run  Get-Command ' + $missing[0] + '  and send the output, or set  $env:PGBIN = "C:\Program Files\PostgreSQL\17\bin"  and run again.') }
$initdb = $tools['initdb']; $postgres = $tools['postgres']; $pgctl = $tools['pg_ctl']; $script:psql = $tools['psql']
$shim = Join-Path $PSScriptRoot '..\supabase\test-support\supabase_restore_shim.sql'
if (-not (Test-Path $shim)) { throw 'Run this from a clone of the repository (the Supabase compatibility file is missing).' }
Say ('PostgreSQL tools: ' + (Split-Path (Split-Path $postgres) -Parent | Split-Path -Leaf) + '  PowerShell ' + $PSVersionTable.PSVersion)
if (Test-Path "$File.sha256") { $want = ((Get-Content "$File.sha256" -Raw).Trim() -split '\s+')[0]; if ((Get-FileHash -Algorithm SHA256 $File).Hash.ToLower() -ne $want) { throw 'CHECKSUM MISMATCH: the backup file is damaged.' }; Say 'Checksum OK.' }
else { Say 'No .sha256 file next to the backup; skipping the checksum.' }

$savedPg = @{}; foreach ($v in @(Get-ChildItem Env: | Where-Object { $_.Name -like 'PG*' })) { $savedPg[$v.Name] = $v.Value; Remove-Item "Env:$($v.Name)" -ErrorAction SilentlyContinue }
$env:PGCONNECT_TIMEOUT = '10'
$script:Pass = Read-Secret 'Backup passphrase (hidden)'
$script:Dir = Join-Path ([IO.Path]::GetTempPath()) ('sb-restore-' + [guid]::NewGuid().ToString('N').Substring(0, 12)); New-Item -ItemType Directory -Path $script:Dir | Out-Null
$listener = New-Object Net.Sockets.TcpListener([Net.IPAddress]::Parse('127.0.0.1'), 0); $listener.Start(); $script:Port = $listener.LocalEndpoint.Port; $listener.Stop()
$server = $null; $failed = $true
try {
  Say "Temporary folder: $script:Dir   (port $script:Port, local only)"
  # 1. decrypt first, so a wrong passphrase fails in seconds, before any database is created
  Say 'Decrypting (the file is read only; the decrypted copy stays in the temporary folder) ...'
  $fs = [IO.File]::OpenRead($File); $head = New-Object byte[] 16; [void]$fs.Read($head, 0, 16)
  if ([Text.Encoding]::ASCII.GetString($head, 0, 8) -ne 'Salted__') { $fs.Dispose(); throw 'Not an encrypted backup file.' }
  $kdf = New-Object System.Security.Cryptography.Rfc2898DeriveBytes($script:Pass, [byte[]]$head[8..15], 200000, [System.Security.Cryptography.HashAlgorithmName]::SHA256); $kv = $kdf.GetBytes(48)
  $aes = [System.Security.Cryptography.Aes]::Create(); $aes.Mode = 'CBC'; $aes.Padding = 'PKCS7'; $aes.Key = [byte[]]$kv[0..31]; $aes.IV = [byte[]]$kv[32..47]
  $appSql = Join-Path $script:Dir 'app.sql'; $authSql = Join-Path $script:Dir 'auth.sql'; $utf8 = New-Object Text.UTF8Encoding($false)
  $mark = '-- SB-SECTION: auth-data (users, identities, mfa_factors)'
  $lines = 0; $complete = 0; $sawMark = $false; $sawUsers = $false
  try {
    $cs = New-Object Security.Cryptography.CryptoStream($fs, $aes.CreateDecryptor(), 'Read'); $sr = New-Object IO.StreamReader($cs, $utf8)
    $swApp = New-Object IO.StreamWriter($appSql, $false, $utf8); $swAuth = New-Object IO.StreamWriter($authSql, $false, $utf8); $sw = $swApp
    while (($line = $sr.ReadLine()) -ne $null) {
      $lines++
      if ($line -ceq $mark) { $sw = $swAuth; $sawMark = $true; continue }
      if ($sw -eq $swApp -and $line -eq 'CREATE SCHEMA public;') { continue }   # the shim already creates it
      if ($line -like '-- PostgreSQL database dump complete*') { $complete++ }
      if ($line -like 'COPY auth.users *') { $sawUsers = $true }
      $sw.WriteLine($line)
    }
  } catch { throw 'Wrong passphrase or damaged file (decryption failed).' } finally { if ($swApp) { $swApp.Dispose() }; if ($swAuth) { $swAuth.Dispose() }; $fs.Dispose() }
  if ($lines -lt 10) { throw 'Decrypted file is empty or too short: wrong passphrase?' }
  if (-not ($complete -eq 2 -and $sawMark -and $sawUsers)) { throw 'This file is not a complete two-section backup (an older backup without sign-in records, or an interrupted one). It cannot be restored with its foreign keys intact. Take a new backup with the current backup-windows.ps1. The old file is not changed.' }
  Say ("Decrypted: $lines lines, both sections complete, " + [math]::Round(((Get-Item $appSql).Length + (Get-Item $authSql).Length) / 1MB, 1) + ' MB (temporary, deleted at the end)')

  # 2. disposable database cluster
  $null = Run 'initdb' $initdb @('-D', "$script:Dir\data", '-U', 'postgres', '-A', 'trust', '--encoding=UTF8', '--locale=C') 180
  # 3. start the server directly (not through pg_ctl, which can hang on Windows when its output is captured)
  Say 'Starting the disposable server ...'
  $server = Start-Process -FilePath $postgres -ArgumentList ('-D ' + (Quote "$script:Dir\data") + " -p $script:Port -c listen_addresses=127.0.0.1 -c fsync=off") -WindowStyle Hidden -PassThru -RedirectStandardError (Join-Path $script:Dir 'server.err.log') -RedirectStandardOutput (Join-Path $script:Dir 'server.out.log')
  $null = $server.Handle
  $ready = $false
  for ($i = 1; $i -le 40; $i++) {
    if ($server.HasExited) { Show-Logs @((Join-Path $script:Dir 'server.err.log')); throw "The disposable server stopped (exit code $($server.ExitCode))." }
    $r = Run "ready-check-$i" $script:psql @('-X', '-q', '-h', '127.0.0.1', '-p', "$script:Port", '-U', 'postgres', '-d', 'postgres', '-t', '-A', '-c', 'select 1') 10 -AllowFail
    if ($r.Code -eq 0) { $ready = $true; break }
    Start-Sleep -Seconds 1
  }
  if (-not $ready) { Show-Logs @((Join-Path $script:Dir 'server.err.log')); throw 'The disposable server did not accept connections within 40 seconds.' }
  Say 'Disposable server is ready.'
  $null = Psql 'create-db' @('-d', 'postgres', '-c', 'create database restored')
  $null = Psql 'shim' @('-d', 'restored', '-f', $shim)
  $null = Psql 'extension' @('-d', 'restored', '-c', 'create extension if not exists btree_gist')
  # 4. restore (disposable database only)
  # 4. restore (disposable database only): the sign-in records first, so every foreign key has its target. Nothing is bypassed.
  $null = Psql 'restore-auth' @('-d', 'restored', '-f', $authSql) $StepTimeoutSec
  $null = Psql 'restore-app' @('-d', 'restored', '-f', $appSql) $StepTimeoutSec
  Remove-Item $appSql, $authSql -Force -ErrorAction SilentlyContinue; Say 'Decrypted copies deleted.'
  # 5. checks
  Say ('tables: ' + (Q 'count-tables' "select count(*) from pg_tables where schemaname in ('public','app')"))
  Say ('policies: ' + (Q 'count-policies' "select count(*) from pg_policies where schemaname='public'"))
  Say ('public tables without row security: ' + (Q 'count-rls' "select count(*) from pg_tables where schemaname='public' and not rowsecurity"))
  foreach ($t in 'users', 'identities', 'mfa_factors') { Say ("auth.$t`: " + (Q "count-$t" "select count(*) from auth.$t") + ' rows') }
  Say ('foreign keys not validated: ' + (Q 'fk-valid' "select count(*) from pg_constraint where contype='f' and not convalidated"))
  Say ('application rows referring to a missing user: ' + (Q 'orphans' "select count(*) from public.business_memberships m where not exists (select 1 from auth.users u where u.id = m.user_id)"))
  Say ('rows (public): ' + (Q 'count-rows' "select coalesce(sum((xpath('/row/n/text()', query_to_xml('select count(*) as n from public.'||quote_ident(tablename), false, true, '')))[1]::text::int),0) from pg_tables where schemaname='public'"))
  $failed = $false
  Write-Host 'RESTORE TEST PASSED (disposable database only; nothing was sent to Supabase)' -ForegroundColor Green
} catch {
  Write-Host ('RESTORE TEST FAILED: ' + (Redact $_.Exception.Message)) -ForegroundColor Red
  $exit = 1
} finally {
  Say 'Cleaning up ...'
  try {
    if ($server -and -not $server.HasExited) {
      $st = Start-Process -FilePath $pgctl -ArgumentList ('stop -D ' + (Quote "$script:Dir\data") + ' -m immediate') -WindowStyle Hidden -PassThru -RedirectStandardOutput (Join-Path $script:Dir 'stop.out.log') -RedirectStandardError (Join-Path $script:Dir 'stop.err.log')
      $null = $st.Handle; if (-not $st.WaitForExit(30000)) { Stop-Tree $st.Id }
      if (-not $server.WaitForExit(10000)) { Stop-Tree $server.Id }
    }
  } catch { Stop-Tree $server.Id }
  if ($failed -and $KeepFolderOnFailure) { Write-Host "Temporary folder kept for diagnosis (it may hold a decrypted copy; delete it afterwards): $script:Dir" -ForegroundColor Yellow }
  else {
    for ($i = 0; $i -lt 5; $i++) { Remove-Item $script:Dir -Recurse -Force -ErrorAction SilentlyContinue; if (-not (Test-Path $script:Dir)) { break }; Start-Sleep -Seconds 2 }
    if (Test-Path $script:Dir) { Write-Host "Could not delete the temporary folder completely; delete it by hand: $script:Dir" -ForegroundColor Yellow } else { Say 'Temporary folder deleted.' }
  }
  $script:Pass = $null
  Remove-Item Env:PGCONNECT_TIMEOUT -ErrorAction SilentlyContinue; foreach ($k in $savedPg.Keys) { Set-Item "Env:$k" $savedPg[$k] }
}
if ($exit) { exit $exit }
