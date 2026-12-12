# Restore an encrypted backup into a DISPOSABLE local PostgreSQL on this Windows computer (never into Supabase) and check it.
#   powershell -ExecutionPolicy Bypass -File backend\tools\restore-test-windows.ps1 -File C:\Users\you\splendid-backups\sb-staging-....sql.enc
# Needs the PostgreSQL install from `winget install --id PostgreSQL.PostgreSQL.17 -e`. The passphrase is typed at a hidden prompt.
param([Parameter(Mandatory = $true)][string]$File)
$ErrorActionPreference = 'Stop'
function Read-Secret([string]$Prompt) { $s = Read-Host -AsSecureString $Prompt; $b = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($s); try { [Runtime.InteropServices.Marshal]::PtrToStringBSTR($b) } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($b) } }
function Pg([string]$Tool) { $c = Get-Command $Tool -ErrorAction SilentlyContinue; if ($c) { return $c.Source }; (Get-ChildItem 'C:\Program Files\PostgreSQL\*\bin' -ErrorAction SilentlyContinue | Sort-Object Name -Descending | ForEach-Object { Join-Path $_.FullName "$Tool.exe" } | Where-Object { Test-Path $_ } | Select-Object -First 1) }
$initdb = Pg 'initdb'; $pgctl = Pg 'pg_ctl'; $psql = Pg 'psql'
if (-not ($initdb -and $pgctl -and $psql)) { throw 'Install PostgreSQL first: winget install --id PostgreSQL.PostgreSQL.17 -e' }
$shim = Join-Path $PSScriptRoot '..\supabase\test-support\supabase_shim.sql'
if (-not (Test-Path $shim)) { throw 'Run this from a clone of the repository (the Supabase compatibility file is missing).' }
if (Test-Path "$File.sha256") { $want = ((Get-Content "$File.sha256" -Raw).Trim() -split '\s+')[0]; if ((Get-FileHash -Algorithm SHA256 $File).Hash.ToLower() -ne $want) { throw 'CHECKSUM MISMATCH' }; Write-Host 'Checksum OK.' }
$pass = Read-Secret 'Backup passphrase (hidden)'
$dir = Join-Path ([IO.Path]::GetTempPath()) ("sb-restore-" + [guid]::NewGuid()); New-Item -ItemType Directory -Path $dir | Out-Null
$port = 55434; $env:PGHOST = '127.0.0.1'; $env:PGPORT = "$port"; $env:PGUSER = 'postgres'
try {
  & $initdb -D "$dir\data" -U postgres -A trust --encoding=UTF8 | Out-Null
  & $pgctl -D "$dir\data" -l "$dir\log" -o "-p $port -c listen_addresses=127.0.0.1" -w start | Out-Null
  & $psql -X -q -d postgres -c 'create database restored' | Out-Null
  & $psql -X -q -v ON_ERROR_STOP=1 -d restored -f $shim | Out-Null
  & $psql -X -q -d restored -c 'create extension if not exists btree_gist' | Out-Null
  # decrypt to a temp file inside the disposable folder, which is deleted at the end
  $fs = [IO.File]::OpenRead($File); $head = New-Object byte[] 16; [void]$fs.Read($head, 0, 16)
  $kdf = New-Object System.Security.Cryptography.Rfc2898DeriveBytes($pass, [byte[]]$head[8..15], 200000, [System.Security.Cryptography.HashAlgorithmName]::SHA256); $kv = $kdf.GetBytes(48)
  $aes = [System.Security.Cryptography.Aes]::Create(); $aes.Mode = 'CBC'; $aes.Padding = 'PKCS7'; $aes.Key = [byte[]]$kv[0..31]; $aes.IV = [byte[]]$kv[32..47]
  $plain = Join-Path $dir 'dump.sql'; $out = [IO.File]::Create($plain)
  try { $cs = New-Object Security.Cryptography.CryptoStream($fs, $aes.CreateDecryptor(), 'Read'); $cs.CopyTo($out) } catch { throw 'Wrong passphrase or damaged file.' } finally { $out.Dispose(); $fs.Dispose() }
  (Get-Content $plain) | Where-Object { $_ -ne 'CREATE SCHEMA public;' } | Set-Content "$plain.2" -Encoding UTF8
  & $psql -X -q -v ON_ERROR_STOP=1 -d restored -f "$plain.2" | Out-Null
  function Q($sql) { (& $psql -X -q -t -A -d restored -c $sql).Trim() }
  Write-Host ('tables: ' + (Q "select count(*) from pg_tables where schemaname in ('public','app')"))
  Write-Host ('policies: ' + (Q "select count(*) from pg_policies where schemaname='public'"))
  Write-Host ('public tables without row security: ' + (Q "select count(*) from pg_tables where schemaname='public' and not rowsecurity"))
  Write-Host ('rows (public): ' + (Q "select sum((xpath('/row/n/text()', query_to_xml('select count(*) as n from public.'||quote_ident(tablename), false, true, '')))[1]::text::int) from pg_tables where schemaname='public'"))
  Write-Host 'RESTORE TEST PASSED (disposable database only)' -ForegroundColor Green
} finally {
  & $pgctl -D "$dir\data" -m immediate stop 2>$null | Out-Null
  Remove-Item $dir -Recurse -Force -ErrorAction SilentlyContinue   # removes the temporary decrypted copy too
}
