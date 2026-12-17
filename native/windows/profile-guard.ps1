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
