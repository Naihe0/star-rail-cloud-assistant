[CmdletBinding()]
param()
$ErrorActionPreference = 'Stop'
if (-not [Environment]::Is64BitProcess -or $env:OS -ne 'Windows_NT') { throw 'Windows x64 required.' }
$compiler = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
$meta = Join-Path $env:WINDIR 'System32\WinMetadata'
$sources = @(Get-ChildItem -LiteralPath $PSScriptRoot -Filter '*.cs' -File | Sort-Object Name | ForEach-Object FullName)
$sha = [Security.Cryptography.SHA256]::Create()
try {
    $digest = foreach ($source in ($sources + $PSCommandPath)) {
        [BitConverter]::ToString($sha.ComputeHash([IO.File]::ReadAllBytes($source)))
    }
    $key = [BitConverter]::ToString($sha.ComputeHash([Text.Encoding]::ASCII.GetBytes($digest -join ''))).Replace('-','').Substring(0,20)
}
finally { $sha.Dispose() }
$dir = Join-Path $env:LOCALAPPDATA "StarRailNative\background\$key"
New-Item -ItemType Directory -Force -Path $dir | Out-Null
$exe = Join-Path $dir 'WindowProbe.exe'
if (-not (Test-Path -LiteralPath $exe)) {
    $refs = @('System.Runtime.dll','System.Runtime.WindowsRuntime.dll','System.Runtime.InteropServices.WindowsRuntime.dll',
        "$meta\Windows.Foundation.winmd",
        "$meta\Windows.Graphics.winmd","$meta\Windows.Storage.winmd") | ForEach-Object { "/r:$_" }
    $output = & $compiler /nologo /platform:x64 /optimize+ /codepage:65001 "/out:$exe" @refs @sources
    if ($LASTEXITCODE -ne 0) { throw "Probe build failed: $output" }
}
Write-Output $exe
