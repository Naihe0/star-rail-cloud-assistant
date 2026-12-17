using RailLocal;
using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text;

// No real registry writes, login or interaction with installed software.
internal sealed class TestUserStartup : IUserStartup {
    public readonly Dictionary<string,string> commands = new Dictionary<string,string>();
    public readonly Dictionary<string,byte[]> values = new Dictionary<string,byte[]>();
    public int writes;
    public string fail;
    public string[] Names() { return commands.Keys.ToArray(); }
    public string Command(string name) { return commands.ContainsKey(name) ? commands[name] : null; }
    public byte[] Read(string name) { return values.ContainsKey(name) ? values[name] : null; }
    public void Replace(string name,byte[] expected,byte[] replacement) {
        if (name==fail || !UserStartupPause.Equal(Read(name),expected)) throw new InvalidOperationException("changed");
        writes++;
        if (replacement==null) values.Remove(name);
        else values[name]=(byte[])replacement.Clone();
    }
}

static class UserStartupTests {
    const string chrome = "GoogleChromeAutoLaunch_123456789ABCDEF0";
    const string run = @"Software\Microsoft\Windows\CurrentVersion\Run";
    static void Check(bool ok, string name) { if (!ok) throw new Exception(name); }
    static void Blocked(Action act) {
        try { act(); } catch(InvalidOperationException) { return; }
        throw new Exception("expected a rejection");
    }
    public static void Run(string dir) {
        var file=Path.Combine(dir,"user-startup.pending");
        var stub=new TestUserStartup();
        var log=new List<string>();
        Func<UserStartupPause> make=()=>new UserStartupPause(stub,dir,log.Add);
        var g=make();
        stub.commands[chrome]="\"C:\\Example\\chrome.exe\" --silent --profile-directory=sample-profile";
        stub.commands["QQNT"]="\"D:\\Example\\QQ.exe\" /autorun";
        stub.commands["OneDrive"]="\"C:\\Example\\OneDrive.exe\" /background";
        stub.commands["Steam"]="\"C:\\Example\\steam.exe\" -silent";
        stub.commands["SecurityHealth"]="\"C:\\Example\\other.exe\"";
        stub.commands["GoogleChromeAutoLaunch_bad"]="bad";
        stub.values["QQNT"]=TestSteam.Enabled();
        stub.values["OneDrive"]=new byte[12]; stub.values["OneDrive"][0]=3;
        Check(g.Preview("Chrome,QQ,OneDrive,Edge")==2 && stub.writes==0 && !g.Pending,"no-op preview");
        foreach (string list in new[]{"", "Steam", "Chrome,chrome", "SecurityHealth", "Chrome,QQNT", "QQ,","Edge\n"})
            Blocked(()=>g.Begin(list));
        g.Begin("OneDrive,Edge");
        Check(!g.Active && !g.Pending && stub.writes==0,"skip disabled and missing");
        var original=stub.Command("QQNT");
        foreach (string invalid in new[]{"cmd","\"C:\\Fake\\QQ.exe.bak\"","\"C:\\Fake\\other.exe\" QQ.exe","\"C:\\Fake\\QQ.exe\"\ncmd"}) {
            stub.commands["QQNT"]=invalid;
            Blocked(()=>g.Begin("Chrome,QQ"));
        }
        stub.commands["QQNT"]=original;
        stub.values["QQNT"]=new byte[12];
        Blocked(()=>g.Begin("Chrome,QQ"));
        stub.values["QQNT"]=TestSteam.Enabled();
        Check(stub.writes==0 && !g.Pending,"validate all before writing");
        g.Begin("Chrome,QQ,OneDrive");
        Check(g.Active && g.Pending && stub.writes==2 && stub.Read(chrome)[0]==3 && stub.Read("QQNT")[0]==3,
            "only chosen startup approvals changed");
        Check(g.VerifyPaused(2) && !g.VerifyPaused(9),"an incomplete set cannot start a full trial");
        var paused=stub.values["QQNT"];
        stub.values["QQNT"]=TestSteam.Enabled();
        Check(!g.VerifyPaused(2),"detect changed approval");
        stub.values["QQNT"]=paused;
        stub.commands["QQNT"]=original+" /extra";
        Check(!g.VerifyPaused(2),"detect changed command");
        stub.commands["QQNT"]=original;
        Check(g.VerifyPaused(2),"matching in-memory set verified");
        Check(g.WasLaunched(stub.Command(chrome)) && !g.WasLaunched(stub.Command("OneDrive")),"paused launch evidence");
        Check(g.WasLaunched("chrome.exe\" --argument") && g.WasLaunched("QQ.EXE\" /autorun") &&
            g.WasLaunched("chrome.exe") && g.WasLaunched("\"C:\\Program Files\\Browser\\CHROME.EXE\" /hidden"),
            "Shell-Core may strip the path and opening quote");
        Check(!g.WasLaunched("other.exe --run chrome.exe") && !g.WasLaunched("notchrome.exe") &&
            !g.WasLaunched("chrome.exe.bak") && !g.WasLaunched(null),"only match the executed file");
        byte[] journal=File.ReadAllBytes(file);
        Check(journal.Length==186 && !Encoding.Unicode.GetString(journal).Contains("Example") &&
            !log.Any(l=>l.Contains("profile") || l.Contains("Example")),"no path or profile logs");
        Blocked(()=>make().Begin("Chrome"));
        var restart=make();
        restart.RestorePending();
        Check(!restart.Pending && !stub.values.ContainsKey(chrome) && stub.Read("QQNT").SequenceEqual(TestSteam.Enabled()),
            "crash recovery restores absent and present values");
        g=make();
        stub.fail="QQNT";
        Blocked(()=>g.Begin("Chrome,QQ"));
        Check(!g.Pending && !g.Active && stub.Read(chrome)==null,"partial pause rolled back");
        stub.fail=null;
        g.Begin("QQ,Chrome");
        stub.fail="QQNT";
        Blocked(g.RestorePending);
        Check(g.Pending && g.Active && stub.Read(chrome)==null,"restore rest despite one failure");
        stub.fail=null;
        g.RestorePending();
        g.Begin("QQ,Chrome");
        stub.commands["QQNT"]=original+" /new";
        Blocked(g.RestorePending);
        Check(stub.Read(chrome)==null && stub.Read("QQNT")[0]==3 && g.Pending,"changed command remains paused");
        stub.commands["QQNT"]=original;
        g.RestorePending();
        g.Begin("QQ,Chrome");
        stub.values["QQNT"][9]^=1;
        byte[] changed=(byte[])stub.Read("QQNT").Clone();
        g.RestorePending();
        Check(stub.Read("QQNT").SequenceEqual(changed) && !g.Pending,"keep a concurrent user change");
        g.Begin("Chrome");
        File.Delete(file);
        g.RestorePending();
        Check(!g.Active && stub.Read(chrome)==null,"live host retains independent recovery bytes");
        g.Begin("Chrome");
        journal=File.ReadAllBytes(file);
        byte[] damaged=(byte[])journal.Clone();
        damaged[11]^=1;
        File.WriteAllBytes(file,damaged);
        Blocked(()=>make().RestorePending());
        Check(stub.Read(chrome)[0]==3,"corrupt record cannot authorize a restore");
        File.WriteAllBytes(file,journal);
        g.RestorePending();
        Check(stub.Read(chrome)==null && !g.Pending,"repaired");
        var pass=new SteamShellEvidence.StartupPass();
        for(int i=0;i<2;i++) {
            Check(!pass.Read(9705,run) && !pass.Read(9706,run),"do not restore at Run completion");
        }
        Check(!pass.Read(9705,run+"Once") && pass.Read(9706,run+"Once"),"wait for RunOnce completion");
        Check(!pass.UnpairedOnce,"event sequence complete");
        pass=new SteamShellEvidence.StartupPass();
        Check(!pass.Read(9705,run+"Once") && !pass.Read(9706,run+"Once") && pass.UnpairedOnce,
            "RunOnce alone cannot authorize a restore");
        pass=new SteamShellEvidence.StartupPass();
        Check(!pass.Read(9705,run) && !pass.Read(9706,run+"Once"),"incomplete shell log");
        for(int fault=0;fault<=6;fault++) {
            var envelope=new SteamShellEvidence.StartupEnvelope();
            envelope.Read(9648,42,"DesktopStartupApps",1001);
            envelope.Read(9705,65,run+"Once",1002);
            if(fault==1)envelope.Read(9707,65,null,1003);
            if(fault==2)envelope.Read(9708,65,null,1003);
            if(fault==3)envelope.Read(9705,65,run,1003);
            envelope.Read(9706,fault==4?68:65,run+"Once",1004);
            envelope.Read(9649,42,"DesktopStartupApps",1005);
            envelope.Read(9648,42,"Finalize",1006);
            Check(envelope.Completed==0,"no premature authority");
            envelope.Read(9649,fault==5?33:42,"Finalize",1007);
            if(fault==6)envelope.Read(9705,65,run,1008);
            Check(envelope.Completed==(fault==0?1007:0),"skipped-run envelope validation");
        }
    }
}
