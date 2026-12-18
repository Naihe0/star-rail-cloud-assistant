using System;
using System.ComponentModel;
using System.IO;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using Microsoft.Win32;
using Microsoft.Win32.SafeHandles;

namespace RailLocal {
// This test process uses only a private, file-backed hive. It does not
// create a desktop, issue a logoff or modify the current user's registry.
static class SessionMarkerTests {
    [DllImport("advapi32.dll", CharSet=CharSet.Unicode, ExactSpelling=true)]
    static extern int RegLoadAppKeyW(string file,out SafeRegistryHandle handle,int access,int options,int reserved);
    const string Run="RunStuffHasBeenRun", Startup="StartupHasBeenRun";
    const int Parent=7;
    static string dir, receipt;
    static long epoch;
    static RegistryKey hive;
    static ExplorerMarkers store;
    static bool offline;
    static int assertions;
    static void Check(bool ok,string name) {
        if (!ok) throw new Exception(name);
        assertions++;
    }
    static void Deny(Action action,string message) {
        try { action(); }
        catch (InvalidOperationException e) { Check(e.Message==message,e.Message); return; }
        throw new Exception("unexpected success: "+message);
    }
    static SessionMarkers Guard(Func<int,bool> gone=null) {
        return new SessionMarkers(dir,store,gone ?? (id=>offline && id!=Parent),line=>{});
    }
    static RegistryKey Key(int id) {
        return hive.CreateSubKey(ExplorerMarkers.Root+@"\"+id);
    }
    static void Write(int id,bool run=true,bool startup=true) {
        using (var k=Key(id)) {
            k.SetValue("LastLogonTime",BitConverter.GetBytes(epoch+1));
            if (run) k.CreateSubKey(Run).Dispose();
            if (startup) k.CreateSubKey(Startup).Dispose();
            k.CreateSubKey("UserInitHasBeenRun").Dispose();
            k.SetValue("Unrelated",123);
        }
    }
    static long Now() { return DateTime.UtcNow.AddSeconds(1).ToFileTimeUtc(); }
    static SessionMarkers Start(int child,Func<int,bool> gone=null,bool startup=true) {
        var g=Guard(gone);
        g.BeforeConnect();
        Write(child,true,startup);
        g.Bind(Parent,child,epoch);
        g.Capture(Now());
        Check(g.Pending,"missing receipt");
        return g;
    }
    static bool Intact(int id) {
        var item=store.Read(id);
        return item.Run>0 && item.Startup>0;
    }
    static void ResetFixture() {
        if (File.Exists(receipt)) File.Delete(receipt);
    }
    static void Cases() {
        epoch=DateTime.UtcNow.AddSeconds(-2).ToFileTimeUtc();
        Write(Parent); Write(42);
        // Before Explorer, one marker may be absent. Capture the second
        // later, then re-open the on-disk receipt in a reconnected host.
        var g=Start(8,null,false);
        Write(8); g.Capture(Now());
        Check(!g.Complete(Parent) && g.Pending && Intact(8),"disconnected");
        offline=true;
        Check(!g.Complete(8) && Intact(8),"console reused child ID");
        Deny(()=>Guard().Bind(Parent,8,epoch+1),"marker-binding-mismatch");
        Deny(()=>Guard().Bind(Parent,9,epoch),"marker-binding-mismatch");
        var reconnect=Guard();
        reconnect.Bind(Parent,8,epoch);
        reconnect.Capture(Now());
        Check(reconnect.Complete(Parent) && !reconnect.Pending,"reconnect cleanup");
        var cleared=store.Read(8);
        Check(cleared.Logon==epoch+1 && cleared.Run==0 && cleared.Startup==0,"two empty leaves");
        using (var k=Key(8))
        using (var init=k.OpenSubKey("UserInitHasBeenRun"))
            Check(init!=null && (int)k.GetValue("Unrelated")==123,"other session state");
        Check(Guard().Complete(Parent),"idempotent");

        Write(9,true,false);
        var old=store.Read(9);
        g=Start(9);
        Check(g.Complete(Parent) && store.Read(9).Run==old.Run && store.Read(9).Startup==0,"mixed ownership");
        Write(10);
        g=Start(10);
        Check(g.Complete(Parent) && Intact(10),"prior keys");
        g=Start(11);
        using (var k=Key(11)) k.SetValue("LastLogonTime",BitConverter.GetBytes(epoch+100));
        Deny(()=>Guard().Complete(Parent),"session-marker-login-reused");
        Check(Intact(11) && g.Pending,"new login retained");
        ResetFixture();

        g=Start(12);
        using (var k=Key(12)) using (var sub=k.OpenSubKey(Run,true)) sub.SetValue("Foreign",1);
        Deny(()=>g.Complete(Parent),"unexpected-marker-shape");
        using (var k=Key(12)) using (var sub=k.OpenSubKey(Startup))
            Check(sub!=null && g.Pending,"preflight both keys");
        ResetFixture();
        g=Start(13);
        using (var k=Key(13)) k.CreateSubKey(Startup+@"\Foreign").Dispose();
        Deny(()=>g.Complete(Parent),"unexpected-marker-shape");
        ResetFixture();
        g=Start(14);
        using (var k=Key(14)) {
            k.DeleteSubKey(Run);
            System.Threading.Thread.Sleep(20);
            k.CreateSubKey(Run).Dispose();
        }
        Deny(()=>g.Capture(Now()),"session-marker-replaced");
        Deny(()=>Guard().Complete(Parent),"session-marker-mismatch");
        Check(Intact(14) && g.Pending,"replacement retained");
        ResetFixture();

        int calls=0;
        g=Start(15,id=>++calls<3);
        Deny(()=>g.Complete(Parent),"session-marker-changed");
        Check(g.Pending && store.Read(15).Startup==0 && store.Read(15).Run!=0,"race between writes");
        Check(Guard().Complete(Parent) && store.Read(15).Run==0 && !g.Pending,"resume after partial deletion");

        g=Start(16);
        using (var k=Key(16)) { k.DeleteSubKey(Run); k.DeleteSubKey(Startup); }
        Check(g.Complete(Parent) && !g.Pending,"OS removed keys first");
        g=Start(17);
        using (var k=Key(17)) k.DeleteValue("LastLogonTime");
        Deny(()=>g.Complete(Parent),"session-marker-login-reused");
        Check(Intact(17),"missing logon time");
        ResetFixture();
        g=Start(18);
        byte[] bytes=File.ReadAllBytes(receipt);
        bytes[bytes.Length-3]^=42;
        File.WriteAllBytes(receipt,bytes);
        Deny(()=>g.Complete(Parent),"session-marker-receipt-changed");
        Check(Intact(18),"do not replace a changed receipt");
        bool refused=false;
        try { Guard().Complete(Parent); } catch (CryptographicException) { refused=true; }
        Check(refused && Intact(18),"invalid receipt");
        ResetFixture();
        g=Guard(); g.BeforeConnect();
        Deny(()=>g.Bind(Parent,Parent,epoch),"invalid-marker-owner");
        Deny(()=>g.Bind(Parent,0,epoch),"invalid-marker-owner");
        Deny(()=>g.Bind(Parent,-2,epoch),"invalid-marker-owner");
        g=Start(19,null,false);
        Check(g.Complete(Parent) && store.Read(19).Run==0,"failed partial startup");
        // A fresh Connect recovers one pending receipt and starts another
        // child in the same host process. The two epochs must never mix.
        g=Start(20);
        var next=Guard();
        Check(next.Complete(Parent) && !next.Bound && !next.Pending,"pre-connect recovery");
        epoch+=1000;
        next.BeforeConnect();
        next.Bind(Parent,20,epoch);
        Check(next.WaitingForShell,"new generation has no inherited claim");
        Write(20,false,false);
        next.Capture(Now());
        Check(next.Pending && next.WaitingForShell,"early receipt");
        Write(20);
        next.Capture(Now());
        Check(!next.WaitingForShell && next.Complete(Parent) && store.Read(20).Startup==0,"same number reused");
        g=Guard(); g.BeforeConnect(); g.Bind(Parent,21,epoch);
        Write(21);
        Deny(()=>g.Capture(epoch+1),"marker-outside-login");
        Check(!g.Pending && Intact(21),"future stamp never claimed");
        Check(Intact(Parent) && Intact(42),"parent and unrelated session unchanged");
        Console.WriteLine("verified "+assertions);
    }
    public static void Main() {
        dir=AppDomain.CurrentDomain.BaseDirectory;
        receipt=Path.Combine(dir,SessionMarkers.FileName);
        SafeRegistryHandle handle;
        int code=RegLoadAppKeyW(Path.Combine(dir,"fixture.dat"),out handle,0xf003f,1,0);
        if (code!=0) throw new Win32Exception(code);
        using (handle)
        using (hive=RegistryKey.FromHandle(handle)) {
            store=new ExplorerMarkers(hive);
            Cases();
        }
    }
}
}
