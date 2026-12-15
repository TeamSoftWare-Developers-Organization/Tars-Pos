<#
.SYNOPSIS
  Tars POS (تَرس POS) — سكربت التهيئة والتشغيل على Windows باستخدام PostgreSQL المدمج (Portable EDB Binaries)
.DESCRIPTION
  1. يتحقق من وجود ثنائيات PostgreSQL (initdb.exe, pg_ctl.exe, pg_isready.exe, psql.exe) في .\pg-runtime\pgsql\bin
  2. يهيّئ مجلد البيانات الدائم في %LOCALAPPDATA%\TarsPOS\pg-data لأول مرة فقط
  3. يشغّل الخادم المحلي على 127.0.0.1:5432 ويتحقق عبر pg_isready.exe
  4. ينشئ المستخدم tars_user وقاعدة tars_pos_db ويحفظ .env ويطبّق الهجرات و seed.ts
#>

param(
  [string]$PgBinDir = ".\pg-runtime\pgsql\bin",
  [string]$DataDir = "$env:LOCALAPPDATA\TarsPOS\pg-data",
  [string]$BackupDir = "$env:LOCALAPPDATA\TarsPOS\backups",
  [int]$Port = 5432,
  [string]$DbUser = "tars_user",
  [string]$DbPassword = "strong_password",
  [string]$DbName = "tars_pos_db"
)

$ErrorActionPreference = "Stop"

Write-Host "=== [1/4] التحقق من وجود ثنائيات PostgreSQL المدمجة ===" -ForegroundColor Cyan
$InitDb = Join-Path $PgBinDir "initdb.exe"
$PgCtl = Join-Path $PgBinDir "pg_ctl.exe"
$PgIsReady = Join-Path $PgBinDir "pg_isready.exe"
$Psql = Join-Path $PgBinDir "psql.exe"

foreach ($exe in @($InitDb, $PgCtl, $PgIsReady, $Psql)) {
  if (-not (Test-Path $exe)) {
    throw "الملف التنفيذي غير موجود: $exe — يرجى فك ضغط أرشيف PostgreSQL Windows Binaries (EDB) داخل pg-runtime\pgsql\"
  }
}

New-Item -ItemType Directory -Force -Path $DataDir | Out-Null
New-Item -ItemType Directory -Force -Path $BackupDir | Out-Null

Write-Host "=== [2/4] تهيئة مجلد البيانات (initdb.exe) لأول مرة فقط ===" -ForegroundColor Cyan
$PgVersionFile = Join-Path $DataDir "PG_VERSION"
if (-not (Test-Path $PgVersionFile)) {
  $PwFile = [System.IO.Path]::GetTempFileName()
  try {
    [System.IO.File]::WriteAllText($PwFile, $DbPassword, [System.Text.Encoding]::ASCII)
    & $InitDb -D $DataDir -U $DbUser --encoding=UTF8 --auth-host=scram-sha-256 --pwfile=$PwFile
    if ($LASTEXITCODE -ne 0) { throw "فشلت تهيئة initdb.exe" }
  } finally {
    Remove-Item -Force -ErrorAction SilentlyContinue $PwFile
  }
  Write-Host "✅ تم إنشاء مجلد البيانات بنجاح في: $DataDir" -ForegroundColor Green
} else {
  Write-Host "✅ مجلد البيانات مهيّأ مسبقاً في: $DataDir" -ForegroundColor Green
}

Write-Host "=== [3/4] تشغيل خادم PostgreSQL المحلي على 127.0.0.1:$Port ===" -ForegroundColor Cyan
& $PgIsReady -h 127.0.0.1 -p $Port | Out-Null
if ($LASTEXITCODE -ne 0) {
  $LogFile = Join-Path $DataDir "postgres.log"
  & $PgCtl start -D $DataDir -l $LogFile -o "-p $Port -h 127.0.0.1"
  if ($LASTEXITCODE -ne 0) { throw "فشل تشغيل pg_ctl.exe" }

  $ready = $false
  for ($i = 0; $i -lt 30; $i++) {
    & $PgIsReady -h 127.0.0.1 -p $Port | Out-Null
    if ($LASTEXITCODE -eq 0) { $ready = $true; break }
    Start-Sleep -Milliseconds 500
  }
  if (-not $ready) { throw "انتهت مهلة انتظار جاهزية PostgreSQL على المنفذ $Port" }
}
Write-Host "✅ خادم PostgreSQL جاهز ويستقبل الاتصالات." -ForegroundColor Green

Write-Host "=== [4/4] إنشاء قاعدة البيانات وتجهيز .env وتطبيق الهجرات و Seed ===" -ForegroundColor Cyan
$env:PGPASSWORD = $DbPassword
$dbExists = & $Psql -h 127.0.0.1 -p $Port -U $DbUser -d postgres -tAc "SELECT 1 FROM pg_database WHERE datname = '$DbName'"
if ($dbExists -ne "1") {
  & $Psql -h 127.0.0.1 -p $Port -U $DbUser -d postgres -c "CREATE DATABASE $DbName OWNER $DbUser;"
}

$DatabaseUrl = "postgresql://${DbUser}:${DbPassword}@127.0.0.1:${Port}/${DbName}"
if (-not (Test-Path ".\.env")) {
  @"
DATABASE_URL=$DatabaseUrl
TARS_AI_SCRIPT_PATH=./ai-engine/main.py
TARS_BACKUP_DIR=$BackupDir
"@ | Set-Content -Encoding UTF8 ".\.env"
  Write-Host "✅ تم إنشاء ملف .env بنجاح." -ForegroundColor Green
}

npm run db:migrate
npm run db:seed

Write-Host "🎉 اكتملت تهيئة وتشغيل Tars POS على Windows بنجاح!" -ForegroundColor Green
