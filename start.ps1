# Runs the whole system on this machine:
#   - Azurite, the local stand-in for Azure Storage (data kept in .azurite\)
#   - the Azure Functions host, serving the pages and the API on port 7071
#
# Usage:  .\start.ps1        then open http://localhost:7071/portal
# Stop:   Ctrl+C

$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot

$azurite = Start-Process -FilePath "azurite.cmd" `
    -ArgumentList "--silent", "--location", ".azurite", "--skipApiVersionCheck" `
    -PassThru -WindowStyle Hidden

try {
    if (-not (Test-Path node_modules)) { npm install }
    func start
}
finally {
    # azurite.cmd is a wrapper around node, so stop the whole process tree.
    if (-not $azurite.HasExited) {
        taskkill /PID $azurite.Id /T /F | Out-Null
    }
}
