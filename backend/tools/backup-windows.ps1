# Encrypted backup of the STAGING database for Windows (PowerShell 5.1 or newer). Run it on your own computer.
#   powershell -ExecutionPolicy Bypass -File backend\tools\backup-windows.ps1            take a backup
#   powershell -ExecutionPolicy Bypass -File backend\tools\backup-windows.ps1 -Verify C:\path\file.sql.enc
# The database password, the passphrase and (optionally) the storage key are typed at hidden prompts. Nothing secret is read from
# arguments or files, and no unencrypted copy of the data is ever written to disk. Backups go OUTSIDE the repository.
# The file format is the same as backup-interactive.sh (OpenSSL AES-256-CBC, PBKDF2 SHA-256, 200000 rounds), so either tool can open it.
param([string]$Verify = '', [string]$SslRootCert = '', [switch]$AllowUnverifiedTls, [string]$BackupDir = (Join-Path $env:USERPROFILE 'splendid-backups'), [int]$Keep = 14)
$ErrorActionPreference = 'Stop'
$Ref = 'utjykzrxngazwftpqvby'                          # staging project reference (not a secret)
$HostName = 'aws-1-eu-west-2.pooler.supabase.com'      # Session pooler (IPv4)
$Port = 5432; $User = "postgres.$Ref"; $Db = 'postgres'

function Read-Secret([string]$Prompt) {
  $s = Read-Host -AsSecureString $Prompt
  $b = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($s)
  try { return [Runtime.InteropServices.Marshal]::PtrToStringBSTR($b) } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($b) }
}
function New-KeyIv([string]$Pass, [byte[]]$Salt) {
  $kdf = New-Object System.Security.Cryptography.Rfc2898DeriveBytes($Pass, $Salt, 200000, [System.Security.Cryptography.HashAlgorithmName]::SHA256)
  $all = $kdf.GetBytes(48); return @{ Key = $all[0..31]; Iv = $all[32..47] }
}
function New-Aes($k) { $a = [System.Security.Cryptography.Aes]::Create(); $a.Mode = 'CBC'; $a.Padding = 'PKCS7'; $a.Key = [byte[]]$k.Key; $a.IV = [byte[]]$k.Iv; return $a }
function Encrypt-Stream([System.IO.Stream]$In, [string]$OutPath, [string]$Pass) {
  $salt = New-Object byte[] 8; [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($salt)
  $aes = New-Aes (New-KeyIv $Pass $salt)
  $out = [IO.File]::Create($OutPath)
  try {
    $head = [Text.Encoding]::ASCII.GetBytes('Salted__') + $salt; $out.Write($head, 0, $head.Length)
    $cs = New-Object Security.Cryptography.CryptoStream($out, $aes.CreateEncryptor(), 'Write')
    $In.CopyTo($cs); $cs.FlushFinalBlock()
  } finally { $out.Dispose() }
}
function Open-Decrypted([string]$Path, [string]$Pass) {
  $fs = [IO.File]::OpenRead($Path); $head = New-Object byte[] 16; [void]$fs.Read($head, 0, 16)
  if ([Text.Encoding]::ASCII.GetString($head, 0, 8) -ne 'Salted__') { $fs.Dispose(); throw 'Not an encrypted backup file.' }
  $aes = New-Aes (New-KeyIv $Pass $head[8..15])
  return New-Object Security.Cryptography.CryptoStream($fs, $aes.CreateDecryptor(), 'Read')
}
function Find-Pg([string]$Tool) {
  $c = Get-Command $Tool -ErrorAction SilentlyContinue; if ($c) { return $c.Source }
  $hit = Get-ChildItem 'C:\Program Files\PostgreSQL\*\bin' -ErrorAction SilentlyContinue | Sort-Object Name -Descending | ForEach-Object { Join-Path $_.FullName "$Tool.exe" } | Where-Object { Test-Path $_ } | Select-Object -First 1
  return $hit
}
$Mark = '-- SB-SECTION: auth-data (users, identities, mfa_factors)'
# A backup is ONE encrypted plain-SQL stream in two sections (same as lib-backup.sh): the application schemas first, then this marker line,
# then the sign-in records they depend on (auth.users, auth.identities, auth.mfa_factors). Sessions and tokens are left out on purpose.
# The sign-in section holds password hashes and authenticator secrets: it exists only inside the encrypted file. Never print or log it.
function Encrypt-Sections([scriptblock]$Feed, [string]$OutPath, [string]$Pass) {
  $salt = New-Object byte[] 8; [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($salt)
  $aes = New-Aes (New-KeyIv $Pass $salt)
  $out = [IO.File]::Create($OutPath)
  try {
    $head = [Text.Encoding]::ASCII.GetBytes('Salted__') + $salt; $out.Write($head, 0, $head.Length)
    $cs = New-Object Security.Cryptography.CryptoStream($out, $aes.CreateEncryptor(), 'Write')
    & $Feed $cs
    $cs.FlushFinalBlock()
  } finally { $out.Dispose() }
}
# Reads a decrypted backup stream once and reports what it holds. Returns counts only, never row contents.
function Inspect-Backup([IO.Stream]$Stream) {
  $r = New-Object IO.StreamReader($Stream, (New-Object Text.UTF8Encoding($false))); $res = @{ Lines = 0; Tables = 0; Complete = 0; Marker = $false; Users = $false; Auth = [ordered]@{} }
  $tbl = $null; $n = 0
  while (($l = $r.ReadLine()) -ne $null) {
    $res.Lines++
    if ($tbl) { if ($l -eq '\.') { $res.Auth[$tbl] = $n; $tbl = $null } else { $n++ }; continue }
    if ($l -like 'CREATE TABLE *') { $res.Tables++ }
    elseif ($l -like '-- PostgreSQL database dump complete*') { $res.Complete++ }
    elseif ($l -ceq $script:Mark) { $res.Marker = $true }
    elseif ($l -match '^COPY (auth\.[a-z_]+) ') { $tbl = $Matches[1]; $n = 0; if ($tbl -eq 'auth.users') { $res.Users = $true } }
  }
  $r.Dispose(); return $res
}
function Test-Backup($Info) { return ($Info.Complete -eq 2 -and $Info.Marker -and $Info.Users) }
function Write-Hash([string]$Path) { $h = (Get-FileHash -Algorithm SHA256 $Path).Hash.ToLower(); Set-Content -Path "$Path.sha256" -Value "$h  $(Split-Path $Path -Leaf)" -Encoding ASCII }

if ($Verify) {
  if (-not (Test-Path $Verify)) { throw "File not found: $Verify" }
  if (Test-Path "$Verify.sha256") {
    $want = ((Get-Content "$Verify.sha256" -Raw).Trim() -split '\s+')[0]
    if ((Get-FileHash -Algorithm SHA256 $Verify).Hash.ToLower() -ne $want) { throw 'CHECKSUM MISMATCH: the file is damaged.' } else { Write-Host 'Checksum OK.' }
  }
  $pass = Read-Secret 'Backup passphrase (hidden)'
  $info = $null
  try { $info = Inspect-Backup (Open-Decrypted $Verify $pass) } catch { throw 'Wrong passphrase or damaged file (decryption failed).' }
  if ($info.Lines -lt 10) { throw 'Empty file or wrong passphrase.' }
  Write-Host "Decrypts correctly. Tables in the dump: $($info.Tables)"
  if (-not (Test-Backup $info)) { throw 'This file is not a complete two-section backup (an older backup without sign-in records, or an interrupted one). It cannot be restored with its foreign keys intact. Take a new backup. Older files are never changed.' }
  Write-Host 'Complete: application section and sign-in section both present.'
  foreach ($k in $info.Auth.Keys) { Write-Host ("  {0}: {1} rows" -f $k, $info.Auth[$k]) }
  return
}

# ---- tools ----
$pgdump = Find-Pg 'pg_dump'
if (-not $pgdump) {
  Write-Host 'PostgreSQL client tools are missing. Install them once (free) with this command, then run this script again:' -ForegroundColor Yellow
  Write-Host '  winget install --id PostgreSQL.PostgreSQL.17 -e' -ForegroundColor Cyan
  Write-Host 'In the installer you may untick Stack Builder; keep "Command Line Tools". Choose any password for the local server (it is not the Supabase one).'
  exit 1
}
New-Item -ItemType Directory -Force -Path $BackupDir | Out-Null
$probe = $BackupDir; while ($probe -and -not (Test-Path (Join-Path $probe '.git'))) { $parent = Split-Path $probe -Parent; if ($parent -eq $probe) { $probe = $null } else { $probe = $parent } }
if ($probe) { throw "Refusing: $BackupDir is inside a git repository." }

# ---- secrets (hidden prompts) ----
$dbPass = Read-Secret 'Staging database password (hidden)'
$pass = Read-Secret 'NEW backup passphrase, 16+ characters, save it in your password manager (hidden)'
if ((Read-Secret 'Repeat the passphrase') -ne $pass) { throw 'The passphrases differ.' }
if ($pass.Length -lt 16) { throw 'Use at least 16 characters.' }
$stamp = (Get-Date).ToUniversalTime().ToString('yyyyMMddTHHmmssZ')
$out = Join-Path $BackupDir "sb-staging-$stamp.sql.enc"; $part = "$out.partial"

# ---- database: pg_dump -> encrypt, nothing unencrypted on disk ----
if (-not $SslRootCert -and -not $AllowUnverifiedTls) { throw 'Certificate-verified TLS is required. Download the Supabase SSL certificate (Project Settings > Database > SSL Configuration > Download certificate) and run again with -SslRootCert <path to the .crt file>.' }
if ($SslRootCert -and -not (Test-Path $SslRootCert)) { throw "Certificate file not found: $SslRootCert" }
$AppArgs = '--no-owner --no-privileges --schema=public --schema=app --format=plain'
$AuthArgs = '--no-owner --no-privileges --table=auth.users --table=auth.identities --table=auth.mfa_factors --format=plain'
# Runs one pg_dump and streams its output into the encrypted file. Throws (and the caller deletes the partial file) if pg_dump fails.
function Dump-Section([string]$Label, [string]$Extra, $Cs) {
  $psi = New-Object Diagnostics.ProcessStartInfo
  $psi.FileName = $pgdump; $psi.UseShellExecute = $false; $psi.RedirectStandardOutput = $true; $psi.RedirectStandardError = $true; $psi.CreateNoWindow = $true
  $psi.EnvironmentVariables['PGPASSWORD'] = $dbPass
  if ($SslRootCert) { $psi.EnvironmentVariables['PGSSLMODE'] = 'verify-full'; $psi.EnvironmentVariables['PGSSLROOTCERT'] = $SslRootCert } else { $psi.EnvironmentVariables['PGSSLMODE'] = 'require' }  # always encrypted; -SslRootCert also verifies the server
  $psi.Arguments = "--host=$HostName --port=$Port --username=$User --dbname=$Db $Extra"
  Write-Host "Dumping: $Label ..."
  $p = [Diagnostics.Process]::Start($psi)
  $errTask = $p.StandardError.ReadToEndAsync()
  $p.StandardOutput.BaseStream.CopyTo($Cs)
  $p.WaitForExit()
  if ($p.ExitCode -ne 0) { $e = $errTask.Result.Trim(); if ($e -match 'permission denied') { $e += ' (the database user cannot read the auth tables; send this message to Claude, do not change any permissions)' }; throw "pg_dump failed for ${Label}: $e" }
  Write-Host "  $Label done."
}
try {
  Encrypt-Sections { param($cs)
    Dump-Section 'application data (public, app)' $AppArgs $cs
    $m = [Text.Encoding]::UTF8.GetBytes("`n$Mark`n"); $cs.Write($m, 0, $m.Length)
    Dump-Section 'sign-in records (auth.users, identities, authenticator factors)' $AuthArgs $cs
  } $part $pass
} catch { Remove-Item $part -ErrorAction SilentlyContinue; throw ($_.Exception.Message + ' Nothing was kept; older backups are untouched.') }
# The file counts as a backup only if it decrypts and both sections are complete.
$info = Inspect-Backup (Open-Decrypted $part $pass)
if (-not (Test-Backup $info)) { Remove-Item $part -ErrorAction SilentlyContinue; throw 'Backup incomplete: nothing was kept; older backups are untouched.' }
Move-Item $part $out
$dbPass = $null
Write-Hash $out
Write-Host "Database backup written: $out ($([math]::Round((Get-Item $out).Length / 1KB)) KB)" -ForegroundColor Green
foreach ($k in $info.Auth.Keys) { Write-Host ("  {0}: {1} rows" -f $k, $info.Auth[$k]) }

# ---- private files (optional) ----
if ((Read-Host 'Also copy private files such as warranty photos and OEM attachments? (y/N)') -eq 'y') {
  $key = Read-Secret 'Staging secret key from Supabase > Settings > API Keys (hidden)'
  $h = @{ apikey = $key; Authorization = "Bearer $key" }
  $tmp = Join-Path ([IO.Path]::GetTempPath()) ("sb-files-" + [guid]::NewGuid()); New-Item -ItemType Directory -Path $tmp | Out-Null
  try {
    $buckets = Invoke-RestMethod -Headers $h -Uri "https://$Ref.supabase.co/storage/v1/bucket"
    function Walk($bucket, $prefix) {
      $body = (@{ prefix = $prefix; limit = 1000 } | ConvertTo-Json)
      foreach ($o in (Invoke-RestMethod -Method Post -Headers $h -ContentType 'application/json' -Body $body -Uri "https://$Ref.supabase.co/storage/v1/object/list/$bucket")) {
        $path = "$prefix$($o.name)"
        if ($null -eq $o.id) { Walk $bucket "$path/" } else {
          $dest = Join-Path $tmp (Join-Path $bucket $path); New-Item -ItemType Directory -Force -Path (Split-Path $dest -Parent) | Out-Null
          Invoke-WebRequest -Headers $h -Uri "https://$Ref.supabase.co/storage/v1/object/$bucket/$path" -OutFile $dest
        }
      }
    }
    foreach ($b in $buckets) { Walk $b.name '' }
    $zip = Join-Path ([IO.Path]::GetTempPath()) "sb-files-$stamp.zip"; Compress-Archive -Path (Join-Path $tmp '*') -DestinationPath $zip -Force
    $fs = [IO.File]::OpenRead($zip); try { Encrypt-Stream $fs (Join-Path $BackupDir "sb-staging-files-$stamp.zip.enc") $pass } finally { $fs.Dispose(); Remove-Item $zip -Force }
    Write-Hash (Join-Path $BackupDir "sb-staging-files-$stamp.zip.enc"); Write-Host 'Files backup written.' -ForegroundColor Green
  } finally { Remove-Item $tmp -Recurse -Force -ErrorAction SilentlyContinue; $key = $null }
}

# ---- retention: keep the newest $Keep of each kind ----
foreach ($pat in 'sb-staging-2*.sql.enc', 'sb-staging-files-*.zip.enc') {
  Get-ChildItem $BackupDir -Filter $pat | Sort-Object LastWriteTime -Descending | Select-Object -Skip $Keep | ForEach-Object { Remove-Item $_.FullName, "$($_.FullName).sha256" -ErrorAction SilentlyContinue }
}
Write-Host "Done. Check it with: powershell -ExecutionPolicy Bypass -File backend\tools\backup-windows.ps1 -Verify `"$out`""
Write-Host 'Copy the backup folder to a second private place (encrypted drive or private cloud folder). Never upload it to GitHub.'
