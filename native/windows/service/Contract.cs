// This contract is compiled into the installer, the broker and both protected
// participants. No client-selected commands, credentials or executable paths.
using System;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Security.Principal;
using System.Security.Cryptography;
using System.Text;
using System.Runtime.InteropServices;
namespace RailLocal {
internal static class ServiceLaunch {
    internal static bool Allowed(string[] args,bool admin) {
        return (!admin && args.Length==1 && args[0]=="prepared-test") ||
            (args.Length==7 && args[0]=="child" && args[1]==(admin?"prepared-play":"prepared-test"));
    }
}
internal static class RailInstall {
    internal const string ServiceName="StarRailDesktop";
    internal const string TaskName="StarRailDesktop-ApprovedLaunch";
    internal const string Version="0.9.5";
    internal const string Product="Star Rail Assistant Desktop";
    internal const string Action="approved-launch";
    internal static readonly string Programs=Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles);
    internal static readonly string Home=Path.Combine(Programs,Product);
    internal static readonly string State=Path.Combine(Home,"private");
    internal static readonly string Host=Path.Combine(Home,"RailHost.exe");
    internal static readonly string Worker=Path.Combine(Home,"RailWorker.exe");
    internal static readonly string Broker=Path.Combine(Home,"RailDesktopService.exe");
    internal static readonly string Receipt=Path.Combine(Home,"installation.txt");
    internal static readonly string GameFolder=Path.Combine(Programs,@"miHoYo Launcher\games\Star Rail Game");
    internal static readonly string Game=Path.Combine(GameFolder,"StarRail.exe");
    internal static readonly string Current=WindowsIdentity.GetCurrent().User.Value;
    internal static readonly string LocalService=new SecurityIdentifier(WellKnownSidType.LocalServiceSid,null).Value;
    [DllImport("kernel32.dll", EntryPoint="WTSGetActiveConsoleSessionId")]
    internal static extern int ConsoleSession();
    internal static bool Same(string a,string b) { return String.Equals(a,b,StringComparison.OrdinalIgnoreCase); }
    internal static void Check(bool ok,string message) { if(!ok)throw new InvalidOperationException(message); }
    internal static bool IsAdmin() {
        return new WindowsPrincipal(WindowsIdentity.GetCurrent()).IsInRole(WindowsBuiltInRole.Administrator);
    }
    internal static string Hash(Stream stream) {
        using(var hash=SHA256.Create())return BitConverter.ToString(hash.ComputeHash(stream)).Replace("-","");
    }
    internal static string Hash(string path) {
        using(var input=File.OpenRead(path))return Hash(input);
    }
    internal static string ReadOwner() {
        var lines=File.ReadAllLines(Receipt);
        Check(lines.Length==5 && lines[0]==Version && new SecurityIdentifier(lines[1]).IsAccountSid() &&
            lines[2]==Hash(Host) && lines[3]==Hash(Worker) && lines[4]==Hash(Broker),"invalid-desktop-installation");
        return lines[1];
    }
    internal static void RequireParticipant(string expected,bool admin) {
        Check(Same(Process.GetCurrentProcess().MainModule.FileName,expected) && IsAdmin()==admin &&
            Current==ReadOwner(),"wrong-desktop-participant");
    }
    internal static void RequireIdle() {
        foreach(string name in new[]{"StarRail","RailHost","RailWorker","RailVendorGuard"})
            Check(Process.GetProcessesByName(name).Length==0,"desktop-already-active");
    }
}
}
