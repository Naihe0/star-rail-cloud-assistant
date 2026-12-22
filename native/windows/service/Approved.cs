using System;
using System.IO;
using System.Diagnostics;
using System.Linq;
namespace RailLocal {
internal static partial class Worker {
    static int BeginApprovedLaunch() {
        Isolation.CheckParent();
        ProfileGuard.RequireTrialProfile();
        var hosts=Process.GetProcessesByName("RailHost").Where(p=>p.SessionId==Isolation.Id).ToArray();
        if(hosts.Length==0) {
            // Installation verifies the entire request path without creating a
            // desktop, changing startup items, or running the game.
            if(File.Exists(Path.Combine(RailInstall.State,"installing"))) {
                File.WriteAllText(Path.Combine(RailInstall.State,"verified"),RailInstall.Current);
                return 0;
            }
            return 2;
        }
        if(hosts.Length!=1 || hosts[0].HasExited ||
           !RailInstall.Same(hosts[0].MainModule.FileName,RailInstall.Host) ||
           (DateTime.UtcNow-hosts[0].StartTime.ToUniversalTime()).TotalSeconds>120)
            throw new InvalidOperationException("approved-host-required");
        int previous=Isolation.Child();
        if(File.Exists(Path.Combine(RailInstall.State,"installing")) ||
            File.Exists(Path.Combine(RailInstall.State,"pipe.json")) ||
            (previous>0 && !Isolation.LoggedOff(previous)))throw new InvalidOperationException("occupied-child");
        GameTrust.Verify(true);
        Isolation.SetProcessDPIAware();
        return PrepareGame(hosts[0].Id,hosts[0].StartTime.ToFileTimeUtc());
    }
}
}
