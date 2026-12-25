# Windows x64. Package generation never registers a service or changes a game.
# Only explicit Install, ReviewUpdate or Remove ask the user for Windows elevation.
[CmdletBinding()]
param(
    [Parameter(Position=0)]
    [ValidateSet('Check','Package','Preflight','Verify','ReviewUpdate','Install','Remove')]
    [string]$Mode='Check',
    [switch]$ProtectOriginal
)
$ErrorActionPreference='Stop'
if (-not [Environment]::Is64BitProcess -or $env:OS -ne 'Windows_NT') { throw 'Windows x64 required.' }
if ($ProtectOriginal -and $Mode -ne 'Install') { throw 'Choose folder protection only during installation.' }
$installation=Join-Path ([Environment]::GetFolderPath('ProgramFiles')) 'Star Rail Assistant Desktop'
$expected=Join-Path ([Environment]::GetFolderPath('ProgramFiles')) 'miHoYo Launcher\games\Star Rail Game\StarRail.exe'
$selection=Join-Path $env:LOCALAPPDATA 'StarRailNative\active\game-path.txt'
$owner=[Security.Principal.WindowsIdentity]::GetCurrent().User.Value
function Read-RailInstallation {
    $present=Test-Path -LiteralPath $installation
    $service=Get-Service -Name StarRailDesktop -ErrorAction SilentlyContinue
    if (-not $present -and -not $service) { return 'absent' }
    try {
        if (-not $service -or -not $present) { return 'incomplete' }
        if ($service.StartType -ne 'Manual') { return 'changed' }
        if ((Get-Item -LiteralPath $installation -Force).Attributes -band [IO.FileAttributes]::ReparsePoint) { return 'changed' }
        $record=[IO.File]::ReadAllLines((Join-Path $installation 'installation.txt'))
        if ($record.Length -ne 5 -or $record[0] -ne '0.9.5') {return 'incompatible'}
        if ($record[1] -ne $owner) {return 'other-user'}
        $files='RailHost.exe','RailWorker.exe','RailDesktopService.exe'
        for ($i=0; $i -lt $files.Count; $i++) {
            $item=Get-Item -LiteralPath (Join-Path $installation $files[$i]) -Force
            if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint -or
                (Get-FileHash -LiteralPath $item.FullName -Algorithm SHA256).Hash -ne $record[$i+2]) {return 'changed'}
        }
        $svc=Get-ItemProperty -LiteralPath 'HKLM:\SYSTEM\CurrentControlSet\Services\StarRailDesktop'
        if ($svc.ObjectName -ne 'NT AUTHORITY\LocalService' -or $svc.ServiceSidType -ne 1 -or
            $svc.ImagePath -ne ('"'+(Join-Path $installation $files[2])+'"')) {return 'changed'}
        $scheduler=New-Object -ComObject 'Schedule.Service'
        $scheduler.Connect()
        $task=$scheduler.GetFolder('\').GetTask('StarRailDesktop-ApprovedLaunch')
        $definition=$task.Definition
        if (-not $task.Enabled -or $definition.Triggers.Count -ne 0 -or $definition.Actions.Count -ne 1 -or
            $definition.Actions.Item(1).Path -ne (Join-Path $installation 'RailWorker.exe') -or
            $definition.Actions.Item(1).Arguments -ne 'approved-launch' -or $definition.Actions.Item(1).WorkingDirectory -ne $installation -or
            $definition.Principal.RunLevel -ne 1 -or $definition.Principal.LogonType -ne 3) {return 'changed'}
        if ([IO.File]::ReadAllText((Join-Path $installation 'private\verified')) -ne $owner -or
            (Test-Path -LiteralPath (Join-Path $installation 'private\installing'))) {return 'incomplete'}
        if (-not (Test-Path -LiteralPath $selection -PathType Leaf) -or
            [IO.File]::ReadAllText($selection).Trim() -ne $expected) {return 'selection-changed'}
        # Report a changed client before a login can pause startup apps. Full
        # validation of every component is still required by the worker.
        $catalog=Join-Path $installation 'game-catalog.txt'
        if ((Get-Item -LiteralPath $catalog -Force).Attributes -band [IO.FileAttributes]::ReparsePoint) {return 'changed'}
        $main=@([IO.File]::ReadAllLines($catalog) | Where-Object {$_ -match '^[a-f0-9]{64} StarRail\.exe$'})
        if ($main.Count -ne 1) {return 'changed'}
        if ((Get-FileHash -Algorithm SHA256 -LiteralPath $expected).Hash -ne $main[0].Substring(0,64)) {
            return 'update-required'
        }
        return 'ready'
    } catch {return 'unavailable'}
}
function Clear-RailServicePackage([string]$Folder) {
    $cache=[IO.Path]::GetFullPath((Join-Path $env:LOCALAPPDATA 'StarRailNative\setup'))
    $item=Get-Item -LiteralPath $Folder -Force
    if ($item.Parent.FullName -ne $cache -or $item.Name -notmatch '^[0-9a-f]{32}$' -or
        (($item.Attributes -bor $item.Parent.Attributes) -band [IO.FileAttributes]::ReparsePoint)) { return }
    $files=@(Get-ChildItem -LiteralPath $item.FullName -Force)
    foreach ($file in $files) {
        if ($file.PSIsContainer -or $file.DirectoryName -ne $item.FullName -or
            $file.Name -notin 'owner.txt','RailDesktopSetup.exe','RailHost.exe','RailWorker.exe','RailDesktopService.exe' -or
            ($file.Attributes -band [IO.FileAttributes]::ReparsePoint)) { return }
    }
    foreach ($file in $files) { Remove-Item -LiteralPath $file.FullName -ErrorAction Stop }
    [IO.Directory]::Delete($item.FullName,$false)
}
function New-RailServicePackage {
    $compiler=Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
    $source=Join-Path $PSScriptRoot 'service'
    $dir=Join-Path $env:LOCALAPPDATA ('StarRailNative\setup\'+[guid]::NewGuid().ToString('N'))
    [void][IO.Directory]::CreateDirectory($dir)
    [IO.File]::WriteAllText((Join-Path $dir 'owner.txt'),$owner)
    $common=@('/nologo','/codepage:65001','/define:RAIL_SERVICE','/target:winexe','/platform:x64','/optimize+',
        '/reference:System.ServiceProcess.dll','/reference:System.Security.dll',(Join-Path $source 'Contract.cs'))
    foreach ($target in 'RailHost','RailWorker','RailDesktopService','RailDesktopSetup') {
        $extra=@()
        switch ($target) {
            'RailHost' {
                $local='Host*.cs','Isolation.cs','VendorTasks.cs','VendorLink.cs'
                $s='Bridge.cs'
            }
            'RailWorker' {
                $local='Worker*.cs','Host.Reconnect.cs','Isolation.cs','VendorGuard.cs','VendorTasks.cs','VendorLink.cs'
                $extra+='/main:RailLocal.Worker'
                $s='Approved.cs','GameTrust.cs'
            }
            'RailDesktopService' {
                $local=@()
                $s='Broker.cs'
            }
            'RailDesktopSetup' {
                $local='Isolation.cs'
                $s='Setup.cs','Folders.cs','GameTrust.cs','Registration.cs'
                foreach ($name in 'RailHost.exe','RailWorker.exe','RailDesktopService.exe','owner.txt') {
                    $extra+='/resource:'+(Join-Path $dir $name)+','+$name
                }
            }
        }
        foreach ($pattern in $local) {
            $extra+=@(Get-ChildItem -LiteralPath $PSScriptRoot -File -Filter $pattern | ForEach-Object FullName)
        }
        foreach ($file in $s) {$extra+=Join-Path $source $file}
        $image=Join-Path $dir "$target.exe"
        $result=& $compiler /utf8output "/out:$image" @common @extra
        if ($LASTEXITCODE -ne 0) {Clear-RailServicePackage $dir; throw ($result -join [Environment]::NewLine)}
    }
    return $image
}
if ($Mode -eq 'Check') {Read-RailInstallation;return}
if ($Mode -eq 'Package') {New-RailServicePackage;return}
if ($Mode -eq 'Preflight' -and @(Get-Process -Name StarRail -ErrorAction SilentlyContinue).Count) {
    throw 'The game is running. Full preflight needs an idle installation. Use Check for service status.'
}
$current=Read-RailInstallation
if ($Mode -eq 'Install' -and $current -ne 'absent') {throw "Existing service status: $current"}
if ($Mode -in 'Verify','ReviewUpdate' -and $current -notin 'ready','update-required') {throw "Service status: $current"}
if ($Mode -eq 'Remove' -and $current -in 'absent','other-user','incompatible') {throw "Service status: $current"}
if ($Mode -ne 'Remove' -and ([IO.File]::ReadAllText($selection).Trim() -ne $expected -or
    -not (Test-Path -LiteralPath $expected -PathType Leaf))) {throw 'Only the supported local Star Rail installation is eligible.'}
function Invoke-RailServiceMaintenance([string]$setup) {
    $info=@{FilePath=$setup;WorkingDirectory=[Environment]::SystemDirectory;WindowStyle='Hidden';PassThru=$true;Wait=$true}
    if ($Mode -in 'Verify','Preflight') {
        $result=Start-Process @info -ArgumentList $Mode.ToLowerInvariant()
        if ($Mode -eq 'Preflight' -and $result.ExitCode -in 0,5) {
            [pscustomobject]@{ReadOnly=$true;Supported=$true;FolderProtectionRequired=($result.ExitCode -eq 5)}
            return
        }
        if ($result.ExitCode -ne 0) {throw "Desktop service $Mode failed. Code $($result.ExitCode)."}
        [pscustomobject]@{ReadOnly=$true;Status=$current;Verified=$true}
        return
    }
    $control=Join-Path $PSScriptRoot 'control.ps1'
    $privacy=& $control Privacy
    if ($privacy.ExistingBinding -or $privacy.GamePresent -or $privacy.UserStartupPending -or $privacy.SteamStartupPending -or
        $privacy.VendorStartupPending -or $privacy.SessionMarkersPending -or $privacy.VendorGuardRunning -or
        @(Get-Process -Name StarRail,RailHost,RailWorker,RailVendorGuard -ErrorAction SilentlyContinue).Count) {
        throw 'Finish the active session or resolve pending recovery before maintenance.'
    }
    if ($Mode -eq 'Install') {
        $tasks=& $control PreviewVendorStartup
        $inventory=& $control PreviewStartup -AllUserStartup
        if (-not $privacy.ProfileProtected -or $tasks.Unknown -or $tasks.WouldPause -lt 1 -or $inventory.Unknown) {
            throw 'A verified protected login and known vendor tasks are required.'
        }
    }
    $argument=if ($ProtectOriginal) {'install-protect-original'} else {$Mode.ToLowerInvariant()}
    $result=Start-Process @info -ArgumentList $argument -Verb RunAs
    if ($result.ExitCode -ne 0) {throw "Desktop service $Mode failed. Stage and error code $($result.ExitCode)."}
    $now=Read-RailInstallation
    if (($Mode -in 'Install','ReviewUpdate' -and $now -ne 'ready') -or ($Mode -eq 'Remove' -and $now -ne 'absent')) {
        throw "Unexpected status after maintenance: $now"
    }
    [pscustomobject]@{Status=$now;Maintenance=$Mode;Version='0.9.5'}
}
$package=New-RailServicePackage
try { Invoke-RailServiceMaintenance $package }
finally {
    try { Clear-RailServicePackage (Split-Path -LiteralPath $package) }
    catch { Write-Warning 'The install cache was kept. Review its contents before cleanup.' }
}
