<#
.SYNOPSIS
  Register the Optitex MCP server with Claude Desktop (Windows PowerShell 5.1 compatible).

  Adds (or updates) only the "optitex" entry under "mcpServers" in
  claude_desktop_config.json and keeps every other setting. Writes the file to
  %APPDATA%\Claude and, for the Microsoft Store build of Claude Desktop, to its
  package folder as well. An existing file is backed up first (.bak).
#>
$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $PSScriptRoot
$Server = Join-Path $Root 'mcp-server'
$Python = Join-Path $Server '.venv\Scripts\python.exe'
if (-not (Test-Path $Python)) { throw "Python venv not found: $Python. Run .\scripts\dev.ps1 -Setup first." }

$targets = @(Join-Path $env:APPDATA 'Claude')
$pkg = Get-ChildItem (Join-Path $env:LOCALAPPDATA 'Packages') -Directory -Filter 'Claude_*' -ErrorAction SilentlyContinue
foreach ($p in $pkg) { $targets += (Join-Path $p.FullName 'LocalCache\Roaming\Claude') }

$entry = [pscustomobject]@{
    command = $Python
    args    = @('-m', 'ocp_mcp')
    env     = [pscustomobject]@{ PYTHONPATH = $Server }
}

foreach ($dir in $targets) {
    if (-not (Test-Path $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }
    $file = Join-Path $dir 'claude_desktop_config.json'
    $config = [pscustomobject]@{}
    if (Test-Path $file) {
        Copy-Item $file "$file.bak" -Force
        $raw = [System.IO.File]::ReadAllText($file)
        if ($raw.Trim()) { $config = $raw | ConvertFrom-Json }
    }
    if (-not ($config.PSObject.Properties.Name -contains 'mcpServers')) {
        $config | Add-Member -NotePropertyName mcpServers -NotePropertyValue ([pscustomobject]@{})
    }
    if ($config.mcpServers.PSObject.Properties.Name -contains 'optitex') {
        $config.mcpServers.optitex = $entry
    } else {
        $config.mcpServers | Add-Member -NotePropertyName optitex -NotePropertyValue $entry
    }
    $json = $config | ConvertTo-Json -Depth 20
    # UTF-8 without BOM so Claude Desktop's JSON parser accepts it.
    [System.IO.File]::WriteAllText($file, $json, (New-Object System.Text.UTF8Encoding($false)))
    Write-Host "Wrote $file"
}
Write-Host 'Done. Quit Claude Desktop completely (also from the tray) and open it again.'
