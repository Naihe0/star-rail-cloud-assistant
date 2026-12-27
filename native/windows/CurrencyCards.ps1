# Read a game JPEG through stdin. No screen access, paths, temporary files or input APIs.
# The caller can request only the title strips for the three standard 4.8 layouts.
$ErrorActionPreference='Stop'
[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)
Add-Type -AssemblyName System.Runtime.WindowsRuntime
[void][Windows.Media.Ocr.OcrEngine,Windows.Foundation,ContentType=WindowsRuntime]
[void][Windows.Media.Ocr.OcrResult,Windows.Foundation,ContentType=WindowsRuntime]
[void][Windows.Globalization.Language,Windows.Globalization,ContentType=WindowsRuntime]
[void][Windows.Storage.Streams.InMemoryRandomAccessStream,Windows.Storage.Streams,ContentType=WindowsRuntime]
[void][Windows.Storage.Streams.DataWriter,Windows.Storage.Streams,ContentType=WindowsRuntime]
[void][Windows.Graphics.Imaging.BitmapDecoder,Windows.Graphics.Imaging,ContentType=WindowsRuntime]
[void][Windows.Graphics.Imaging.BitmapTransform,Windows.Graphics.Imaging,ContentType=WindowsRuntime]
[void][Windows.Graphics.Imaging.BitmapBounds,Windows.Graphics.Imaging,ContentType=WindowsRuntime]
[void][Windows.Graphics.Imaging.SoftwareBitmap,Windows.Graphics.Imaging,ContentType=WindowsRuntime]
$async=[System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and $_.IsGenericMethod -and $_.GetParameters().Length -eq 1 -and
    $_.GetGenericArguments().Length -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation' + [char]96 + '1'
} | Select-Object -First 1
function Read-AsyncResult([object]$Operation,[type]$Type) {
    $task=$async.MakeGenericMethod($Type).Invoke($null,@($Operation))
    $task.GetAwaiter().GetResult()
}
$ocr=[Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage([Windows.Globalization.Language]::new('zh-Hans-CN'))
if ($null -eq $ocr) { throw 'language-unavailable' }

function Read-TitleStrip([int]$Left,[int]$Top,[int]$Width,[int]$Height,[int]$Scale) {
    $tr=[Windows.Graphics.Imaging.BitmapTransform]::new()
    $tr.ScaledWidth=1280*$Scale
    $tr.ScaledHeight=720*$Scale
    $tr.InterpolationMode=[Windows.Graphics.Imaging.BitmapInterpolationMode]::Cubic
    $b=[Windows.Graphics.Imaging.BitmapBounds]::new()
    $b.X=$Left*$Scale
    $b.Y=$Top*$Scale
    $b.Width=$Width*$Scale
    $b.Height=$Height*$Scale
    $tr.Bounds=$b
    $img=Read-AsyncResult ($decoder.GetSoftwareBitmapAsync(
        [Windows.Graphics.Imaging.BitmapPixelFormat]::Bgra8,[Windows.Graphics.Imaging.BitmapAlphaMode]::Ignore,
        $tr,[Windows.Graphics.Imaging.ExifOrientationMode]::IgnoreExifOrientation,
        [Windows.Graphics.Imaging.ColorManagementMode]::DoNotColorManage)) ([Windows.Graphics.Imaging.SoftwareBitmap])
    try {
        $result=Read-AsyncResult ($ocr.RecognizeAsync($img)) ([Windows.Media.Ocr.OcrResult])
        foreach ($line in $result.Lines) {
            if (!$line.Words.Count) { continue }
            $rect=@($line.Words)[0].BoundingRect
            [pscustomobject]@{
                x=[int]($Left+[double]@($rect.X)[0]/$Scale)
                y=[int]($Top+[double]@($rect.Y)[0]/$Scale)
                s=($line.Text -replace '\s','')
            }
        }
    } finally { $img.Dispose() }
}
function Write-Strips($Rows) {
    [Console]::WriteLine((ConvertTo-Json -InputObject @($Rows) -Compress -Depth 3))
}
[Console]::WriteLine('ready')
while ($null -ne ($encoded=[Console]::ReadLine())) {
    if ($encoded.Length -gt 1398104 -or !$encoded.StartsWith('/9j/')) { throw 'invalid-jpeg' }
    $stream=[Windows.Storage.Streams.InMemoryRandomAccessStream]::new()
    try {
        $writer=[Windows.Storage.Streams.DataWriter]::new($stream)
        try {
            $writer.WriteBytes([Convert]::FromBase64String($encoded))
            [void](Read-AsyncResult ($writer.StoreAsync()) ([uint32]))
            [void]$writer.DetachStream()
        } finally { $writer.Dispose() }
        $stream.Seek(0)
        $decoder=Read-AsyncResult ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
        if ($decoder.PixelWidth -ne 1280 -or $decoder.PixelHeight -ne 720) { throw 'invalid-dimensions' }
        Write-Strips @(Read-TitleStrip 390 32 500 80 2)
        while ($null -ne ($query=[Console]::ReadLine()) -and $query -ne 'done') {
            if ($query -eq 'header') {
                Write-Strips @(Read-TitleStrip 475 37 330 68 3)
                continue
            }
            if ($query -notmatch '^(254|284|319|334|372) (6|15) (2|3)$') { throw 'invalid-layout' }
            $y=[int]$Matches[1]
            $pad=[int]$Matches[2]
            Write-Strips @(Read-TitleStrip 155 ($y-$pad) 970 (16+$pad*2) ([int]$Matches[3]))
        }
    } finally {
        $stream.Dispose()
        $encoded=$null
        $decoder=$null
    }
}
