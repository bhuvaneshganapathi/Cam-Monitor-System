$ErrorActionPreference = "Continue"
$RepoRoot = Resolve-Path (Join-Path $PSScriptRoot "..\..")
$PidFile = Join-Path $RepoRoot ".demo-pids.json"

Write-Host "=== Stopping Factory Workforce Monitoring Demo Services ===" -ForegroundColor Cyan

if (Test-Path $PidFile) {
  $data = Get-Content $PidFile -Raw | ConvertFrom-Json
  foreach ($prop in @("frontendPid", "aiEnginePid", "backendPid")) {
    $procId = $data.$prop
    if ($procId) {
      Write-Host "Stopping $prop (PID $procId)..."
      & taskkill /PID $procId /T /F 2>$null | Out-Null
    }
  }
  Remove-Item $PidFile -Force -ErrorAction SilentlyContinue
} else {
  Write-Host "No .demo-pids.json found. Checking ports 4000, 8000, 5173..."
  foreach ($port in @(4000, 8000, 5173)) {
    Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue | ForEach-Object {
      Write-Host "Stopping listener on port $port (PID $($_.OwningProcess))..."
      & taskkill /PID $_.OwningProcess /T /F 2>$null | Out-Null
    }
  }
}

Write-Host "Demo services stopped." -ForegroundColor Green
