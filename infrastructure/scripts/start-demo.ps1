param(
  [switch]$SkipSeed,
  [switch]$CheckOnly
)

$ErrorActionPreference = "Stop"
$RepoRoot = Resolve-Path (Join-Path $PSScriptRoot "..\..")
$PidFile = Join-Path $RepoRoot ".demo-pids.json"
$EnvFile = Join-Path $RepoRoot ".env"

Write-Host "=== Factory Workforce Monitoring System - Demo Startup ===" -ForegroundColor Cyan

# 1. Check required tools
foreach ($cmd in @("node", "git")) {
  if (-not (Get-Command $cmd -ErrorAction SilentlyContinue)) {
    Write-Error "Missing prerequisite '$cmd' on PATH."
  }
}

$AiPython = Join-Path $RepoRoot "ai-engine\.venv\Scripts\python.exe"
if (-not (Test-Path $AiPython)) {
  Write-Error "Missing AI engine virtualenv at $AiPython. Run python -m venv ai-engine\.venv and install requirements.txt."
}

# 2. Check .env file
if (-not (Test-Path $EnvFile)) {
  Write-Error "Missing .env at $EnvFile. Copy .env.example to .env and configure DATABASE_URL and local secrets."
}

# Parse .env into process environment
Get-Content $EnvFile | ForEach-Object {
  $line = $_.Trim()
  if ($line -and -not $line.StartsWith("#") -and $line.Contains("=")) {
    $parts = $line.Split("=", 2)
    [Environment]::SetEnvironmentVariable($parts[0].Trim(), $parts[1].Trim(), "Process")
  }
}

$DbUrl = [Environment]::GetEnvironmentVariable("DATABASE_URL", "Process")
if (-not $DbUrl -or $DbUrl -like "*CHANGE_ME*") {
  Write-Error "DATABASE_URL in .env still uses placeholder password. Run infrastructure/scripts/setup-db.sql and update .env."
}

# 3. Check port conflicts
function Test-PortInUse([int]$Port) {
  $conn = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue
  return $null -ne $conn
}

foreach ($p in @(4000, 8000, 5173)) {
  if (Test-PortInUse -Port $p) {
    Write-Error "Port $p is already in use. Stop the existing process or run stop-demo.ps1 first."
  }
}

# 4. Check PostgreSQL readiness (TCP 127.0.0.1:5432)
$pgReachable = Test-NetConnection -ComputerName 127.0.0.1 -Port 5432 -InformationLevel Quiet -WarningAction SilentlyContinue
if (-not $pgReachable) {
  Write-Error "PostgreSQL is not reachable on 127.0.0.1:5432. Start PostgreSQL service first."
}

if ($CheckOnly) {
  Write-Host "Prerequisite, .env, port, and PostgreSQL TCP checks passed." -ForegroundColor Green
  exit 0
}

# 5. Apply Prisma migrations and optional local seed
Push-Location (Join-Path $RepoRoot "backend")
try {
  & ".\node_modules\.bin\prisma.cmd" migrate deploy
  if ($LASTEXITCODE -ne 0) { throw "Prisma migrate deploy failed." }
  if (-not $SkipSeed) {
    & ".\node_modules\.bin\tsx.cmd" "prisma\seed.ts"
    if ($LASTEXITCODE -ne 0) { throw "Demo seed failed." }
  }
} finally {
  Pop-Location
}

# 6. Start services
$LogDir = Join-Path $RepoRoot "logs"
New-Item -ItemType Directory -Force -Path $LogDir | Out-Null

$BackendProc = Start-Process -FilePath "cmd.exe" `
  -ArgumentList "/c", ".\node_modules\.bin\tsx.cmd src\server.ts > ..\logs\backend.log 2>&1 < nul" `
  -WorkingDirectory (Join-Path $RepoRoot "backend") `
  -PassThru -WindowStyle Hidden

$AiProc = Start-Process -FilePath "cmd.exe" `
  -ArgumentList "/c", ".venv\Scripts\python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 8000 > ..\logs\ai-engine.log 2>&1 < nul" `
  -WorkingDirectory (Join-Path $RepoRoot "ai-engine") `
  -PassThru -WindowStyle Hidden

$FrontendProc = Start-Process -FilePath "cmd.exe" `
  -ArgumentList "/c", "node node_modules\vite\bin\vite.js --host 127.0.0.1 --port 5173 > ..\logs\frontend.log 2>&1 < nul" `
  -WorkingDirectory (Join-Path $RepoRoot "frontend") `
  -PassThru -WindowStyle Hidden

@{
  backendPid  = $BackendProc.Id
  aiEnginePid = $AiProc.Id
  frontendPid = $FrontendProc.Id
  startedAt   = (Get-Date).ToString("o")
} | ConvertTo-Json | Set-Content -Path $PidFile -Encoding utf8

# 7. Wait for health checks
function Wait-HttpOk([string]$Url, [int]$TimeoutSec = 25) {
  $deadline = (Get-Date).AddSeconds($TimeoutSec)
  while ((Get-Date) -lt $deadline) {
    try {
      $resp = Invoke-WebRequest -Uri $Url -UseBasicParsing -TimeoutSec 2
      if ($resp.StatusCode -eq 200) { return $true }
    } catch { Start-Sleep -Milliseconds 500 }
  }
  return $false
}

$backendOk = Wait-HttpOk "http://127.0.0.1:4000/health"
$aiOk = Wait-HttpOk "http://127.0.0.1:8000/health"
$frontendOk = Wait-HttpOk "http://127.0.0.1:5173"

Write-Host ""
Write-Host ("Backend API : http://127.0.0.1:4000  (healthy={0})" -f $backendOk)
Write-Host ("AI Engine   : http://127.0.0.1:8000  (healthy={0})" -f $aiOk)
Write-Host ("Frontend UI : http://127.0.0.1:5173  (healthy={0})" -f $frontendOk)
Write-Host ""
Write-Host "Use infrastructure\scripts\stop-demo.ps1 to stop all demo services." -ForegroundColor Yellow
