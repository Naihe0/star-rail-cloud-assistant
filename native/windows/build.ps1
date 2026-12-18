[CmdletBinding()]
param([switch]$InspectRunningWorker)
$ErrorActionPreference = 'Stop'
$compiler = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
if (-not (Test-Path -LiteralPath $compiler)) { throw 'Windows x64 .NET Framework 4.8 required.' }
$shared = Join-Path $PSScriptRoot 'Isolation.cs'
$targets = @('Host','Worker') | Where-Object { Test-Path -LiteralPath (Join-Path $PSScriptRoot "$_.cs") }
$hashes = Get-ChildItem -LiteralPath $PSScriptRoot -Filter '*.cs' -File | Sort-Object Name | ForEach-Object FullName
$digest = ((Get-FileHash -LiteralPath $hashes -Algorithm SHA256).Hash -join '')
$sha = [Security.Cryptography.SHA256]::Create()
try { $id = ([BitConverter]::ToString($sha.ComputeHash([Text.Encoding]::ASCII.GetBytes($digest)))).Replace('-','').Substring(0,20) }
finally { $sha.Dispose() }
$dir = Join-Path $env:LOCALAPPDATA "StarRailNative\bin\$id"
New-Item -ItemType Directory -Force -Path $dir | Out-Null
foreach ($target in $targets) {
    $entry = Join-Path $PSScriptRoot "$target.cs"
    $exe = Join-Path $dir "Rail$target.exe"
    $extra = @(Get-ChildItem -LiteralPath $PSScriptRoot -Filter "$target.*.cs" -File | ForEach-Object FullName)
    if ($target -eq 'Worker') { $extra += Join-Path $PSScriptRoot 'Host.Reconnect.cs' }
    # An elevated running worker can hide its Path from an ordinary inspector.
    if ((Test-Path -LiteralPath $exe) -and (Get-Process -Name "Rail$target" -ErrorAction SilentlyContinue |
        Where-Object {
            ($target -eq 'Host' -and $_.Path -eq $exe) -or
            ($target -eq 'Worker' -and $InspectRunningWorker -and ($_.Path -eq $exe -or -not $_.Path))
        })) {continue}
    & $compiler /nologo /platform:x64 /optimize+ /target:winexe /codepage:65001 /reference:System.Security.dll "/out:$exe" $shared $entry @extra
    if ($LASTEXITCODE -ne 0) { throw "Build failed: $target" }
}
Write-Output $dir
