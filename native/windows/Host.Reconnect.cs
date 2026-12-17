using System;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Text.RegularExpressions;

namespace RailLocal {
sealed class ReconnectTarget {
    internal readonly int Parent, Child, Game;
    internal readonly long Epoch, Birth;

    internal ReconnectTarget(string hostLog,string workerLog,int child,int game,long birth) {
        var ready=Isolation.LatestReady(hostLog);
        if (!ready.Success || int.Parse(ready.Groups[1].Value)!=Isolation.Id || int.Parse(ready.Groups[2].Value)!=child)
            throw new InvalidOperationException("no-matching-project-child");
        Parent=Isolation.Id; Child=child; Game=game; Birth=birth;
        Epoch=long.Parse(ready.Groups[3].Value);
        if (birth<Epoch || (ready.Groups[5].Success && (int.Parse(ready.Groups[5].Value)!=game || long.Parse(ready.Groups[6].Value)!=birth)))
            throw new InvalidOperationException("original-game-mismatch");
        var tested=Regex.Match(workerLog,@"^([^\r\n ]+) selftest pass session="+child+@" ",RegexOptions.Multiline | RegexOptions.RightToLeft);
        var bound=Regex.Match(workerLog,@"^([^\r\n ]+) bound game="+game+" session="+child+@"\r?$",RegexOptions.Multiline | RegexOptions.RightToLeft);
        if (At(tested)<Epoch || At(tested)>birth || At(bound)<birth)
            throw new InvalidOperationException("missing-selftest-or-original-binding");
    }

    static long At(Match entry) {
        DateTimeOffset time;
        return entry.Success && DateTimeOffset.TryParseExact(entry.Groups[1].Value,"o",CultureInfo.InvariantCulture,
            DateTimeStyles.None,out time) ? time.UtcDateTime.ToFileTimeUtc() : 0;
    }

    internal void VerifySession(bool disconnected) {
        Isolation.CheckParent();
        if (Child<1 || Child==Parent || Isolation.Child()!=Child || !Isolation.IsOurs(Child) || Isolation.Epoch(Child)!=Epoch ||
            (disconnected && !Isolation.Disconnected(Child)))
            throw new InvalidOperationException("original-child-mismatch");
    }

    internal void VerifyGame() {
        var games=Process.GetProcessesByName("StarRail");
        try {
            if (games.Length!=1 || games[0].Id!=Game || games[0].SessionId!=Child || Isolation.GameBirth(Game,Child)!=Birth)
                throw new InvalidOperationException("original-game-mismatch");
        } finally { foreach(var game in games) game.Dispose(); }
    }
}
}
