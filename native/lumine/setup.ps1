# Only the native Windows sidecar needs this optional environment.
[CmdletBinding()]
param([switch]$Install, [string]$VisionHome = $env:STAR_RAIL_VISION_HOME)
$ErrorActionPreference = 'Stop'
if (-not $VisionHome) { $VisionHome = Join-Path $env:LOCALAPPDATA 'StarRailVision' }
$VisionHome = [IO.Path]::GetFullPath($VisionHome)
$root = Join-Path $VisionHome 'lumine2'
$code = Join-Path $root 'upstream'
$server = Join-Path $code 'server'
$model = Join-Path $root 'model'
$spec = Get-Content -LiteralPath (Join-Path $PSScriptRoot 'model.json') -Raw | ConvertFrom-Json
$python = Join-Path $VisionHome 'venv\Scripts\python.exe'
$runtime = Join-Path $server '.venv-windows\Scripts\python.exe'
if ($env:OS -ne 'Windows_NT' -or -not [Environment]::Is64BitOperatingSystem) { throw 'Windows x64 required.' }
if (-not (Test-Path -LiteralPath $python -PathType Leaf)) { throw 'Prepare the StarRailVision environment first.' }

function Invoke-LumineGit([string[]]$GitArgs) {
    & git -C $code @GitArgs
    if ($LASTEXITCODE -ne 0) { throw 'Lumine2 checkout verification failed.' }
}
if ($Install -and -not (Test-Path -LiteralPath (Join-Path $code '.git'))) {
    if (Test-Path -LiteralPath $code) { throw 'Choose an unused upstream directory.' }
    New-Item -ItemType Directory -Path $code -Force | Out-Null
    Invoke-LumineGit @('init','--quiet')
    Invoke-LumineGit @('remote','add','origin','https://github.com/LumineResearch/Lumine2.git')
    Invoke-LumineGit @('sparse-checkout','set','server')
    Invoke-LumineGit @('fetch','--filter=blob:none','--depth=1','origin',$spec.serverRevision)
    Invoke-LumineGit @('checkout','--detach',$spec.serverRevision)
}
if ((Invoke-LumineGit @('rev-parse','HEAD')) -cne $spec.serverRevision) { throw 'Unexpected server revision.' }
Invoke-LumineGit @('diff','--quiet','HEAD','--','server')
if (Invoke-LumineGit @('ls-files','--others','--exclude-standard','--','server')) {
    throw 'Untracked files in the pinned server checkout.'
}
$weightArgs = @($model)
if ($Install) { $weightArgs += '--download' }
& $python -X utf8 (Join-Path $PSScriptRoot 'weights.py') @weightArgs
if ($LASTEXITCODE) { throw 'Missing model or digest mismatch.' }

if ($Install) {
    $tools = Join-Path $root 'tooling'
    $bin = Join-Path $tools 'Scripts'
    if (-not (Test-Path -LiteralPath (Join-Path $bin 'python.exe'))) {
        & $python -m venv $tools
        if ($LASTEXITCODE) { throw 'Failed to prepare local uv environment.' }
    }
    & (Join-Path $bin 'python.exe') -m pip install --only-binary :all: --disable-pip-version-check 'uv==0.13.15'
    if ($LASTEXITCODE) { throw 'Failed to install uv.' }
    $oldPath = $env:PATH
    $oldLinkMode = $env:UV_LINK_MODE
    try {
        $env:PATH = "$bin;$oldPath"
        $env:UV_LINK_MODE = 'copy'
        & (Join-Path $server 'install.ps1') -ModelPath $model
        if ($LASTEXITCODE) { throw 'Upstream runtime setup failed.' }
    } finally {
        $env:PATH = $oldPath
        $env:UV_LINK_MODE = $oldLinkMode
    }
}
if (-not (Test-Path -LiteralPath $runtime -PathType Leaf)) { throw 'Missing Windows runtime. Install explicitly with -Install.' }
& $runtime -I -c "import torch,sys;sys.exit(0 if torch.cuda.is_available() and torch.cuda.get_device_capability()>=(8,9) else 1)"
if ($LASTEXITCODE) { throw 'CUDA smoke test failed.' }
Write-Output 'Lumine2 server, model files and GPU verified. No game or model process was started.'
