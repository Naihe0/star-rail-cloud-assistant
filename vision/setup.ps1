param([switch]$Cpu, [string]$TrainingRoot = $env:STAR_RAIL_VISION_HOME, [switch]$Models)
$ErrorActionPreference = 'Stop'
$env:PYTHONUTF8 = '1'
if (-not $TrainingRoot) { $TrainingRoot = Join-Path $env:LOCALAPPDATA 'StarRailVision' }
$envDir = Join-Path $TrainingRoot 'venv'
$runtimePy = Join-Path $envDir 'Scripts/python.exe'
if (-not (Test-Path -LiteralPath $runtimePy)) {
    py -3.12 -m venv $envDir
    if ($LASTEXITCODE) { throw 'Could not create Python 3.12 environment.' }
}
$wheelType = if ($Cpu) { 'cpu' } else { 'cu128' }
& $runtimePy -m pip install "torch==2.9.1+$wheelType" "torchvision==0.24.1+$wheelType" --index-url "https://download.pytorch.org/whl/$wheelType"
if ($LASTEXITCODE) { throw 'PyTorch installation failed.' }
& $runtimePy -m pip install -r (Join-Path $PSScriptRoot 'requirements.txt')
if ($LASTEXITCODE) { throw 'Detector dependencies could not be installed.' }
if ($Models) {
    & $runtimePy (Join-Path $PSScriptRoot 'release_models.py') install --home $TrainingRoot
    if ($LASTEXITCODE) { throw 'Release model installation failed.' }
}
$base = Join-Path $TrainingRoot 'base'
New-Item -ItemType Directory -Path $base -Force | Out-Null
$weights = Join-Path $base 'yolo11n.pt'
$digest = '0ebbc80d4a7680d14987a577cd21342b65ecfd94632bd9a8da63ae6417644ee1'
if (-not (Test-Path -LiteralPath $weights)) {
    $download = Join-Path $base ([guid]::NewGuid().ToString() + '.part')
    try {
        Invoke-WebRequest -Uri 'https://github.com/ultralytics/assets/releases/download/v8.3.0/yolo11n.pt' -OutFile $download
        if ((Get-FileHash -LiteralPath $download -Algorithm SHA256).Hash -ne $digest) { throw 'Initial weight checksum mismatch.' }
        Move-Item -LiteralPath $download -Destination $weights
    } finally {
        if (Test-Path -LiteralPath $download) { Remove-Item -LiteralPath $download }
    }
}
if ((Get-FileHash -LiteralPath $weights -Algorithm SHA256).Hash -ne $digest) { throw 'Local weight checksum mismatch.' }
Write-Output $runtimePy
