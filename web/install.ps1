# Cullyard Windows one-line installer.
# Usage: irm https://cullyard.vercel.app/install.ps1 | iex
$ErrorActionPreference = 'Stop'
$base = if ($env:CULLYARD_BASE_URL) { $env:CULLYARD_BASE_URL.TrimEnd('/') } else { 'https://cullyard.vercel.app' }
$dest = Join-Path $env:USERPROFILE 'Cullyard.cmd'
Write-Host "Downloading Cullyard installer from $base/Cullyard.cmd ..."
Invoke-WebRequest -UseBasicParsing -Uri "$base/Cullyard.cmd" -OutFile $dest
$forward = if ($args.Count -gt 0) { ($args | ForEach-Object { if ($_ -match '\s') { '"' + $_ + '"' } else { $_ } }) -join ' ' } else { '' }
& cmd.exe /c "`"$dest`" $forward"
exit $LASTEXITCODE
