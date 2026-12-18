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
    foreach ($op in 'Status','CloseGame','StopWorker','End','Inspect','Privacy','Check','CheckReconnect','PreviewStartup','RestoreUserStartup','RestoreSteamStartup','RestoreSessionMarkers') {
        if ((Get-RailProfileDecision $op $true $true) -ne 'normal') { throw "lost $op" }
    }
    [IO.File]::WriteAllBytes($path,[byte[]]@())
    if (-not (Test-RailProfileGuard -Path $path)) { throw 'empty marker' }
    function New-RailSampleEvent([int]$Id,[string]$Value) {
        [pscustomobject]@{ Id=$Id; Properties=@([pscustomobject]@{Value=$Value}) }
    }
    $start = @(New-RailSampleEvent 9648 'DesktopStartupApps')
    $end = @((New-RailSampleEvent 9649 'DesktopStartupApps'), (New-RailSampleEvent 9649 'Finalize'))
    $run = @(9705,9706 | ForEach-Object { New-RailSampleEvent $_ 'Software\Microsoft\Windows\CurrentVersion\Run' })
    $once = @(9705,9706 | ForEach-Object { New-RailSampleEvent $_ 'Software\Microsoft\Windows\CurrentVersion\RunOnce' })
    if ((Get-RailStartupOutcome ($start+$run+$run+$once+$end)) -ne 'RunObserved') { throw 'missing normal shell pass' }
    if ((Get-RailStartupOutcome ($start+$once+$end)) -ne 'RunOnceOnly') { throw 'missing skipped Run pass' }
    foreach ($case in ($once+$end),($start+$run),($start+$run[0]+$once+$end),($start+$end)) {
        if ((Get-RailStartupOutcome $case) -ne 'Unknown') { throw 'accepted incomplete shell pass' }
    }
    Write-Output 'verified'
} finally {
    if ([IO.File]::Exists($path)) { Remove-Item -LiteralPath $path }
}
