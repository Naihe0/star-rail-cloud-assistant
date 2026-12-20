using System;
using System.Diagnostics;
using System.IO;
using System.IO.Pipes;
using System.Runtime.InteropServices;
using System.Security.Principal;
using System.Threading.Tasks;
using Microsoft.Win32.SafeHandles;

namespace RailLocal {
// No executable names, task selectors, XML or paths are accepted on the wire.
// The fingerprint is computed independently at both ends before changing anything.
internal static class VendorLink {
    internal const byte Pause=1, Finish=2, Close=3, Check=4, Ok=5, Refused=6;
    internal const int WindowSeconds=1800, MaxRuns=3, MaxPauseMs=650000;
    // One connection to the original host. Never join the reusable guard.
    internal static string GameName(int host) {return Name+".Game."+host;}
    internal static string TestName(int parent,int host,long epoch) {
        using(var id=WindowsIdentity.GetCurrent())
            return "StarRail.GameTest.v1."+id.User.Value+"."+parent+"."+host+"."+epoch;
    }
    internal static string Name {
        get {
            using(var id=WindowsIdentity.GetCurrent())
                return "StarRail.VendorGuard.v1."+id.User.Value+"."+Process.GetCurrentProcess().SessionId;
        }
    }
    internal static bool Reusable(bool batch,int uses,double seconds) {
        return batch && uses>0 && uses<MaxRuns && seconds>=0 && seconds<WindowSeconds;
    }
    [DllImport("kernel32.dll",SetLastError=true)]
    static extern bool GetNamedPipeClientProcessId(SafePipeHandle pipe,out int id);
    [DllImport("kernel32.dll",SetLastError=true)]
    static extern bool GetNamedPipeServerProcessId(SafePipeHandle pipe,out int id);
    internal static void VerifyServer(PipeStream pipe,int expected) {
        int pid;
        VendorTask.Require(expected>0 && GetNamedPipeServerProcessId(pipe.SafePipeHandle,out pid) && pid==expected);
    }
    internal static Process TestPeer(PipeStream pipe,int session,string executable,long after) {
        int pid;
        VendorTask.Require(GetNamedPipeClientProcessId(pipe.SafePipeHandle,out pid) && pid>0);
        var peer=Process.GetProcessById(pid);
        try {
            VendorTask.Require(peer.SessionId==session && !peer.HasExited &&
                peer.StartTime.ToFileTimeUtc()>=after &&
                String.Equals(peer.MainModule.FileName,executable,StringComparison.OrdinalIgnoreCase));
            return peer;
        }catch{peer.Dispose();throw;}
    }
    internal static Process Peer(PipeStream pipe,bool server,int expected,bool game=false) {
        int pid;
        bool valid=server ? GetNamedPipeClientProcessId(pipe.SafePipeHandle,out pid)
            : GetNamedPipeServerProcessId(pipe.SafePipeHandle,out pid);
        VendorTask.Require(valid && pid>0 && (expected==0 || pid==expected));
        var peer=Process.GetProcessById(pid);
        try {
            VendorTask.Require(peer.SessionId==Process.GetCurrentProcess().SessionId &&
                peer.ProcessName==(server ? "RailHost":game ? "RailWorker":"RailVendorGuard"));
            if(server) {
                string host=Path.Combine(AppDomain.CurrentDomain.BaseDirectory,"RailHost.exe");
                VendorTask.Require(String.Equals(host,peer.MainModule.FileName,StringComparison.OrdinalIgnoreCase));
            }
            return peer;
        } catch {peer.Dispose();throw;}
    }
    internal static byte[] Receive(PipeStream pipe,int count,int timeout) {
        var bytes=new byte[count];
        var clock=Stopwatch.StartNew();
        for(int pos=0;pos<count;){
            var read=pipe.ReadAsync(bytes,pos,count-pos);
            // Let the stream own its overlapped wait handle through cancellation.
            if(Task.WaitAny(new Task[]{read},Math.Max(0,timeout-(int)clock.ElapsedMilliseconds))<0)
                throw new TimeoutException();
            int n=read.GetAwaiter().GetResult();
            if(n<=0)throw new EndOfStreamException();
            pos+=n;
        }
        return bytes;
    }
    internal static void Expect(PipeStream pipe,byte expected,int timeout=10000) {
        VendorTask.Require(Receive(pipe,1,timeout)[0]==expected);
    }
}
}
