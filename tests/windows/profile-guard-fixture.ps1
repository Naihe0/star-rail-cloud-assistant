# Use only a temporary fixture. Never call Connect, Play or the installed host.
param([Parameter(Mandatory)][string]$Scratch)
$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot '..\..\native\windows\profile-guard.ps1')
$path=Join-Path $Scratch 'profile-protected.v1'
if (Test-RailProfileGuard -Path $path) { throw 'fixture already exists' }
try {
    Enable-RailProfileGuard -Path $path
    if (-not (Test-RailProfileGuard -Path $path)) { throw 'no marker' }
    [IO.File]::WriteAllText($path,'preserve')
    Enable-RailProfileGuard -Path $path
    if ([IO.File]::ReadAllText($path) -ne 'preserve') { throw 'rewrote marker' }
    foreach ($operation in 'Connect','connect','Reconnect','Play','PLAY') {
        if ((Get-RailProfileDecision $operation $true $false) -ne 'blocked') { throw "unprotected $operation" }
        if ((Get-RailProfileDecision $operation $false $false) -ne 'normal') { throw "wrong profile for $operation" }
    }
    if ((Get-RailProfileDecision 'Connect' $true $true) -ne 'status') { throw 'existing binding' }
    foreach ($op in 'Reconnect','Play') {
        if ((Get-RailProfileDecision $op $true $true) -ne 'blocked') { throw "unexpected $op" }
    }
    foreach ($op in 'Status','CloseGame','StopWorker','End','Inspect','Privacy','Check','CheckReconnect','PreviewStartup','RestoreUserStartup','RestoreSteamStartup') {
        if ((Get-RailProfileDecision $op $true $true) -ne 'normal') { throw "lost $op" }
    }
    [IO.File]::WriteAllBytes($path,[byte[]]@())
    if (-not (Test-RailProfileGuard -Path $path)) { throw 'empty marker' }
    Write-Output 'verified'
} finally {
    if ([IO.File]::Exists($path)) { Remove-Item -LiteralPath $path }
}
