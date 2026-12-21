# Starts Echoes Music in dev mode. Makes sure cargo is on PATH even in shells
# opened before Rust was installed.
$cargoBin = Join-Path $env:USERPROFILE ".cargo\bin"
if (-not (($env:Path -split ";") -contains $cargoBin)) { $env:Path = "$cargoBin;$env:Path" }
Set-Location (Split-Path $PSScriptRoot -Parent)
npm run tauri dev
