# Windows PowerShell 5.1 or PowerShell 7, x64. Does not enable RDP or change policies.
[CmdletBinding()]
param(
    [Parameter(Position=0)]
    [ValidateSet('Check','Connect','CheckReconnect','Reconnect','SelfTest','Status','Replay','Play','ResumeWorker','Inspect','Activate','CloseCiscoNotice','Show','Hide','CloseGame','CloseBehindGuide','StopWorker','End','RestoreSteamStartup','RestoreUserStartup','RestoreSessionMarkers','PreviewStartup','PreviewVendorStartup','CheckVendorGuard','StopVendorGuard','ConfirmVendorStartup','Privacy','ProtectProfile')]
    [string]$Mode = 'Status',
    [string]$GamePath,
    [int]$ExistingChild,
    [int]$ExistingGame,
    [switch]$ReplaceWorker,
    [ValidateSet('Chrome','Edge','QQ','Discord','OneDrive','GoogleDrive','WallpaperEngine','Gemini','LGHUB')]
    [string[]]$PauseStartupApps,
    [switch]$AllUserStartup,
    [switch]$StartupTrial,
    [switch]$PrepareGame,
    [switch]$UseService,
    [switch]$ConfirmChildNotice,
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
    $ready = [regex]::Match([IO.File]::ReadAllText($hostLog), '^([^\r\n ]+) ready parent=(\d+) child=(\d+) epoch=(\d+) pid=(\d+)(?: game=(\d+) born=(\d+))?\r?$', 'Multiline,RightToLeft')
    if (-not $ready.Success -or [int]$ready.Groups[2].Value -ne $callerSession) { return }
    $childId = [int]$ready.Groups[3].Value
    $process = Get-Process -Id ([int]$ready.Groups[5].Value) -ErrorAction SilentlyContinue
    if ($childId -le 0 -or $childId -eq $callerSession -or -not $process -or
        $process.ProcessName -ne 'RailHost' -or $process.SessionId -ne $callerSession) { return }
    $readyAt = [DateTimeOffset]::ParseExact($ready.Groups[1].Value, 'o', [Globalization.CultureInfo]::InvariantCulture)
    if ($process.StartTime.ToUniversalTime() -gt $readyAt.UtcDateTime) { return }
    return [pscustomobject]@{ Parent=$callerSession; Child=$childId; Epoch=$ready.Groups[4].Value; HostPid=$process.Id;
        OriginalGame=[int]$ready.Groups[6].Value; GameBirth=$ready.Groups[7].Value }
}
function Get-RailWorker {
    return @(Get-Process -Name 'RailWorker' -ErrorAction SilentlyContinue | Where-Object { $_.SessionId -eq $binding.Child })
}
function Get-RailPreparedLauncher($Session) {
    $receipt = Join-Path $stateDir ("trial-"+$Session.HostPid+"-"+$Session.Epoch+".ready")
    if (-not (Test-Path -LiteralPath $receipt -PathType Leaf)) { return 0 }
    $bytes = [IO.File]::ReadAllBytes($receipt)
    if ($bytes.Length -eq 6 -and $bytes[0] -eq 0x41 -and $bytes[1] -eq 1) { return 0 }
    if ($bytes.Length -eq 1 -and $bytes[0] -eq 10) { return 0 }
    if ($bytes.Length -ne 10 -or $bytes[0] -ne 0x42 -or $bytes[1] -ne 1 -or
        [BitConverter]::ToUInt32($bytes,2) -gt 1024 -or [BitConverter]::ToInt32($bytes,6) -le 0) {
        throw 'Invalid startup receipt. No launch attempted.'
    }
    return [BitConverter]::ToInt32($bytes,6)
}
function Test-RailPreparedLauncher($Session,[int]$Launcher) {
    if ($Launcher -le 0) { return $false }
    $candidate = Get-Process -Id $Launcher -ErrorAction SilentlyContinue
    $owner = Get-Process -Id $Session.HostPid -ErrorAction SilentlyContinue
    return [bool]($candidate -and $owner -and $candidate.SessionId -eq $Session.Parent -and
        $candidate.ProcessName -eq 'RailWorker' -and $candidate.StartTime -ge $owner.StartTime -and
        $candidate.StartTime.ToFileTimeUtc() -le [long]$Session.Epoch + 20000000)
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
        $prepared = 0
        try { $prepared=Get-RailPreparedLauncher $session } catch { $prepared=-1 }
        return [pscustomobject]@{
            Connected=$true; Parent=$session.Parent; Child=$session.Child; HostPid=$session.HostPid
            Manual=(Test-Path -LiteralPath $manual)
            WorkerCount=@(Get-RailWorker).Count; Play=[bool]$play; Replay=[bool]$replay
            GamePid=$play.pid; GamePresent=[bool]@(Get-Process -Name 'StarRail' -ErrorAction SilentlyContinue)
            Epoch=$session.Epoch; OriginalGame=$session.OriginalGame; GameBirth=$session.GameBirth
            PreparedGame=(Test-RailPreparedLauncher $session $prepared)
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

if ($Hold -and $Mode -notin @('Connect','Reconnect')) { throw 'Hold is for Connect and Reconnect only.' }
if ($GamePath -and $Mode -ne 'Play') { throw 'GamePath is for Play only.' }
if ($PrepareGame -and (-not $StartupTrial -or $Mode -notin 'Connect','Play' -or
    ($Mode -eq 'Connect' -and -not $AllUserStartup) -or $GamePath)) {
    throw 'PrepareGame requires a protected new login or its bound Play, using the saved game only.'
}
$preparedPlay = $false
if (($Mode -eq 'CloseCiscoNotice') -ne [bool]$ConfirmChildNotice) {
    throw 'Closing this reminder requires explicit approval for the child window.'
}
if ($UseService -and -not $PrepareGame) { throw 'UseService requires a prepared game launch.' }
$serviceBin=$null
if ($PrepareGame) {
    $serviceState=& (Join-Path $PSScriptRoot 'service.ps1') Check
    if ($serviceState -eq 'ready') {
        $serviceBin=Join-Path ([Environment]::GetFolderPath('ProgramFiles')) 'Star Rail Assistant Desktop'
    } elseif ($UseService -or $serviceState -ne 'absent') {
        throw "Desktop service unavailable ($serviceState). No fallback attempted."
    }
}
$resumeOnly = $Mode -eq 'ResumeWorker'
if ($ReplaceWorker -and -not $resumeOnly) { throw 'ReplaceWorker requires ResumeWorker.' }
$reattach = $Mode -in @('CheckReconnect','Reconnect')
if (($reattach -or $resumeOnly) -and ($ExistingChild -le 0 -or $ExistingGame -le 0 -or $ExistingChild -eq $callerSession)) {
    throw 'Provide the existing isolated session ID and original game PID.'
}
if (-not $reattach -and -not $resumeOnly -and ($ExistingChild -or $ExistingGame)) { throw 'ExistingChild and ExistingGame are for reconnection only.' }
if ($PSBoundParameters.ContainsKey('PauseStartupApps') -and
    ($Mode -notin 'Connect','PreviewStartup' -or -not $PauseStartupApps -or
    @($PauseStartupApps | Sort-Object -Unique).Count -ne $PauseStartupApps.Count)) {
    throw 'Choose distinct startup apps for PreviewStartup or Connect only.'
}
if ($AllUserStartup -and ($PauseStartupApps -or $Mode -notin 'PreviewStartup','Connect' -or
    ($Mode -eq 'Connect' -and -not $StartupTrial))) {
    throw 'AllUserStartup requires a read-only preview or an explicitly protected new sign-in.'
}
$accountJournal = Join-Path $stateDir 'account-startup.pending'
$vendorJournal = Join-Path $stateDir 'vendor-startup.pending'
$guardCommand = $Mode -in @('StopVendorGuard','CheckVendorGuard')
if ($Mode -eq 'PreviewVendorStartup') {
    if (-not ('RailLocal.VendorPreview' -as [type])) {
        $source = Join-Path $PSScriptRoot 'VendorTasks.cs'
        if ($PSVersionTable.PSEdition -eq 'Desktop') {
            Add-Type -Path $source -ReferencedAssemblies System,System.Core,System.Xml
        } else { Add-Type -Path $source }
    }
    [RailLocal.VendorPreview]::Preview()
    return
}
if ($Mode -in 'Connect','Reconnect','Play','ResumeWorker','SelfTest','Replay' -and (Test-Path -LiteralPath $vendorJournal)) {
    throw 'Vendor startup recovery pending. Check Privacy before a new connection.'
}
if ($Mode -eq 'PreviewStartup') {
    if ($AllUserStartup) {
        if (-not ('RailLocal.AccountStartupSummary' -as [type])) { Add-Type -Path (Join-Path $PSScriptRoot 'Host.AccountStartup.cs') }
        [RailLocal.AccountStartupSummary]::Preview()
        return
    }
    if (-not $PauseStartupApps) { throw 'Choose apps with -PauseStartupApps for a read-only preview.' }
    if (-not ('RailLocal.StartupPreview' -as [type])) { Add-Type -Path (Join-Path $PSScriptRoot 'Host.UserStartup.cs') }
    foreach ($app in $PauseStartupApps) {
        [pscustomobject]@{App=$app; WouldPause=[RailLocal.StartupPreview]::Count($app); ReadOnly=$true}
    }
    return
}
if ($Mode -eq 'Status') { Get-RailState; return }

if ($StartupTrial -and ($Mode -notin 'Connect','Play' -or $game.Count -gt 0 -or
    ($Mode -eq 'Connect' -and ((-not $AllUserStartup -and $PauseStartupApps.Count -ne 9 -or $controller.Count -gt 0) -or
        (Test-Path -LiteralPath (Join-Path $stateDir 'session-markers.pending')))))) {
    throw 'StartupTrial requires a fresh protected Connect without pending markers or Play in that verified child.'
}
# Preserve access to the running game and the normal shutdown path. Profile
# protection is independent of the project's previous Steam-only preference.
if ($Mode -in 'Privacy','ProtectProfile','Connect','Reconnect','Play') {
    . (Join-Path $PSScriptRoot 'profile-guard.ps1')
    $guardPath = Get-RailProfileGuardPath
    if ($Mode -eq 'ProtectProfile') { Enable-RailProfileGuard -Path $guardPath }
    $profileProtected = Test-RailProfileGuard -Path $guardPath
    $existingBinding = [bool](Get-RailBinding)
    if ($Mode -in 'Privacy','ProtectProfile') {
        $report = Get-RailProfileReport $profileProtected $existingBinding ($game.Count -gt 0)
        $report | Add-Member -NotePropertyMembers @{
            AccountStartupPending=(Test-Path -LiteralPath $accountJournal)
            VendorStartupPending=(Test-Path -LiteralPath $vendorJournal)
            VendorGuardRunning=[bool]@(Get-Process -Name RailVendorGuard -ErrorAction SilentlyContinue | Where-Object { $_.SessionId -eq $callerSession })
            UserStartupPending=((Test-Path -LiteralPath $accountJournal) -or (Test-Path -LiteralPath (Join-Path $stateDir 'user-startup.pending')))
            SteamStartupPending=(Test-Path -LiteralPath (Join-Path $stateDir 'steam-startup.pending'))
            SessionMarkersPending=(Test-Path -LiteralPath (Join-Path $stateDir 'session-markers.pending'))
            ConsoleStartup=(Get-RailConsoleStartup)
        }
        $report
        return
    }
    if ($Mode -in 'Connect','Reconnect','Play' -and (Test-Path -LiteralPath $accountJournal)) {
        throw 'Current-user startup recovery pending. Check Privacy and Status first.'
    }
    $decision = Get-RailProfileDecision $Mode $profileProtected $existingBinding
    if ($StartupTrial) {
        if (-not $profileProtected -or (Test-Path -LiteralPath (Join-Path $stateDir 'steam-startup.pending')) -or
            (Test-Path -LiteralPath (Join-Path $stateDir 'user-startup.pending'))) { throw 'Startup trial precondition failed.' }
        if ($Mode -eq 'Play') {
            $trialBinding=Get-RailBinding
            if (-not $trialBinding -or $trialBinding.OriginalGame -or -not (Test-Path -LiteralPath (Join-Path $stateDir ("trial-"+$trialBinding.HostPid+"-"+$trialBinding.Epoch+".ready")) -PathType Leaf)) {
                throw 'No unused startup trial in the current binding.'
            }
            $launcherId = Get-RailPreparedLauncher $trialBinding
            $preparedPlay = $launcherId -gt 0
            if ($preparedPlay -ne [bool]$PrepareGame) {
                throw 'Play must match the original PrepareGame choice. No new consent will be requested.'
            }
            if ($preparedPlay -and -not (Test-RailPreparedLauncher $trialBinding $launcherId)) {
                throw 'The single-use game launcher has expired. No new consent will be requested.'
            }
        }
        $decision = 'trial'
    }
    if ($decision -eq 'status') { Get-RailState; return }
    if ($decision -eq 'blocked') {
        throw 'protected-windows-profile: no new child login, reconnect or Play. Use Status or Privacy. No settings were changed.'
    }
}

$restoring = $Mode -in @('RestoreSteamStartup','RestoreUserStartup','RestoreSessionMarkers','ConfirmVendorStartup')
if ($reattach -or $restoring -or $guardCommand -or $Mode -in @('Check','Connect')) {
    if ($guardCommand -and ((Test-Path -LiteralPath $vendorJournal) -and $controller.Count -gt 0)) {
        throw 'Wait until startup completes before contacting the guard.'
    }
    if ($controller.Count -gt 0 -and -not $guardCommand) {
        if ($reattach) { throw 'An isolated host is already running.' }
        if ($restoring) { throw 'Let the active host restore its own startup settings.' }
        if (-not (Get-RailBinding)) { throw 'Existing host is not ready.' }
        Get-RailState
        return
    }
    if ($Mode -eq 'Connect' -and $game.Count) { throw 'Existing game detected. No session opened.' }
    if ($reattach) {
        if ($game.Count -ne 1 -or $game[0].Id -ne $ExistingGame -or $game[0].SessionId -ne $ExistingChild) {
            throw 'The selected original game is not the only running client in the designated child session.'
        }
        $original = Get-CimInstance Win32_Process -Filter "ProcessId=$ExistingGame"
        if (-not $original.CreationDate -or $original.SessionId -ne $ExistingChild) { throw 'Could not verify the original game start time.' }
        $birth = $original.CreationDate.ToUniversalTime().ToFileTimeUtc()
    }
    $bin = if ($serviceBin) { $serviceBin } else { & (Join-Path $PSScriptRoot 'build.ps1') -GuardCommand:$guardCommand }
    $argument = if ($Mode -eq 'Check') { 'probe' } elseif ($Mode -eq 'RestoreSteamStartup') { 'restore-steam' } elseif ($Mode -eq 'RestoreUserStartup') { 'restore-apps' } elseif ($Mode -eq 'RestoreSessionMarkers') { 'restore-markers' } else { 'connect' }
    if ($Mode -eq 'ConfirmVendorStartup') { $argument = 'confirm-vendors' }
    if ($Mode -eq 'StopVendorGuard') { $argument = 'vendor-stop' }
    if ($Mode -eq 'CheckVendorGuard') { $argument = 'vendor-check' }
    if ($reattach) {
        $op = if ($Mode -eq 'CheckReconnect') { 'reconnect-check' } else { 'reconnect' }
        $argument = "$op $ExistingChild $ExistingGame $birth"
    }
    if ($Mode -eq 'Connect') {
        $features = Join-Path $PSScriptRoot '..\..\.local\native\features.json'
        $allConfigured = $false
        $vendorPause = $false
        $vendorBatch = $false
        if (Test-Path -LiteralPath $features -PathType Leaf) {
            $prefs = [IO.File]::ReadAllText($features) | ConvertFrom-Json
            foreach ($flag in @('pauseVendorTasks','reuseVendorGuard')) {
                if ($null -ne $prefs.PSObject.Properties[$flag] -and $prefs.$flag -isnot [bool]) {
                    throw 'Expected boolean vendor guard choices.'
                }
            }
            $vendorPause = $prefs.pauseVendorTasks -eq $true
            $vendorBatch = $prefs.reuseVendorGuard -eq $true
            if ($null -ne $prefs.PSObject.Properties['pauseAllUserStartup']) {
                if ($prefs.pauseAllUserStartup -isnot [bool]) { throw 'Expected a boolean pauseAllUserStartup.' }
                $allConfigured = $prefs.pauseAllUserStartup
            }
            if ($null -ne $prefs.PSObject.Properties['pauseSteamStartup']) {
                if ($prefs.pauseSteamStartup -isnot [bool]) { throw 'Expected a boolean pauseSteamStartup.' }
                if ($prefs.pauseSteamStartup) { $argument = 'connect-pause-steam' }
            }
        }
        if ($allConfigured -ne [bool]$AllUserStartup) {
            throw 'Current-user protection must match the explicit AllUserStartup selection.'
        }
        if ($AllUserStartup) {
            $inventory = & $PSCommandPath PreviewStartup -AllUserStartup
            if (-not $inventory.ReadOnly -or $inventory.Unknown -ne 0) { throw 'Unrecognized sign-in settings. No login attempted.' }
            $argument = 'connect-all-user'
        } elseif ($StartupTrial -and $argument -ne 'connect-pause-steam') { throw 'StartupTrial requires Steam pause.' }
        if ($PauseStartupApps) { $argument += ' ' + ($PauseStartupApps -join ',') }
        if ($StartupTrial) { $argument += ' startup-trial' }
        if ($vendorBatch -and -not $vendorPause) { throw 'Batch reuse requires vendor protection.' }
        if ($vendorPause) {
            if (-not $StartupTrial -or -not $AllUserStartup) { throw 'Vendor protection requires all-user startup protection.' }
            $targets = & $PSCommandPath PreviewVendorStartup
            if (-not $targets.ReadOnly -or $targets.Unknown -ne 0 -or
                ($targets.WouldPause + $targets.Disabled + $targets.Missing) -ne 2) {
                throw 'Unexpected vendor task. No login attempted.'
            }
            if ($PrepareGame) {
                if ($targets.WouldPause -le 0 -or @(Get-Process -Name RailVendorGuard,RailWorker -ErrorAction SilentlyContinue |
                    Where-Object SessionId -eq $callerSession).Count) {
                    throw 'PrepareGame needs a fresh launcher and at least one enabled protected vendor task.'
                }
                if (-not (Test-Path -LiteralPath $gameFile -PathType Leaf) -or
                    ((Get-Item -LiteralPath $gameFile).Attributes -band [IO.FileAttributes]::ReparsePoint)) {
                    throw 'A saved local game selection is required for PrepareGame.'
                }
                $saved = [IO.File]::ReadAllText($gameFile).Trim()
                if ($saved -notmatch '^[A-Za-z]:\\' -or [IO.Path]::GetFileName($saved) -ne 'StarRail.exe' -or
                    [IO.DriveInfo]::new([IO.Path]::GetPathRoot($saved)).DriveType -ne 'Fixed' -or
                    -not (Test-Path -LiteralPath $saved -PathType Leaf)) {
                    throw 'PrepareGame requires the signed game on a local fixed drive.'
                }
                $signed = Get-AuthenticodeSignature -LiteralPath $saved
                if ($signed.Status -ne 'Valid' -or $signed.SignerCertificate.GetNameInfo('SimpleName',$false) -notin
                    @('miHoYo Co.,Ltd.', 'miHoYo Co., Ltd.', 'COGNOSPHERE PTE. LTD.')) {
                    throw 'Unrecognized publisher or invalid signature. No login attempted.'
                }
                $argument += ' vendor-game'
            } elseif ($vendorBatch) { $argument += ' vendor-batch' } else { $argument += ' vendor-once' }
        } elseif ($PrepareGame) {
            throw 'PrepareGame requires vendor protection. Ordinary Play already has a single prompt.'
        }
    }
    $process = Start-Process -FilePath (Join-Path $bin 'RailHost.exe') -ArgumentList $argument -WindowStyle Hidden -PassThru
    if ($Mode -in @('Connect','Reconnect') -and (Test-Path -LiteralPath (Join-Path $env:LOCALAPPDATA 'StarRailNative\live-preview.v1'))) {
        try { & (Join-Path $PSScriptRoot 'preview.ps1') Start -HostProcess $process.Id }
        catch { Write-Warning 'Live preview unavailable. The isolated desktop keeps its own lifecycle.' }
    }
    if ($guardCommand) {
        if (-not $process.WaitForExit(13000) -or $process.ExitCode -notin 0,5) {
            throw 'The vendor guard was busy or could not be verified.'
        }
        [pscustomobject]@{ Running=($Mode -eq 'CheckVendorGuard' -and $process.ExitCode -eq 0); Contacted=($process.ExitCode -eq 0) }
        return
    }
    if ($restoring) {
        if (-not $process.WaitForExit(12000) -or $process.ExitCode) {
            if ($Mode -eq 'RestoreSessionMarkers') {
                throw 'Session marker recovery deferred. Check Privacy and check.log. Do not delete session keys manually.'
            }
            throw 'Check the selected startup apps in Windows Settings and review check.log.'
        }
        Get-Content -LiteralPath (Join-Path $stateDir 'check.log') -Tail 2
        return
    }
    if ($Mode -in @('Check','CheckReconnect')) {
        if (-not $process.WaitForExit(12000)) { throw 'Probe timed out.' }
        $probeLog = if ($reattach) { 'reconnect-check.log' } else { 'check.log' }
        Get-Content -LiteralPath (Join-Path $stateDir $probeLog) -Tail 6
        if ($process.ExitCode -ne 0) { throw 'The isolated session probe failed.' }
        return
    }
    $readyChecks = if ($StartupTrial -and $Mode -eq 'Connect') { if ($vendorPause) { 3120 } else { 2460 } } else { 500 }
    for ($i=0; $i -lt $readyChecks -and -not $process.HasExited; $i++) {
        $binding = Get-RailBinding
        if ($binding -and $binding.HostPid -eq $process.Id) { break }
        Start-Sleep -Milliseconds 250
    }
    if ($process.HasExited -or -not $binding -or $binding.HostPid -ne $process.Id -or
        ($reattach -and ($binding.Child -ne $ExistingChild -or $binding.OriginalGame -ne $ExistingGame -or $binding.GameBirth -ne [string]$birth))) {
        Get-Content -LiteralPath $hostLog -Tail 6
        throw 'Isolated host did not become ready.'
    }
    Get-RailState
    if ($Hold) { $process.WaitForExit() }
    return
}
$binding = Get-RailBinding
if ($resumeOnly -and -not $binding) { throw 'ResumeWorker requires the original connected host. No session was opened.' }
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
        if ($hostProcess -and -not $hostProcess.WaitForExit(30000)) { throw 'Host still running. Check host.log.' }
        $ack = 'end-verified child=' + $binding.Child + ' epoch=' + $binding.Epoch
        $log = [IO.File]::ReadAllText($hostLog)
        if ($log -notmatch ('(?m)^\S+ ' + [regex]::Escape($ack) + '\r?$') -or
            (Test-Path -LiteralPath (Join-Path $stateDir 'session-markers.pending'))) {
            throw 'Child logoff or startup marker verification incomplete. Check host.log and Privacy.'
        }
    }
    Get-Content -LiteralPath $hostLog -Tail 3
    return
}

if ($Mode -in @('StopWorker','CloseGame','CloseBehindGuide')) {
    $endpoint = Get-RailPipe 'pipe'
    $isReplay = [bool](Get-RailPipe 'replay')
    if ((-not $endpoint -and -not $isReplay) -or ($isReplay -and $Mode -ne 'StopWorker')) { throw 'No matching endpoint.' }
    if ($isReplay) { $endpoint = Get-RailPipe 'replay' }
    & node (Join-Path $PSScriptRoot '..\close.mjs') $Mode $binding.Parent $binding.Child $binding.Epoch $endpoint.pid $endpoint.replay
    if ($LASTEXITCODE -ne 0) { throw 'Unable to request a graceful close.' }
    Wait-RailWorkerExit
    Get-RailState
    return
}

if ($Mode -in @('SelfTest','Play','Replay','ResumeWorker') -and -not $ReplaceWorker -and @(Get-RailWorker).Count) { throw 'A worker is already active.' }
if ($Mode -in @('SelfTest','Replay') -and $game.Count) { throw 'Tests require a session without a game.' }
if ($Mode -in @('Activate','Inspect','CloseCiscoNotice')) {
    $inspectionTarget = Get-RailPipe 'pipe'
    if (-not $inspectionTarget) { throw 'No isolated game available.' }
    if ($Mode -eq 'CloseCiscoNotice') {
        $notice=@(Get-Process -Name csc_ui -ErrorAction SilentlyContinue | Where-Object SessionId -eq $binding.Child)
        $expected=Join-Path ([Environment]::GetFolderPath('ProgramFilesX86')) 'Cisco\Cisco Secure Client\UI\csc_ui.exe'
        if ($notice.Count -ne 1 -or $notice[0].SessionId -eq $callerSession -or $notice[0].Path -ne $expected) {throw 'Unexpected reminder owner.'}
        $signature=Get-AuthenticodeSignature -LiteralPath $expected
        if ($signature.Status -ne 'Valid' -or $signature.SignerCertificate.GetNameInfo('SimpleName',$false) -ne 'Cisco Systems, Inc.') {
            throw 'Unexpected reminder signature.'
        }
    }
}
if ($Mode -eq 'Replay' -and -not (Test-Path -LiteralPath (Join-Path $stateDir 'replay\steps.json'))) {
    throw 'Prepare a private replay first.'
}
if ($resumeOnly) {
    if ($ReplaceWorker) {
        $prior = @(Get-RailWorker)
        $priorPipe = Get-RailPipe 'pipe'
        if ($prior.Count -ne 1 -or -not $priorPipe -or $priorPipe.pid -ne $ExistingGame -or
            (Get-RailPipe 'replay') -or (Test-Path -LiteralPath $manual)) { throw 'Original worker not available for replacement.' }
        $priorId = $prior[0].Id
    }
    if ($binding.Child -ne $ExistingChild -or $game.Count -ne 1 -or $game[0].Id -ne $ExistingGame -or
        $game[0].SessionId -ne $ExistingChild -or (Test-Path -LiteralPath (Join-Path $stateDir 'steam-startup.pending')) -or
        (Test-Path -LiteralPath $accountJournal) -or
        (Test-Path -LiteralPath (Join-Path $stateDir 'user-startup.pending'))) { throw 'ResumeWorker requires the original game and child.' }
    $original = Get-CimInstance Win32_Process -Filter "ProcessId=$ExistingGame"
    if (-not $original.CreationDate -or $original.SessionId -ne $ExistingChild) { throw 'Original game birth not verified.' }
    $birth = $original.CreationDate.ToUniversalTime().ToFileTimeUtc()
    if ($birth -lt [long]$binding.Epoch -or ($binding.GameBirth -and [long]$binding.GameBirth -ne $birth)) {
        throw 'The game start time does not match the original session.'
    }
    # Avoid asking for consent if this project never tested this session or
    # bound the requested game. The dispatcher repeats these checks after UAC.
    $history = [IO.File]::ReadAllText($workerLog)
    foreach ($evidence in @("selftest pass session=$ExistingChild .+", "bound game=$ExistingGame session=$ExistingChild")) {
        $entry = [regex]::Match($history, "^([^\r\n ]+) $evidence\r?$", 'Multiline,RightToLeft')
        if (-not $entry.Success) { throw 'Missing original test or game binding.' }
        $when = [DateTimeOffset]::ParseExact($entry.Groups[1].Value,'o',[Globalization.CultureInfo]::InvariantCulture).UtcDateTime.ToFileTimeUtc()
        if ($when -lt [long]$binding.Epoch -or ($evidence.StartsWith('selftest') -and $when -gt $birth) -or
            ($evidence.StartsWith('bound') -and $when -lt $birth)) { throw 'Stale test or game binding.' }
    }
}
if ($Mode -eq 'Play' -or $resumeOnly) {
    if ($binding.OriginalGame -and ($game.Count -ne 1 -or $game[0].Id -ne $binding.OriginalGame)) {
        throw 'The original game is required on a reconnected child session.'
    }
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
    if ($preparedPlay) {
        if ($game.Count -or $binding.OriginalGame -or $binding.HostPid -ne $trialBinding.HostPid -or
            $binding.Epoch -ne $trialBinding.Epoch -or $binding.Child -ne $trialBinding.Child -or
            (Get-RailPreparedLauncher $binding) -ne $launcherId -or -not (Test-RailPreparedLauncher $binding $launcherId)) {
            throw 'The prepared session changed. No dispatch attempted.'
        }
    } elseif (-not $resumeOnly) { [IO.File]::WriteAllText($gameFile,$full) }
}

$bin = if ($serviceBin) { $serviceBin } else {
    & (Join-Path $PSScriptRoot 'build.ps1') -InspectRunningWorker:($ReplaceWorker -or $Mode -in @('Inspect','Activate','CloseCiscoNotice','SelfTest','Replay') -or $preparedPlay)
}
if ($serviceBin -and (-not $preparedPlay -or $binding.HostPid -le 0 -or
    (Get-Process -Id $binding.HostPid).Path -ne (Join-Path $serviceBin 'RailHost.exe'))) {
    throw 'Expected the installed desktop host. No fallback attempted.'
}
$startArgs = @{ FilePath=(Join-Path $bin 'RailWorker.exe'); ArgumentList=$Mode.ToLowerInvariant(); PassThru=$true; WindowStyle='Hidden' }
# Only Play and explicit recovery of its original client request Windows consent.
if (($Mode -eq 'Play' -and -not $preparedPlay) -or $resumeOnly) { $startArgs.Verb = 'RunAs' }
if ($resumeOnly) { $startArgs.ArgumentList = "resume-worker $ExistingChild $ExistingGame $birth" }
if ($ReplaceWorker) { $startArgs.ArgumentList += " $priorId" }
if ($preparedPlay) { $startArgs.ArgumentList = 'prepared-test' }
elseif ($StartupTrial -and $Mode -eq 'Play') { $startArgs.ArgumentList = 'trial-play' }
$before = if (Test-Path -LiteralPath $workerLog) { [IO.File]::ReadAllText($workerLog).Length } else { 0 }
$dispatcher = Start-Process @startArgs
if ($ReplaceWorker) {
    # Keep the prior worker alive on cancellation or failed validation. No input
    # ticket or credentials pass between versions. Stop only our bound endpoint.
    $ack = "replace-ready dispatcher=$($dispatcher.Id) prior=$priorId"
    $confirmed = $false
    for ($i=0; $i -lt 70 -and -not $dispatcher.HasExited; $i++) {
        if ([IO.File]::ReadAllText($workerLog).Substring($before).Contains($ack + "`r`n")) { $confirmed=$true; break }
        Start-Sleep -Milliseconds 100
    }
    $currentPipe = Get-RailPipe 'pipe'
    $currentWorkers = @(Get-RailWorker)
    if (-not $confirmed -or $dispatcher.HasExited -or -not $currentPipe -or
        $currentPipe.pipe -ne $priorPipe.pipe -or $currentPipe.pid -ne $ExistingGame -or
        $currentWorkers.Count -ne 1 -or $currentWorkers[0].Id -ne $priorId -or (Test-Path -LiteralPath $manual)) {
        throw 'Worker replacement not confirmed. No stop was sent.'
    }
    & node (Join-Path $PSScriptRoot '..\close.mjs') StopWorker $binding.Parent $binding.Child $binding.Epoch $ExistingGame $false
    if ($LASTEXITCODE -ne 0) { throw 'Original worker stop was not confirmed.' }
}
if (-not $dispatcher.WaitForExit(20000) -or $dispatcher.ExitCode -ne 0) { throw 'Dispatch failed. Check worker.log.' }
$ready = $false
for ($i=0; $i -lt 120; $i++) {
    Start-Sleep -Milliseconds 200
    if (-not (Test-Path -LiteralPath $workerLog)) { continue }
    try { $latest = [IO.File]::ReadAllText($workerLog).Substring($before) }
    catch [System.IO.IOException] { continue }
    if ($latest -match 'Z error ') { break }
    if ($preparedPlay) {
        $ready = [bool](Get-RailPipe 'pipe') -and $latest -match 'worker-ready' -and
            $latest -match ("selftest pass session=" + $binding.Child + " ") -and $latest -match 'game-launched-in-child'
    }
    elseif ($Mode -eq 'Play' -or $resumeOnly) { $ready = [bool](Get-RailPipe 'pipe') -and $latest -match 'worker-ready' }
    elseif ($Mode -eq 'Replay') { $ready = [bool](Get-RailPipe 'replay') -and $latest -match 'worker-ready' }
    elseif ($Mode -eq 'SelfTest') { $ready = $latest -match 'selftest pass' }
    elseif ($Mode -eq 'CloseCiscoNotice') { $ready=$latest.Contains("isolated-notice-closed session="+$binding.Child) }
    elseif ($Mode -eq 'Inspect') {
        $ready = $latest -match 'game-active=' -and
            $latest -match ("(?m)inspection-complete game=" + [int]$inspectionTarget.pid + "\r?$")
    }
    else { $ready = $latest -match 'active=True' }
    if ($ready) { break }
}
if (-not $ready) { Get-Content -LiteralPath $workerLog -Tail 5; throw 'Worker not ready. See worker.log.' }
if ($Mode -eq 'SelfTest') { Wait-RailWorkerExit }
if ($Mode -in @('SelfTest','Inspect','Activate','CloseCiscoNotice')) { $latest.Trim() }
Get-RailState
