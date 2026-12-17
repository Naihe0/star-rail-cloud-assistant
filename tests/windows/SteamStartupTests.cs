using RailLocal;
using System;
using System.IO;
using System.Linq;

// No registry, client, game, or RDP access. Only use an in-memory settings stub.
internal sealed class TestSteam : ISteamStartup {
    public string launch = "\"C:\\Example\\Steam\\steam.exe\" -silent";
    public byte[] approval = Enabled();
    public int writes;
    public bool failWrite;
    public static byte[] Enabled() { return new byte[] {2,0,0,0,0,0,0,0,0,0,0,0}; }
    public string Command() { return launch; }
    public byte[] Approval() { return approval; }
    public void WriteApproval(byte[] bytes) {
        if (failWrite) throw new InvalidOperationException("write");
        writes++;
        approval = bytes;
    }
}

static class TestStartupApproval {
    static string dir, file;
    static TestSteam stub;
    static SteamStartupPause Guard() { return new SteamStartupPause(stub,dir,line => {}); }
    static void Check(bool ok, string scenario) {
        if (!ok) throw new Exception(scenario);
    }
    static void Blocked(Action action) {
        try { action(); } catch (InvalidOperationException) { return; }
        throw new Exception("expected failure");
    }
    static void Main() {
        dir = AppDomain.CurrentDomain.BaseDirectory;
        file = Path.Combine(dir,"steam-startup.pending");
        Check(!File.Exists(file), "fresh test directory");
        stub = new TestSteam();
        var g = Guard();
        var command = stub.launch;
        Blocked(()=>g.Begin(false,true));
        g.Begin(false,false);
        stub.launch = null;
        g.Begin(true,true);
        stub.launch = "\"C:\\Example\\Other.exe\" -silent";
        Blocked(()=>g.Begin(true,true));
        stub.launch=command;
        stub.approval=new byte[11];
        Blocked(()=>g.Begin(true,true));
        stub.approval = new byte[12];
        stub.approval[0] = 3;
        g.Begin(true,true);
        Check(!g.Active && stub.writes==0 && !File.Exists(file),"opt-out, absent, unknown and already-off");

        stub = new TestSteam();
        g = Guard();
        g.Begin(true,true);
        Blocked(()=>g.Begin(true,true));
        Check(g.Active && stub.writes==1 && stub.approval[0]==3 && stub.launch==command,"only approval changed");
        Check(g.VerifyPaused(),"trial verifies both the approval and the command");
        stub.launch=command+" -other";
        Check(!g.VerifyPaused(),"changed Steam command fails verification");
        stub.launch=command;
        var during=stub.approval;
        stub.approval=TestSteam.Enabled();
        Check(!g.VerifyPaused(),"approval changed before login");
        stub.approval=during;
        Check(File.ReadAllBytes(file).Length==44,"recovery record without command");
        g.RestorePending();
        g.RestorePending();
        Check(stub.writes==2 && stub.approval.SequenceEqual(TestSteam.Enabled()) &&
              !File.Exists(file) && !g.Active,"restore exactly once");
        Check(!g.VerifyPaused(), "restored Steam approval is not a pending trial");
        g.Begin(true,true);
        Guard().RestorePending();  // simulate a restarted controller after a crash
        Check(stub.writes==4 && stub.approval.SequenceEqual(TestSteam.Enabled()),"recover on restart");
        g=Guard();
        g.Begin(true,true);
        stub.failWrite=true;
        Blocked(g.RestorePending);
        Check(File.Exists(file) && g.Active,"leave retryable record");
        stub.failWrite=false;
        g.RestorePending();
        Check(!File.Exists(file) && !g.Active && stub.approval.SequenceEqual(TestSteam.Enabled()),"retry");

        g.Begin(true,true);
        stub.approval[10]^=1;
        byte[] changed=(byte[])stub.approval.Clone();
        int writesBefore=stub.writes;
        g.RestorePending();
        Check(stub.writes==writesBefore && stub.approval.SequenceEqual(changed),"preserve user's new choice");

        stub.approval=TestSteam.Enabled();
        g.Begin(true,true);
        stub.launch = "different";
        Blocked(g.RestorePending);
        Check(stub.approval[0]==3 && File.Exists(file),"do not enable a different command");
        stub.launch=command;
        g.RestorePending();

        stub.failWrite=true;
        try { Blocked(()=>g.Begin(true,true)); } finally { g.RestorePending(); }
        Check(stub.approval[0]==2 && !g.Active && !File.Exists(file),"pause failure and cleanup");
        stub.failWrite=false;
        g.Begin(true,false);
        File.Delete(file);
        g.RestorePending();
        Check(stub.approval.SequenceEqual(TestSteam.Enabled()),"in-memory fallback on cleanup");
        File.WriteAllBytes(file,new byte[]{ 3, 0 });
        Blocked(g.RestorePending);
        Check(stub.approval[0]==2,"corrupt journal");
        File.Delete(file);
        UserStartupTests.Run(dir);
        Console.WriteLine("verified");
    }
}
