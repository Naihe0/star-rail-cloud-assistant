using System;
using System.Diagnostics;
using System.IO;
using System.IO.Pipes;
using System.Linq;
using System.Security.Principal;
using System.Text;
using System.Threading;

namespace RailLocal {
// Only the ordinary host touches the per-user recovery journal. A journal
// can block launch, never cause a disabled task to be enabled.
internal sealed class VendorSession {
    const string Journal="vendor-startup.pending";
    readonly string pending;
    readonly Action<string> note;
    VendorTask[] before;
    NamedPipeClientStream pipe;
    bool ownsRecord,confirmed;
    internal VendorSession(string dir,Action<string> log) {
        pending=Path.Combine(dir,Journal);
        note=log;
    }
    internal bool Pending { get {return File.Exists(pending);} }
    internal bool Active { get {return before!=null;} }
    static VendorTask[] Inspect() {
        using(var store=new WindowsVendorTasks())return VendorChange.ReadBoth(store);
    }
    internal static void Confirm(string file,VendorTask[] observed) {
        VendorTask.Require(File.ReadAllText(file)==VendorTask.Snapshot(observed));
        File.Delete(file);
    }
    internal void ConfirmPending() {
        if(Pending)Confirm(pending,Inspect());
        note("vendor-startup recovery-verified");
    }
    static int Existing() {
        int session=Process.GetCurrentProcess().SessionId;
        var list=Process.GetProcessesByName("RailVendorGuard").Where(p=>p.SessionId==session).ToArray();
        VendorTask.Require(list.Length<=1);
        return list.Length==0 ? 0:list[0].Id;
    }
    internal static NamedPipeClientStream Open(int pid,int timeout) {
        var stream=new NamedPipeClientStream(".",VendorLink.Name,PipeAccessRights.ReadWrite,
            PipeOptions.Asynchronous,TokenImpersonationLevel.Identification,HandleInheritability.None);
        try {
            stream.Connect(timeout);
            using(VendorLink.Peer(stream,false,pid))return stream;
        } catch {stream.Dispose();throw;}
    }
    internal static bool Idle(bool close) {
        int pid=Existing();
        if(pid==0)return false;
        using(var stream=Open(pid,3500)){
            stream.WriteByte(close ? VendorLink.Close:VendorLink.Check);
            VendorLink.Expect(stream,VendorLink.Ok,4000);
        }
        if(close){
            for(int i=0;i<40 && Existing()==pid;i++)Thread.Sleep(75);
            VendorTask.Require(Existing()!=pid);
        }
        return true;
    }
    static int Launch(bool batch) {
        string exe=Path.Combine(AppDomain.CurrentDomain.BaseDirectory,"RailVendorGuard.exe");
        var info=new ProcessStartInfo(exe,(batch ? "batch ":"once ")+Process.GetCurrentProcess().Id){
            Verb="runas",UseShellExecute=true,WindowStyle=ProcessWindowStyle.Hidden,
            WorkingDirectory=Environment.SystemDirectory
        };
        using(var process=Process.Start(info))return process.Id;
    }
    internal void Begin(bool batch) {
        VendorTask.Require(!Pending);
        before=Inspect();
        int count=before.Count(t=>t!=null && t.Enabled);
        if(count==0){note("vendor-startup skipped count=0");return;}
        int pid=Existing();
        bool reuse=pid!=0;
        if(reuse && !batch)throw new InvalidOperationException("close-previous-vendor-guard");
        if(!reuse) {
            note("vendor-guard consent-requested mode="+(batch?"batch":"once"));
            pid=Launch(batch);
        }
        pipe=Open(pid,reuse ? 3500:15000);
        string snapshot=VendorTask.Snapshot(before);
        VendorTask.Require(snapshot==VendorTask.Snapshot(Inspect()));
        using(var f=new FileStream(pending,FileMode.CreateNew,FileAccess.Write,FileShare.None)) {
            var bytes=Encoding.ASCII.GetBytes(snapshot);
            f.Write(bytes,0,bytes.Length);
            f.Flush(true);
        }
        ownsRecord=true;
        pipe.WriteByte(VendorLink.Pause);
        var hash=Encoding.ASCII.GetBytes(VendorTask.Hash(snapshot));
        pipe.Write(hash,0,hash.Length);
        VendorLink.Expect(pipe,VendorLink.Ok);
        confirmed=true;
        VerifyPaused();
        note("vendor-startup paused-verified count="+count+" guard="+(reuse?"reused":"new")+" pid="+pid);
    }
    internal void VerifyPaused() {
        if(before!=null)VendorChange.VerifyPaused(before,Inspect());
    }
    internal void Restore() {
        if(before==null)return;
        bool requireProof=ownsRecord;
        try {
            if(confirmed) {
                pipe.WriteByte(VendorLink.Finish);
                VendorLink.Expect(pipe,VendorLink.Ok);
                confirmed=false;
                var current=Inspect();
                Confirm(pending,current);
                ownsRecord=false;
                VendorTask.Require(before.Select(t=>t==null ? 0L:t.LastRun)
                    .SequenceEqual(current.Select(t=>t==null ? 0L:t.LastRun)));
                note("vendor-startup restored-verified count="+before.Count(t=>t!=null && t.Enabled));
            }else if(requireProof)throw new InvalidOperationException("vendor-startup-recovery-required");
        } finally {
            if(pipe!=null)pipe.Dispose();
            pipe=null;
            before=null;
        }
    }
}
}
