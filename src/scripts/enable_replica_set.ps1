# Run this script in an elevated PowerShell session (Run as Administrator)

$cfgPath = "C:\Program Files\MongoDB\Server\9.0\bin\mongod.cfg"
$bakPath = "C:\Program Files\MongoDB\Server\9.0\bin\mongod.cfg.bak"

Write-Host "=== MongoDB Single-Node Replica Set Configuration ===" -ForegroundColor Cyan

# 1. Check Administrator elevation
$isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $isAdmin) {
    Write-Error "This script must be run as Administrator! Please right-click PowerShell and choose 'Run as Administrator'."
    exit 1
}

# 2. Check config file existence
if (-not (Test-Path $cfgPath)) {
    Write-Error "Config file not found at: $cfgPath"
    exit 1
}

# 3. Backup configuration file
if (-not (Test-Path $bakPath)) {
    Copy-Item $cfgPath $bakPath -Force
    Write-Host "Created backup of mongod.cfg at: $bakPath" -ForegroundColor Green
}

# 4. Check if replSetName is already present
$content = Get-Content $cfgPath -Raw
if ($content -match "replSetName:\s*rs0") {
    Write-Host "mongod.cfg already contains replSetName: rs0" -ForegroundColor Yellow
} else {
    $replBlock = "replication:`r`n  replSetName: rs0"
    if ($content -match "#replication:") {
        $newContent = $content -replace "#replication:", $replBlock
    } else {
        $newContent = $content + "`r`n$replBlock`r`n"
    }
    # Write UTF-8 without BOM to preserve YAML compatibility
    $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
    [System.IO.File]::WriteAllText($cfgPath, $newContent, $utf8NoBom)
    Write-Host "Updated mongod.cfg with replSetName: rs0" -ForegroundColor Green
}

# 5. Restart MongoDB Service
Write-Host "Restarting MongoDB Windows Service..." -ForegroundColor Cyan
Restart-Service MongoDB
$service = Get-Service MongoDB
Write-Host "MongoDB Service Status: $($service.Status)" -ForegroundColor Green

Write-Host "`nConfiguration complete! You can now return to the agent to complete replica set initialization." -ForegroundColor Green
