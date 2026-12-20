[CmdletBinding()]
param([switch]$InspectRunningWorker,[switch]$GuardCommand)
$ErrorActionPreference = 'Stop'
$compiler = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
if (-not (Test-Path -LiteralPath $compiler)) { throw 'Windows x64 .NET Framework 4.8 required.' }
$shared = Join-Path $PSScriptRoot 'Isolation.cs'
$targets = @('Host','Worker','VendorGuard') | Where-Object { Test-Path -LiteralPath (Join-Path $PSScriptRoot "$_.cs") }
$hashes = Get-ChildItem -LiteralPath $PSScriptRoot -Filter '*.cs' -File | Sort-Object Name | ForEach-Object FullName
$digest = ((Get-FileHash -LiteralPath $hashes -Algorithm SHA256).Hash -join '')
$sha = [Security.Cryptography.SHA256]::Create()
try { $id = ([BitConverter]::ToString($sha.ComputeHash([Text.Encoding]::ASCII.GetBytes($digest)))).Replace('-','').Substring(0,20) }
finally { $sha.Dispose() }
$dir = Join-Path $env:LOCALAPPDATA "StarRailNative\bin\$id"
New-Item -ItemType Directory -Force -Path $dir | Out-Null
$guardRunning = @(Get-Process -Name 'RailVendorGuard' -ErrorAction SilentlyContinue | Where-Object {
    $_.SessionId -eq [Diagnostics.Process]::GetCurrentProcess().SessionId
}).Count -gt 0
foreach ($target in $targets) {
    if ($GuardCommand -and $target -ne 'Host') { continue }
    $entry = Join-Path $PSScriptRoot "$target.cs"
    $exe = Join-Path $dir "Rail$target.exe"
    $extra = @(Get-ChildItem -LiteralPath $PSScriptRoot -Filter "$target.*.cs" -File | ForEach-Object FullName)
    if ($target -eq 'Worker') {
        $extra += Join-Path $PSScriptRoot 'Host.Reconnect.cs'
        # The one-use game dispatcher runs the same bounded task transaction
        # in its own process. Only the worker entry point is exposed.
        foreach ($source in 'VendorTasks.cs','VendorLink.cs','VendorGuard.cs') {
            $extra += Join-Path $PSScriptRoot $source
        }
        $extra += '/main:RailLocal.Worker'
    }
    if ($target -in 'Host','VendorGuard') {
        $extra += Join-Path $PSScriptRoot 'VendorTasks.cs'
        $extra += Join-Path $PSScriptRoot 'VendorLink.cs'
        # A time-limited guard pins the first host's image. Keep that exact
        # build while it is waiting for another guarded launch.
        if ($guardRunning -and (Test-Path -LiteralPath $exe -PathType Leaf)) { continue }
    }
    # An elevated running worker can hide its Path from an ordinary inspector.
    if ((Test-Path -LiteralPath $exe) -and (Get-Process -Name "Rail$target" -ErrorAction SilentlyContinue |
        Where-Object {
            ($target -eq 'Host' -and $_.Path -eq $exe) -or
            ($target -eq 'Worker' -and $InspectRunningWorker -and ($_.Path -eq $exe -or -not $_.Path))
        })) {continue}
    if ($target -ne 'VendorGuard') { $extra += $shared }
    & $compiler /nologo /platform:x64 /optimize+ /target:winexe /codepage:65001 /reference:System.Security.dll "/out:$exe" $entry @extra
    if ($LASTEXITCODE -ne 0) { throw "Build failed: $target" }
}
Write-Output $dir
