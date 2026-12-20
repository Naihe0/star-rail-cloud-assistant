// Standalone, consented, short-lived Windows helper. No service, scheduled
// execution, saved credentials, file writes or privileged child processes.
using System;
using System.Diagnostics;
using System.IO;
using System.IO.Pipes;
using System.Linq;
using System.Security.AccessControl;
using System.Security.Cryptography;
using System.Security.Principal;
using System.Text;

namespace RailLocal {
internal static class VendorGuard {
    static NamedPipeServerStream Listen() {
        var security=new PipeSecurity();
        security.SetAccessRuleProtection(true,false);
        security.AddAccessRule(new PipeAccessRule(new SecurityIdentifier(WellKnownSidType.NetworkSid,null),
            PipeAccessRights.FullControl,AccessControlType.Deny));
        using(var id=WindowsIdentity.GetCurrent())
            security.AddAccessRule(new PipeAccessRule(id.User,PipeAccessRights.ReadWrite,AccessControlType.Allow));
        return new NamedPipeServerStream(VendorLink.Name,PipeDirection.InOut,1,PipeTransmissionMode.Byte,
            PipeOptions.Asynchronous,128,128,security);
    }
    static byte[] Fingerprint(Process peer) {
        using(var file=File.OpenRead(peer.MainModule.FileName))
        using(var sha=SHA256.Create())return sha.ComputeHash(file);
    }
    static bool Serve(NamedPipeServerStream pipe,IVendorTasks store) {
        string expected=Encoding.ASCII.GetString(VendorLink.Receive(pipe,64,4000));
        var changes=new VendorChange(store);
        bool restored=false;
        try {
            changes.Pause(expected);
            pipe.WriteByte(VendorLink.Ok);
            // A broken pipe, killed host or missing release all go through finally.
            VendorLink.Expect(pipe,VendorLink.Finish,VendorLink.MaxPauseMs);
        } finally {
            restored=changes.Restore();
        }
        pipe.WriteByte(restored ? VendorLink.Ok : VendorLink.Refused);
        return restored;
    }
    internal static int Run(int first,bool batch,Func<IVendorTasks> open) {
        var clock=Stopwatch.StartNew();
        int uses=0;
        byte[] original=null;
        do {
            int ms=(uses==0 ? 20000 : VendorLink.WindowSeconds*1000)-(int)clock.ElapsedMilliseconds;
            if(ms<=0)break;
            using(var pipe=Listen()){
                var connect=pipe.BeginWaitForConnection(null,null);
                using(var wait=connect.AsyncWaitHandle) {
                    if(!wait.WaitOne(ms))break;
                    pipe.EndWaitForConnection(connect);
                }
                using(var peer=VendorLink.Peer(pipe,true,uses==0 ? first:0)) {
                    var current=Fingerprint(peer);
                    if(original==null)original=current;
                    VendorTask.Require(current.SequenceEqual(original) && !peer.HasExited);
                    byte op=VendorLink.Receive(pipe,1,3000)[0];
                    if(op==VendorLink.Close){pipe.WriteByte(VendorLink.Ok);return 0;}
                    if(uses>0 && !VendorLink.Reusable(batch,uses,clock.Elapsed.TotalSeconds))return 0;
                    if(uses>0 && op==VendorLink.Check){pipe.WriteByte(VendorLink.Ok);continue;}
                    VendorTask.Require(op==VendorLink.Pause);
                    var store=open();
                    try { if(!Serve(pipe,store))return 4; }
                    finally {var d=store as IDisposable;if(d!=null)d.Dispose();}
                    uses++;
                }
            }
        }while(VendorLink.Reusable(batch,uses,clock.Elapsed.TotalSeconds));
        return uses>0 ? 0:2;
    }
    [STAThread]
    public static int Main(string[] args) {
        int pid;
        if(args.Length!=2 || (args[0]!="once" && args[0]!="batch") ||
            !Int32.TryParse(args[1],out pid) || pid<=0)return 2;
        using(var id=WindowsIdentity.GetCurrent())
            if(!new WindowsPrincipal(id).IsInRole(WindowsBuiltInRole.Administrator))return 3;
        try {return Run(pid,args[0]=="batch",()=>new WindowsVendorTasks());}
        catch {return 1;}
    }
}
}
