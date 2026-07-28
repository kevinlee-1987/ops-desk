$ErrorActionPreference = "Stop"
$root = $PSScriptRoot
$portFile = Join-Path $root ".dashboard-port"
$logFile = Join-Path $root "dashboard-server.log"
$errorFile = Join-Path $root "dashboard-server.err.log"

function Test-ListeningPort([int]$Port) {
  return $null -ne (Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1)
}

$port = $null
if (Test-Path -LiteralPath $portFile) {
  $saved = (Get-Content -Raw -LiteralPath $portFile).Trim()
  if ($saved -match '^\d+$') { $port = [int]$saved }
}

if ($port -and (Test-ListeningPort $port)) {
  Start-Process "http://localhost:$port"
  exit 0
}

if (-not $port) {
  $port = 32100..32199 | Where-Object { -not (Test-ListeningPort $_) } | Select-Object -First 1
  if (-not $port) { throw "No available dashboard port was found between 32100 and 32199." }
  [System.IO.File]::WriteAllText($portFile, "$port`r`n", [System.Text.UTF8Encoding]::new($false))
}

Remove-Item -LiteralPath $logFile,$errorFile -Force -ErrorAction SilentlyContinue
Start-Process -FilePath "npm.cmd" -ArgumentList "run dev -- --port $port" -WorkingDirectory $root -WindowStyle Hidden -RedirectStandardOutput $logFile -RedirectStandardError $errorFile

for ($attempt = 0; $attempt -lt 12; $attempt++) {
  Start-Sleep -Seconds 1
  if (Test-ListeningPort $port) {
    Start-Process "http://localhost:$port"
    exit 0
  }
}

throw "The dashboard did not start. Open dashboard-server.err.log in the project folder for details."