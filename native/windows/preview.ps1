# Device preference only. A non-interactive, ordinary viewer, never a service.
[CmdletBinding()]
param(
    [Parameter(Position=0)]
    [ValidateSet('Status','Enable','Disable','Attach','Start','Build')]
    [string]$Mode='Status',
    [int]$HostProcess=0
)
$ErrorActionPreference='Stop'
$profileDir=Join-Path $env:LOCALAPPDATA 'StarRailNative'
$file=Join-Path $profileDir 'live-preview.v1'
$caller=[Diagnostics.Process]::GetCurrentProcess().SessionId
function Get-RailPreviewProgram {
    $inputFiles=@((Join-Path $PSScriptRoot 'LivePreview.cs'),(Join-Path $PSScriptRoot 'Isolation.cs'))
    $sum=[Security.Cryptography.SHA256]::Create()
    try {
        $hashes=(Get-FileHash -LiteralPath $inputFiles -Algorithm SHA256).Hash -join ''
        $id=([BitConverter]::ToString($sum.ComputeHash([Text.Encoding]::ASCII.GetBytes($hashes)))).Replace('-','').Substring(0,20)
    } finally {$sum.Dispose()}
    $dir=Join-Path $profileDir ("preview\"+$id)
    [void][IO.Directory]::CreateDirectory($dir)
    $pass=Join-Path $dir 'RailPreview.exe'
    $compiler=Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
    if (-not @(Get-Process -Name RailPreview -ErrorAction SilentlyContinue | Where-Object Path -eq $pass).Count) {
        $messages=& $compiler /nologo /utf8output /target:winexe /platform:x64 /optimize+ /codepage:65001 "/out:$pass" @inputFiles
        if ($LASTEXITCODE -ne 0) {throw ($messages -join [Environment]::NewLine)}
    }
    return $pass
}
if ($Mode -eq 'Build') { Get-RailPreviewProgram; return }
if (Test-Path -LiteralPath $file) {
    if ((Get-Item -LiteralPath $file -Force).Attributes -band [IO.FileAttributes]::ReparsePoint -or
        [IO.File]::ReadAllText($file) -ne '720p30') {throw 'Unexpected preview setting.'}
}
if ($Mode -eq 'Enable') {
    [void][IO.Directory]::CreateDirectory($profileDir)
    if (-not (Test-Path -LiteralPath $file)) {
        $stream=[IO.File]::Open($file,'CreateNew','Write','None')
        try { $bytes=[Text.Encoding]::ASCII.GetBytes('720p30');$stream.Write($bytes,0,$bytes.Length) }
        finally { $stream.Dispose() }
    }
}
if ($Mode -eq 'Disable' -and (Test-Path -LiteralPath $file)) {Remove-Item -LiteralPath $file}
$enabled=Test-Path -LiteralPath $file -PathType Leaf
if ($Mode -eq 'Start' -and -not $enabled) {return}
if ($Mode -in 'Start','Attach') {
    if (-not $enabled) {throw 'The live preview is off.'}
    $owners=@(Get-Process -Name RailHost -ErrorAction SilentlyContinue | Where-Object SessionId -eq $caller)
    if ($owners.Count -ne 1) {throw 'One project host required.'}
    $owner=$owners[0]
    if ($Mode -eq 'Attach') {
        $active=& (Join-Path $PSScriptRoot 'control.ps1') Status
        if (!$active.Connected -or $active.Manual -or $active.HostPid -ne $owner.Id -or $active.Parent -ne $caller) {
            throw 'Expected the current verified desktop binding.'
        }
        $HostProcess=$active.HostPid
    }
    $installed=Join-Path ([Environment]::GetFolderPath('ProgramFiles')) 'Star Rail Assistant Desktop\RailHost.exe'
    $local=Join-Path $profileDir 'bin'
    if ($owner.Id -ne $HostProcess -or ($owner.Path -ne $installed -and
        ($owner.Path -notmatch ('^'+[regex]::Escape($local)+'\\[A-Fa-f0-9]{20}\\RailHost\.exe$')))) {
        throw 'Preview target is not the project host.'
    }
    $program=Get-RailPreviewProgram
    if (-not @(Get-Process -Name RailPreview -ErrorAction SilentlyContinue | Where-Object {
        $_.SessionId -eq $caller -and $_.Path -eq $program -and $_.StartTime -ge $owner.StartTime
    }).Count) {
        $viewer=Start-Process -FilePath $program -ArgumentList @('view',$caller,$owner.Id,$owner.StartTime.ToFileTimeUtc()) -WindowStyle Normal -PassThru
    }
    if ($Mode -eq 'Start') {return}
    Start-Sleep -Milliseconds 500
}
$pattern='^'+[regex]::Escape((Join-Path $profileDir 'preview'))+'\\[A-Fa-f0-9]{20}\\RailPreview\.exe$'
$views=@(Get-Process -Name RailPreview -ErrorAction SilentlyContinue | Where-Object {
    $_.SessionId -eq $caller -and $_.Path -match $pattern
})
[pscustomobject]@{Enabled=$enabled;Width=1280;Height=720;TargetFps=30;ReadOnly=$true;Running=($views.Count -gt 0)}
