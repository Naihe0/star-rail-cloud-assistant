# Windows PowerShell 5.1 or PowerShell 7, x64. Does not enable RDP or change policies.
[CmdletBinding()]
param(
    [Parameter(Position=0)]
    [ValidateSet('Check','Connect','SelfTest','Status','Replay','Play','Inspect','Activate','Show','Hide','CloseGame','StopWorker','End','RestoreSteamStartup')]
    [string]$Mode = 'Status',
    [string]$GamePath,
    [switch]$Hold
)
$ErrorActionPreference = 'Stop'
if ($env:OS -ne 'Windows_NT' -or -not [Environment]::Is64BitOperatingSystem) { throw 'Windows x64 required.' }
$stateDir = Join-Path $env:LOCALAPPDATA 'StarRailNative\active'
$hostLog = Join-Path $stateDir 'host.log'
$workerLog = Join-Path $stateDir 'worker.log'
$manual = Join-Path $stateDir 'manual.flag'
$gameFile = Join-Path $stateDir 'game-path.txt'
$callerSession = [Diagnostics.Process]::GetCurrentProcess().SessionId
$controller = @(Get-Process -Name 'RailHost' -ErrorAction SilentlyContinue | Where-Object { $_.SessionId -eq $callerSession })
$game = @(Get-Process -Name 'StarRail' -ErrorAction SilentlyContinue)

function Get-RailBinding {
    if (-not (Test-Path -LiteralPath $hostLog)) { return }
    $ready = [regex]::Match([IO.File]::ReadAllText($hostLog), 'ready parent=(\d+) child=(\d+) epoch=(\d+) pid=(\d+)')
    if (-not $ready.Success -or [int]$ready.Groups[1].Value -ne $callerSession) { return }
    $childId = [int]$ready.Groups[2].Value
    $process = Get-Process -Id ([int]$ready.Groups[4].Value) -ErrorAction SilentlyContinue
    if ($childId -le 0 -or $childId -eq $callerSession -or -not $process -or
        $process.ProcessName -ne 'RailHost' -or $process.SessionId -ne $callerSession) { return }
    return [pscustomobject]@{ Parent=$callerSession; Child=$childId; Epoch=$ready.Groups[3].Value; HostPid=$process.Id }
}
function Get-RailWorker {
    return @(Get-Process -Name 'RailWorker' -ErrorAction SilentlyContinue | Where-Object { $_.SessionId -eq $binding.Child })
}
function Wait-RailWorkerExit {
    # A normal controller may not get a wait handle for the elevated worker.
    # Recheck membership in the bound child instead of treating that as exit.
    $watch = [Diagnostics.Stopwatch]::StartNew()
    while (@(Get-RailWorker).Count -and $watch.ElapsedMilliseconds -lt 15000) {
        Start-Sleep -Milliseconds 150
    }
    if (@(Get-RailWorker).Count) { throw 'Worker still running. Check worker.log. No process was terminated.' }
}
function Get-RailPipe([string]$Name) {
    $path = Join-Path $stateDir "$Name.json"
    if (-not (Test-Path -LiteralPath $path)) { return }
    $endpoint = [IO.File]::ReadAllText($path) | ConvertFrom-Json
    if ($endpoint.parent -eq $binding.Parent -and $endpoint.session -eq $binding.Child -and
        $endpoint.epoch -eq $binding.Epoch -and $endpoint.replay -eq ($Name -eq 'replay')) {
        $p = Get-Process -Id $endpoint.pid -ErrorAction SilentlyContinue
        $expected = if ($Name -eq 'replay') { 'RailWorker' } else { 'StarRail' }
        if ($p -and $p.SessionId -eq $binding.Child -and $p.ProcessName -eq $expected) { return $endpoint }
    }
}
function Get-RailState {
    $session = Get-RailBinding
    if ($session) {
        $binding = $session
        $play = Get-RailPipe 'pipe'
        $replay = Get-RailPipe 'replay'
        return [pscustomobject]@{
            Connected=$true; Parent=$session.Parent; Child=$session.Child; HostPid=$session.HostPid
            Manual=(Test-Path -LiteralPath $manual)
            WorkerCount=@(Get-RailWorker).Count; Play=[bool]$play; Replay=[bool]$replay
            GamePid=$play.pid; GamePresent=[bool]@(Get-Process -Name 'StarRail' -ErrorAction SilentlyContinue)
        }
    }
    return [pscustomobject]@{ Connected=$false; Parent=$callerSession; GamePresent=($game.Count -gt 0) }
}
function Send-RailHostCommand([string]$Command) {
    $file = Join-Path $stateDir 'host.command'
    $tmp = Join-Path $stateDir ('request-' + [guid]::NewGuid().ToString('N') + '.tmp')
    [IO.File]::WriteAllText($tmp, $Command)
    [IO.File]::Move($tmp, $file)
    for ($i=0; $i -lt 25 -and (Test-Path -LiteralPath $file); $i++) { Start-Sleep -Milliseconds 100 }
    if (Test-Path -LiteralPath $file) { throw 'Host did not acknowledge the command.' }
}

if ($Hold -and $Mode -ne 'Connect') { throw 'Hold is for Connect only.' }
if ($GamePath -and $Mode -ne 'Play') { throw 'GamePath is for Play only.' }
if ($Mode -eq 'Status') { Get-RailState; return }

if ($Mode -in @('Check','Connect','RestoreSteamStartup')) {
    if ($controller.Count -gt 0) {
        if ($Mode -eq 'RestoreSteamStartup') { throw 'Let the active host restore its own startup setting.' }
        if (-not (Get-RailBinding)) { throw 'Existing host is not ready.' }
        Get-RailState
        return
    }
    if ($Mode -eq 'Connect' -and $game.Count) { throw 'Existing game detected. No session opened.' }
    $bin = & (Join-Path $PSScriptRoot 'build.ps1')
    $argument = if ($Mode -eq 'Check') { 'probe' } elseif ($Mode -eq 'RestoreSteamStartup') { 'restore-steam' } else { 'connect' }
    if ($Mode -eq 'Connect') {
        $features = Join-Path $PSScriptRoot '..\..\.local\native\features.json'
        if (Test-Path -LiteralPath $features -PathType Leaf) {
            $prefs = [IO.File]::ReadAllText($features) | ConvertFrom-Json
            if ($null -ne $prefs.PSObject.Properties['pauseSteamStartup']) {
                if ($prefs.pauseSteamStartup -isnot [bool]) { throw 'Expected a boolean pauseSteamStartup.' }
                if ($prefs.pauseSteamStartup) { $argument = 'connect-pause-steam' }
            }
        }
    }
    $process = Start-Process -FilePath (Join-Path $bin 'RailHost.exe') -ArgumentList $argument -WindowStyle Hidden -PassThru
    if ($Mode -eq 'RestoreSteamStartup') {
        if (-not $process.WaitForExit(12000) -or $process.ExitCode) { throw 'Check the Steam startup state in Windows Settings.' }
        Get-Content -LiteralPath $hostLog -Tail 2
        return
    }
    if ($Mode -eq 'Check') {
        if (-not $process.WaitForExit(12000)) { throw 'Probe timed out.' }
        Get-Content -LiteralPath $hostLog -Tail 6
        if ($process.ExitCode -ne 0) { throw 'Windows child session or RDP control unavailable.' }
        return
    }
    for ($i=0; $i -lt 500 -and -not $process.HasExited; $i++) {
        $binding = Get-RailBinding
        if ($binding -and $binding.HostPid -eq $process.Id) { break }
        Start-Sleep -Milliseconds 250
    }
    if ($process.HasExited -or -not $binding) {
        Get-Content -LiteralPath $hostLog -Tail 6
        throw 'Isolated host did not become ready.'
    }
    Get-RailState
    if ($Hold) { $process.WaitForExit() }
    return
}
$binding = Get-RailBinding
if (-not $binding) { throw 'Connect a new isolated host first.' }
if ($Mode -notin @('Show','Hide','StopWorker') -and (Test-Path -LiteralPath $manual)) {
    throw 'The child is under manual control. Hide it before resuming.'
}
if ($Mode -in @('Show','Hide','End')) {
    if ($Mode -eq 'Show' -and @(Get-RailWorker).Count) { throw 'Stop the worker before handing over.' }
    if ($Mode -eq 'End' -and -not $game.Count -and -not (Get-RailPipe 'replay')) { Wait-RailWorkerExit }
    if ($Mode -eq 'End' -and (@(Get-RailWorker).Count -gt 0 -or @($game | Where-Object { $_.SessionId -eq $binding.Child }).Count -gt 0)) {
        throw 'Close the isolated game and stop its worker before ending the session.'
    }
    Send-RailHostCommand $Mode.ToLowerInvariant()
    if ($Mode -in @('Show','Hide')) {
        for ($i=0; $i -lt 25 -and (Test-Path -LiteralPath $manual) -ne ($Mode -eq 'Show'); $i++) {
            Start-Sleep -Milliseconds 100
        }
        if ((Test-Path -LiteralPath $manual) -ne ($Mode -eq 'Show')) { throw 'Manual control switch failed.' }
    }
    if ($Mode -eq 'End') {
        $hostProcess = Get-Process -Id $binding.HostPid -ErrorAction SilentlyContinue
        if ($hostProcess -and -not $hostProcess.WaitForExit(10000)) { throw 'Host still running. Check host.log.' }
        if ([IO.File]::ReadAllText($hostLog) -notmatch 'end-requested') { throw 'No verified child logoff acknowledgement.' }
    }
    Get-Content -LiteralPath $hostLog -Tail 2
    return
}

if ($Mode -in @('StopWorker','CloseGame')) {
    $endpoint = Get-RailPipe 'pipe'
    $isReplay = [bool](Get-RailPipe 'replay')
    if ((-not $endpoint -and -not $isReplay) -or ($isReplay -and $Mode -eq 'CloseGame')) { throw 'No matching endpoint.' }
    if ($isReplay) { $endpoint = Get-RailPipe 'replay' }
    & node (Join-Path $PSScriptRoot '..\close.mjs') $Mode $binding.Parent $binding.Child $binding.Epoch $endpoint.pid $endpoint.replay
    if ($LASTEXITCODE -ne 0) { throw 'Unable to request a graceful close.' }
    Wait-RailWorkerExit
    Get-RailState
    return
}

if ($Mode -in @('SelfTest','Play','Replay') -and @(Get-RailWorker).Count) { throw 'A worker is already active.' }
if ($Mode -in @('SelfTest','Replay') -and $game.Count) { throw 'Tests require a session without a game.' }
if ($Mode -in @('Activate','Inspect') -and -not (Get-RailPipe 'pipe')) { throw 'No isolated game available.' }
if ($Mode -eq 'Replay' -and -not (Test-Path -LiteralPath (Join-Path $stateDir 'replay\steps.json'))) {
    throw 'Prepare a private replay first.'
}
if ($Mode -eq 'Play') {
    if ($game.Count -gt 1 -or ($game.Count -eq 1 -and $game[0].SessionId -ne $binding.Child)) {
        throw 'A game outside this isolated session is already running.'
    }
    if (-not $GamePath -and (Test-Path -LiteralPath $gameFile)) { $GamePath = [IO.File]::ReadAllText($gameFile).Trim() }
    if (-not $GamePath -or $GamePath -notmatch '^[A-Za-z]:\\' -or
        [IO.Path]::GetFileName($GamePath) -ne 'StarRail.exe') { throw 'Supply -GamePath with the full local path to StarRail.exe.' }
    $full = (Get-Item -LiteralPath $GamePath).FullName
    $signature = Get-AuthenticodeSignature -LiteralPath $full
    if ($signature.Status -ne 'Valid' -or $signature.SignerCertificate.GetNameInfo('SimpleName',$false) -notin
        @('miHoYo Co.,Ltd.', 'miHoYo Co., Ltd.', 'COGNOSPHERE PTE. LTD.')) { throw 'Unrecognized publisher or invalid signature.' }
    [IO.File]::WriteAllText($gameFile,$full)
}

$bin = & (Join-Path $PSScriptRoot 'build.ps1') -InspectRunningWorker:($Mode -in @('Inspect','Activate'))
$startArgs = @{ FilePath=(Join-Path $bin 'RailWorker.exe'); ArgumentList=$Mode.ToLowerInvariant(); PassThru=$true; WindowStyle='Hidden' }
# Only explicit Play requires a user-approved Windows elevation prompt.
if ($Mode -eq 'Play') { $startArgs.Verb = 'RunAs' }
$before = if (Test-Path -LiteralPath $workerLog) { [IO.File]::ReadAllText($workerLog).Length } else { 0 }
$dispatcher = Start-Process @startArgs
if (-not $dispatcher.WaitForExit(20000) -or $dispatcher.ExitCode -ne 0) { throw 'Dispatch failed. Check worker.log.' }
$ready = $false
for ($i=0; $i -lt 120; $i++) {
    Start-Sleep -Milliseconds 200
    if (-not (Test-Path -LiteralPath $workerLog)) { continue }
    try { $latest = [IO.File]::ReadAllText($workerLog).Substring($before) }
    catch [System.IO.IOException] { continue }
    if ($latest -match 'Z error ') { break }
    if ($Mode -eq 'Play') { $ready = [bool](Get-RailPipe 'pipe') -and $latest -match 'worker-ready' }
    elseif ($Mode -eq 'Replay') { $ready = [bool](Get-RailPipe 'replay') -and $latest -match 'worker-ready' }
    elseif ($Mode -eq 'SelfTest') { $ready = $latest -match 'selftest pass' }
    elseif ($Mode -eq 'Inspect') { $ready = $latest -match 'game-active=' }
    else { $ready = $latest -match 'active=True' }
    if ($ready) { break }
}
if (-not $ready) { Get-Content -LiteralPath $workerLog -Tail 5; throw 'Worker not ready. See worker.log.' }
if ($Mode -eq 'SelfTest') { Wait-RailWorkerExit }
if ($Mode -in @('SelfTest','Inspect','Activate')) { $latest.Trim() }
Get-RailState
