// One explicitly consented protected login + one signed game launch.
// No listener is reusable. A normal self-test or a log entry cannot release it.
using System;
using System.Diagnostics;
using System.IO;
using System.IO.Pipes;
using System.Linq;
using System.Runtime.InteropServices;
using System.Security.Principal;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.Win32.SafeHandles;

namespace RailLocal {
internal static partial class Worker {
    // These values exist only in the consenting parent process. Dispatch
    // refreshes its normal binding from disk and must still match all of them.
    static int preparedHost,preparedChild;
    static long preparedStart,preparedEpoch;
    static string preparedFile;
    static Task<int> disconnected;
    static void RequirePreparedBinding(int launcher) {
        if(launcher!=Isolation.Pid || preparedHost<=0 || hostPid!=preparedHost || hostStart!=preparedStart ||
            child!=preparedChild || epoch!=preparedEpoch || parent!=Isolation.Id ||
            disconnected==null || disconnected.IsCompleted || File.Exists(Path.Combine(Dir,"manual.flag")) ||
            Process.GetProcessesByName("StarRail").Length!=0 ||
            Process.GetProcessesByName("RailWorker").Any(p=>p.SessionId==child) ||
            !String.Equals(ApprovedFile(),preparedFile,StringComparison.OrdinalIgnoreCase))
            throw new InvalidOperationException("prepared-session-changed");
        MatchHost();
    }

    // The test is dispatched at ordinary integrity by the explicit Play step.
    // Only this exact binary running in the new child can report success.
    static void TestPreparedGame() {
        int launcher=CheckMeasuredSession(false,true);
        SelfTest();
        Guard();
        if(CheckMeasuredSession(false,true)!=launcher)throw new InvalidOperationException("prepared-launcher-changed");
        using(var signal=new NamedPipeClientStream(".",VendorLink.TestName(parent,hostPid,epoch),PipeAccessRights.ReadWrite,
            PipeOptions.Asynchronous,TokenImpersonationLevel.Identification,HandleInheritability.None)) {
            signal.Connect(3000);
            VendorLink.VerifyServer(signal,launcher);
            signal.WriteByte(VendorLink.Ok);
            VendorLink.Expect(signal,VendorLink.Ok,4000);
        }
    }

    static int PrepareGame(int caller,long birth) {
        if(!IsElevated() || caller<=0 || birth<=0)throw new InvalidOperationException("windows-consent-required");
        Isolation.CheckParent();
        ProfileGuard.RequireTrialProfile();
        if(Process.GetProcessesByName("StarRail").Length!=0 ||
            Process.GetProcessesByName("RailVendorGuard").Any(p=>p.SessionId==Isolation.Id))
            throw new InvalidOperationException("another-launch-active");
        // Pin the installed selection and the signed executable until the
        // child has started it. No path or launch arguments come from IPC.
#if RAIL_SERVICE
        string selection=RailInstall.Receipt;
#else
        string selection=Path.Combine(Dir,"game-path.txt");
#endif
        using(var selected=new FileStream(selection,FileMode.Open,FileAccess.Read,FileShare.Read))
        using(var image=new FileStream(ApprovedFile(),FileMode.Open,FileAccess.Read,FileShare.Read))
        using(var host=VendorGuard.Listen(VendorLink.GameName(caller))) {
            preparedFile=ApprovedFile();
            if(!String.Equals(preparedFile,image.Name,StringComparison.OrdinalIgnoreCase))
                throw new InvalidOperationException("changed-game-selection");
            if(!host.WaitForConnectionAsync().Wait(15000))return 2;
            using(var owner=VendorLink.Peer(host,true,caller)) {
                if(owner.HasExited || owner.StartTime.ToFileTimeUtc()!=birth)
                    throw new InvalidOperationException("original-host-required");
                long began=DateTime.UtcNow.ToFileTimeUtc();
                VendorLink.Expect(host,VendorLink.Pause,4000);
                using(var tasks=new WindowsVendorTasks())
                    if(!VendorGuard.Serve(host,tasks))return 4;
                // All vendor changes have been restored. A close or any
                // further data on this connection can only cancel the launch.
                preparedHost=caller;
                preparedStart=birth;
                preparedChild=Isolation.Child();
                Isolation.CheckParent();
                if(preparedChild<=0 || preparedChild==Isolation.Id)return 4;
                preparedEpoch=Isolation.Epoch(preparedChild);
                Isolation.CheckPair(Isolation.Id,preparedChild,preparedEpoch);
                if(preparedEpoch<began-20000000L || owner.HasExited)return 4;
                long restored=DateTime.UtcNow.ToFileTimeUtc();
                disconnected=host.ReadAsync(new byte[1],0,1);
                string name=VendorLink.TestName(Isolation.Id,caller,preparedEpoch);
                if(!PreparedTestGate.Wait(name,disconnected,preparedChild,Exe,restored,120000))return 0;
                if(owner.HasExited || disconnected.IsCompleted)return 4;
                Dispatch("prepared-play");
                // Hold the read locks across the child launch, including
                // the gap between task dispatch and the child's own checks.
                for(int i=0;i<150;i++) {
                    if(Process.GetProcessesByName("StarRail").Any(p=>p.SessionId==preparedChild))return 0;
                    Thread.Sleep(100);
                }
                throw new InvalidOperationException("prepared-game-not-started");
            }
        }
    }
}

internal static class PreparedTestGate {
    [DllImport("kernel32.dll",SetLastError=true)]
    static extern SafeProcessHandle OpenProcess(uint rights,bool inherit,int pid);
    [DllImport("kernel32.dll",SetLastError=true)]
    static extern bool GetExitCodeProcess(SafeProcessHandle process,out uint status);
    // There is exactly one attempt. Never accept a second client, any
    // variable-length input, or a test that ran before startup restoration.
    internal static bool Wait(string name,Task<int> closed,int session,string executable,long after,int timeout) {
        using(var signal=VendorGuard.Listen(name)) {
            var connect=signal.WaitForConnectionAsync();
            if(Task.WaitAny(new Task[]{closed,connect},timeout)!=1 || closed.IsCompleted)return false;
            connect.GetAwaiter().GetResult();
            using(var test=VendorLink.TestPeer(signal,session,executable,after))
            // A process opened by ID has no cached ExitCode on .NET
            // Framework. Retain a query-only handle before acknowledging.
            using(var query=OpenProcess(0x1000,false,test.Id)) {
                VendorLink.Expect(signal,VendorLink.Ok,3000);
                if(query.IsInvalid || test.HasExited || closed.IsCompleted)return false;
                signal.WriteByte(VendorLink.Ok);
                uint status;
                return test.WaitForExit(5000) && GetExitCodeProcess(query,out status) && status==0 && !closed.IsCompleted;
            }
        }
    }
}
}
