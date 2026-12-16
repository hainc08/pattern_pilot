<#
.SYNOPSIS
  Developer helper for PatternPilot (Windows PowerShell 5.1 compatible).

.EXAMPLE
  .\scripts\dev.ps1 -Setup     # create the Python venv and install npm packages
  .\scripts\dev.ps1 -Test      # pytest + stdio MCP smoke test + tsc + build + UI smoke test
  .\scripts\dev.ps1            # start the desktop app in dev mode
  .\scripts\dev.ps1 -Package   # build the Windows installer (desktop-app\release)
#>
[CmdletBinding()]
param(
    [switch]$Setup,
    [switch]$Test,
    [switch]$Package
)

$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $PSScriptRoot
$Server = Join-Path $Root 'mcp-server'
$Desktop = Join-Path $Root 'desktop-app'
$Python = Join-Path $Server '.venv\Scripts\python.exe'

# Keep the Electron download cache inside the project folder.
$env:electron_config_cache = Join-Path $Root 'runtime\electron-cache'

function Invoke-Step {
    param([string]$Title, [scriptblock]$Block)
    Write-Host ''
    Write-Host "==> $Title" -ForegroundColor Cyan
    & $Block
    if ($LASTEXITCODE -ne 0) {
        throw "$Title failed (exit code $LASTEXITCODE)"
    }
}

if ($Setup) {
    if (-not (Test-Path $Python)) {
        Invoke-Step 'Create Python 3.11 venv' { py -3.11 -m venv (Join-Path $Server '.venv') }
    }
    Invoke-Step 'Install Python packages' { & $Python -m pip install -r (Join-Path $Server 'requirements.txt') }
    Push-Location $Desktop
    try {
        Invoke-Step 'Install npm packages' { npm install }
    }
    finally {
        Pop-Location
    }
    return
}

if (-not (Test-Path $Python)) {
    throw "Python venv not found at $Python. Run .\scripts\dev.ps1 -Setup first."
}

if ($Test) {
    Push-Location $Server
    try {
        Invoke-Step 'pytest (mcp-server)' { & $Python -m pytest -q }
        Invoke-Step 'stdio MCP smoke test' { & $Python smoke_test.py }
    }
    finally {
        Pop-Location
    }
    Push-Location $Desktop
    try {
        Invoke-Step 'TypeScript check' { npx tsc --noEmit }
        Invoke-Step 'Build desktop app' { npx electron-vite build }
        Invoke-Step 'Desktop UI smoke test' { node scripts\smoke-ui.mjs }
    }
    finally {
        Pop-Location
    }
    Write-Host ''
    Write-Host 'All checks passed.' -ForegroundColor Green
    return
}

Push-Location $Desktop
try {
    if ($Package) {
        # 1. The MCP server as a standalone ocp-mcp.exe, so the target PC needs no Python.
        Push-Location $Server
        try {
            Invoke-Step 'Install PyInstaller' { & $Python -m pip install --quiet "pyinstaller>=6.10" }
            Invoke-Step 'Build ocp-mcp.exe' {
                & $Python -m PyInstaller --noconfirm --clean --onedir --console --name ocp-mcp `
                    --distpath build\dist --workpath build\work --specpath build `
                    --paths . `
                    --collect-submodules mcp --collect-submodules ocp_mcp `
                    --collect-submodules pywinauto --collect-submodules comtypes `
                    packaging\ocp_mcp_entry.py
            }
            $Exe = Join-Path $Server 'build\dist\ocp-mcp\ocp-mcp.exe'
            # The packaged server must start and list its tools over stdio.
            Invoke-Step 'Check ocp-mcp.exe' { & $Python smoke_test.py --server $Exe }
        }
        finally {
            Pop-Location
        }
        Push-Location $Desktop
        # 2. The Electron app + installer (desktop-app\release\PatternPilot Setup <version>.exe).
        Invoke-Step 'Build Windows installer' { npm run dist }
        Write-Host ''
        Write-Host "Installer: $(Join-Path $Desktop 'release')" -ForegroundColor Green
    }
    else {
        Invoke-Step 'Start desktop app (dev)' { npm run dev }
    }
}
finally {
    Pop-Location
}
