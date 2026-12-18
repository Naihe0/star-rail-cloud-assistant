# Local application state only. This script does not touch Windows startup
# approvals, the registry, tasks, audio settings or any running applications.
function Get-RailProfileGuardPath {
    $base = [Environment]::GetFolderPath([Environment+SpecialFolder]::LocalApplicationData)
    if ([string]::IsNullOrWhiteSpace($base) -or -not [IO.Path]::IsPathRooted($base)) {
        throw 'Cannot verify the Windows profile. No launch allowed.'
    }
    return [IO.Path]::Combine($base, 'StarRailNative', 'profile-protected.v1')
}

function Test-RailProfileGuard {
    param([Parameter(Mandatory)][string]$Path)
    try {
        [void][IO.File]::GetAttributes($Path)
        return $true
    } catch [IO.FileNotFoundException] { return $false }
      catch [IO.DirectoryNotFoundException] { return $false }
      catch { return $true }
}

function Enable-RailProfileGuard {
    param([Parameter(Mandatory)][string]$Path)
    if (-not (Test-RailProfileGuard -Path $Path)) {
        [void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($Path))
        $stream = [IO.File]::Open($Path, [IO.FileMode]::CreateNew, [IO.FileAccess]::Write, [IO.FileShare]::Read)
        try {
            $bytes = [Text.Encoding]::UTF8.GetBytes("Deny new Windows child logons and Play for this profile.`r`n")
            $stream.Write($bytes, 0, $bytes.Length)
        } finally { $stream.Dispose() }
    }
    if (-not [IO.File]::Exists($Path) -or -not (Test-RailProfileGuard -Path $Path)) {
        throw 'Cannot confirm profile protection. No launch allowed.'
    }
}

function Get-RailProfileDecision {
    param([string]$Operation, [bool]$Protected, [bool]$Bound)
    if (-not $Protected) { return 'normal' }
    # Connect may report an existing binding. Never let it try a fresh login.
    if ($Operation -eq 'Connect' -and $Bound) { return 'status' }
    if ($Operation -in 'Connect','Reconnect','Play') { return 'blocked' }
    return 'normal'
}

# Only the original Explorer's completed desktop phase is evidence for
# this sign-in. Unavailable logs and a later Explorer restart are unknown.
function Get-RailStartupOutcome([object[]]$Records) {
    $phase = 0
    $run = $once = $runEnds = $onceEnds = 0
    foreach ($record in $Records) {
        if ($record.Properties.Count -ne 1) { continue }
        $value = $record.Properties[0].Value
        if ($record.Id -eq 9648 -and $value -eq 'DesktopStartupApps') {
            if ($phase -ne 0) { return 'Unknown' }
            $phase = 1
        } elseif ($phase -eq 1 -and $record.Id -eq 9649 -and $value -eq 'DesktopStartupApps') {
            $phase = 2
        } elseif ($phase -eq 2 -and $record.Id -eq 9649 -and $value -eq 'Finalize') {
            if ($run -gt 0 -and $run -eq $runEnds) { return 'RunObserved' }
            if ($run -eq 0 -and $runEnds -eq 0 -and $once -gt 0 -and $once -eq $onceEnds) { return 'RunOnceOnly' }
            return 'Unknown'
        } elseif ($phase -eq 1 -and $value -eq 'Software\Microsoft\Windows\CurrentVersion\Run') {
            if ($record.Id -eq 9705) { $run++ }
            if ($record.Id -eq 9706) { $runEnds++ }
        } elseif ($phase -eq 1 -and $value -eq 'Software\Microsoft\Windows\CurrentVersion\RunOnce') {
            if ($record.Id -eq 9705) { $once++ }
            if ($record.Id -eq 9706) { $onceEnds++ }
        }
    }
    return 'Unknown'
}

function Get-RailConsoleStartup {
    try {
        $number = [Diagnostics.Process]::GetCurrentProcess().SessionId
        $shells = @(Get-Process -Name explorer -ErrorAction Stop | Where-Object { $_.SessionId -eq $number })
        if ($shells.Count -ne 1) { return 'Unknown' }
        $shell = $shells[0]
        $key = "HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\SessionInfo\$number"
        $time = Get-ItemPropertyValue -LiteralPath $key -Name LastLogonTime -ErrorAction Stop
        if ($time -is [byte[]] -and $time.Length -eq 8) { $time = [BitConverter]::ToInt64($time,0) }
        if ($time -isnot [long] -or [math]::Abs(($shell.StartTime - [datetime]::FromFileTime($time)).TotalSeconds) -gt 30) {
            return 'Unknown'
        }
        $filter = @{ LogName='Microsoft-Windows-Shell-Core/Operational'; Id=9648,9649,9705,9706
            StartTime=$shell.StartTime; EndTime=$shell.StartTime.AddMinutes(15) }
        $records = @(Get-WinEvent -FilterHashtable $filter -Oldest -ErrorAction Stop |
            Where-Object { $_.ProcessId -eq $shell.Id -and $_.TimeCreated -ge $shell.StartTime })
        Get-RailStartupOutcome -Records $records
    } catch { return 'Unknown' }
}

function Get-RailProfileReport {
    param([bool]$Protected, [bool]$Bound, [bool]$GamePresent)
    $userEntries = 0
    $machineEntries = 0
    $chrome = $false
    $steam = $false
    $complete = $true
    # Report counts and known conflicts only. No startup command, path, user
    # identity or browser data is persisted. Empty lists never prove safety.
    foreach ($hive in 'CurrentUser','LocalMachine') {
        foreach ($view in 'Registry64','Registry32') {
            if ($hive -eq 'CurrentUser' -and $view -eq 'Registry32') { continue }
            $root = $null
            try {
                $root = [Microsoft.Win32.RegistryKey]::OpenBaseKey($hive, $view)
                foreach ($sub in 'Run','RunOnce') {
                    $key = $root.OpenSubKey("Software\Microsoft\Windows\CurrentVersion\$sub", $false)
                    if ($null -eq $key) { continue }
                    try {
                        foreach ($entry in $key.GetValueNames()) {
                            if ($hive -eq 'CurrentUser') { $userEntries++ } else { $machineEntries++ }
                            $value = $key.GetValue($entry, '', [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames)
                            if ($value -is [string]) {
                                if ($value -match '\bchrome\.exe\b') { $chrome = $true }
                                if ($value -match '\bsteam\.exe\b') { $steam = $true }
                            }
                        }
                    } finally { $key.Dispose() }
                }
            } catch { $complete = $false }
              finally { if ($null -ne $root) { $root.Dispose() } }
        }
    }
    [pscustomobject]@{
        ProfileProtected=$Protected
        NewLogonBlocked=$Protected
        NewPlayBlocked=$Protected
        ExistingBinding=$Bound
        GamePresent=$GamePresent
        ConnectDecision=(Get-RailProfileDecision 'Connect' $Protected $Bound)
        UserRunEntries=$userEntries
        MachineRunEntries=$machineEntries
        ChromeEntry=$chrome
        SteamEntry=$steam
        RegistryReadComplete=$complete
        OnlyGameGuaranteed=$false
    }
}
