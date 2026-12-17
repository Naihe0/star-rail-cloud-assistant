$ErrorActionPreference = 'Stop'
$source = Join-Path $PSScriptRoot '../native/windows'
$test = @'
using System;

namespace RailLocal {
    public static class ReconnectEvidenceTest {
        static void Reject(Action action) {
            try { action(); }
            catch (InvalidOperationException) { return; }
            throw new Exception("Accepted mismatched reconnect evidence");
        }

        public static void Run() {
            var time = new DateTime(2026,12,15,12,0,0,DateTimeKind.Utc);
            long epoch=time.ToFileTimeUtc(), birth=time.AddSeconds(2).ToFileTimeUtc();
            int parent=Isolation.Id, child=parent+1, game=50;
            string oldReady=time.ToString("o")+" ready parent="+parent+" child="+child+" epoch="+epoch+" pid=20\r\n";
            string test=time.AddSeconds(1).ToString("o")+" selftest pass session="+child+" captures=3\r\n";
            string binding=time.AddSeconds(3).ToString("o")+" bound game="+game+" session="+child+"\r\n";
            var original = new ReconnectTarget(oldReady,test+binding,child,game,birth);
            if (original.Epoch!=epoch || original.Birth!=birth) throw new Exception("Lost the original timestamps");
            string newer=time.AddHours(1).ToString("o")+" ready parent="+parent+" child="+child+" epoch="+epoch+" pid=21 game="+game+" born="+birth+"\r\n";
            if (Isolation.LatestReady(oldReady+newer).Groups[4].Value!="21") throw new Exception("Selected a stale host");
            new ReconnectTarget(oldReady+newer,test+binding,child,game,birth);
            Reject(() => new ReconnectTarget(oldReady,binding,child,game,birth));
            Reject(() => new ReconnectTarget(oldReady,test+binding,child+1,game,birth));
            Reject(() => new ReconnectTarget(oldReady,test+binding,child,game+1,birth));
            Reject(() => new ReconnectTarget(oldReady,test+binding,child,game,time.AddMinutes(5).ToFileTimeUtc()));
            Reject(() => new ReconnectTarget(oldReady+newer,test+binding,child,game,birth-1));
        }
    }
}
'@
$code = (Get-Content -Raw -LiteralPath (Join-Path $source 'Isolation.cs')),
    (Get-Content -Raw -LiteralPath (Join-Path $source 'Host.Reconnect.cs')),
    $test
# Compile the production types and fixtures into one assembly without opening a session.
$temp = Join-Path ([IO.Path]::GetTempPath()) ('rail-reconnect-test-' + [guid]::NewGuid().ToString('N') + '.cs')
try {
    $usings = $code -split '\r?\n' | Where-Object { $_ -like 'using *;' } | Sort-Object -Unique
    $body = $code -split '\r?\n' | Where-Object { $_ -notlike 'using *;' }
    # Use the same framework compiler and references as the Windows host.
    [IO.File]::WriteAllLines($temp, [string[]]($usings + $body))
    $assembly = [IO.Path]::ChangeExtension($temp, '.dll')
    $compiler = Join-Path $env:WINDIR 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'
    & $compiler /nologo /target:library /platform:x64 /codepage:65001 "/out:$assembly" $temp
    if ($LASTEXITCODE) { throw 'Reconnect fixture compilation failed.' }
    [void][Reflection.Assembly]::Load([IO.File]::ReadAllBytes($assembly))
    [RailLocal.ReconnectEvidenceTest]::Run()
    Write-Output 'Reconnect evidence tests passed.'
} finally {
    Remove-Item -LiteralPath $temp -ErrorAction SilentlyContinue
    if ($assembly) { Remove-Item -LiteralPath $assembly -ErrorAction SilentlyContinue }
}
