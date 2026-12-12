# Run the full web version with one command: API (3001) + Vite (5173)
# Usage: npm run dev:weball
# Opens two terminal windows, then prints the local and LAN URLs.
# Live phone camera needs HTTPS: run `npm run web:https:setup` once.

$ErrorActionPreference = 'SilentlyContinue'
$root = Split-Path -Parent $MyInvocation.MyCommand.Path | Split-Path -Parent
$hasHttps = (Test-Path -LiteralPath (Join-Path $root '.certs\server.crt')) -and (Test-Path -LiteralPath (Join-Path $root '.certs\server.key'))
$ip = (Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue |
  Where-Object { $_.IPAddress -notlike '127.*' -and $_.IPAddress -notlike '169.254.*' -and $_.PrefixOrigin -ne 'WellKnown' } |
  Select-Object -First 1 -ExpandProperty IPAddress)

Write-Host '== Cosmetic Web: starting API (3001) + Web (5173)... ==' -ForegroundColor Green

Start-Process powershell -ArgumentList '-NoExit', '-Command', "Set-Location -LiteralPath '$root'; npm run dev:server" | Out-Null
Start-Sleep -Seconds 2
Start-Process powershell -ArgumentList '-NoExit', '-Command', "Set-Location -LiteralPath '$root'; npm run dev:web" | Out-Null

if ($hasHttps) {
  Write-Host 'Open on this PC: https://localhost:5173' -ForegroundColor Cyan
  if ($ip) { Write-Host "Open on phone:  https://${ip}:5173" -ForegroundColor Cyan }
  Write-Host 'If the phone warns about the certificate, install the local CA first: npm run web:ca:serve' -ForegroundColor Yellow
} else {
  Write-Host 'Open on this PC: http://localhost:5173' -ForegroundColor Cyan
  if ($ip) { Write-Host "Open on phone:  http://${ip}:5173  (photo capture only)" -ForegroundColor Cyan }
  Write-Host 'Live camera needs HTTPS. Run once: npm run web:https:setup' -ForegroundColor Yellow
}
Write-Host 'Login with your desktop credentials (admin / your password)' -ForegroundColor Cyan
