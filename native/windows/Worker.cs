using System;
using System.IO;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Security.Principal;
using System.ComponentModel;
using System.Drawing;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Win32.SafeHandles;

namespace RailLocal {
internal static partial class Worker {
    static readonly string Dir=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                                            "StarRailNative","active");
    static readonly string Exe=Application.ExecutablePath;
    static int parent, child, hostPid;
    static long epoch, hostStart;
    static void Note(string line) {
#if RAIL_SERVICE
        if(IsElevated()) {
            Isolation.AppendLog(Path.Combine(RailInstall.State,"worker.log"), DateTime.UtcNow.ToString("o")+" "+line+"\r\n");
            return;
        }
#endif
        Isolation.AppendLog(Path.Combine(Dir,"worker.log"), DateTime.UtcNow.ToString("o")+" "+line+"\r\n");
    }
    static void Fail(Exception e) {
        Note("error "+e.GetType().Name+" "+e.HResult.ToString("x8")+" "+
              (e is Win32Exception ? ("win32-"+((Win32Exception)e).NativeErrorCode+" "):"")+
              (e is InvalidOperationException || e is Microsoft.CSharp.RuntimeBinder.RuntimeBinderException ?
                  e.Message : new StackTrace(e).GetFrame(0).GetMethod().Name));
    }
    // Process.SessionId / ProcessName on .NET Framework can enumerate the
    // process list on every mouse sample. Query only the two bound PIDs.
    // Nothing is cached across samples, including a successful check.
    [DllImport("kernel32.dll",SetLastError=true)]
    static extern bool ProcessIdToSessionId(int pid,out int session);
    [DllImport("kernel32.dll",EntryPoint="OpenProcess",SetLastError=true)]
    static extern SafeProcessHandle OpenIdentityProcess(uint access,bool inherit,int pid);
    [DllImport("kernel32.dll",SetLastError=true)]
    static extern bool GetProcessTimes(SafeProcessHandle handle,out long created,out long exit,out long kernel,out long user);
    [DllImport("kernel32.dll",SetLastError=true,CharSet=CharSet.Unicode,ExactSpelling=true)]
    static extern bool QueryFullProcessImageNameW(SafeProcessHandle handle,uint flags,System.Text.StringBuilder path,ref int length);
    [DllImport("kernel32.dll",SetLastError=true)]
    static extern uint WaitForSingleObject(SafeProcessHandle handle,uint timeout);
    static bool InSession(int pid,int expected) {
        int session;
        return pid>0 && expected>0 && ProcessIdToSessionId(pid,out session) && session==expected;
    }
    static bool MatchesLiveHost(int pid,int session,long birth) {
        const uint QueryLimitedInformation=0x1000, Synchronize=0x100000, WaitTimeout=258;
        using(var h=OpenIdentityProcess(QueryLimitedInformation|Synchronize,false,pid)) {
            long created,exit,kernel,user;
            if (h.IsInvalid || !GetProcessTimes(h,out created,out exit,out kernel,out user) ||
                created!=birth || !InSession(pid,session)) return false;
            var path=new System.Text.StringBuilder(512);
            int length=path.Capacity;
            if(!QueryFullProcessImageNameW(h,0,path,ref length)) {
                if(Marshal.GetLastWin32Error()!=122)return false;
                path=new System.Text.StringBuilder(32768);
                length=path.Capacity;
                if(!QueryFullProcessImageNameW(h,0,path,ref length))return false;
            }
            return length>0 && length==path.Length && Path.GetFileName(path.ToString())=="RailHost.exe" &&
                WaitForSingleObject(h,0)==WaitTimeout;
        }
    }
    static void MatchHost() {
        Isolation.CheckPair(parent,child,epoch);
        if(!MatchesLiveHost(hostPid,parent,hostStart))throw new InvalidOperationException("stale-host");
    }
    static void Guard() {
        if(File.Exists(Path.Combine(Dir,"manual.flag"))) throw new InvalidOperationException("manual-mode");
        if (Isolation.Id!=child || child==Isolation.ConsoleId())
            throw new InvalidOperationException("not-in-child-session");
        MatchHost();
    }
    static int CheckMeasuredSession(bool consume,bool prepared=false) {
#if RAIL_SERVICE
        // The ordinary relay owns deletion. The server's gate is one-shot.
        consume=false;
#endif
        MatchHost();
        ProfileGuard.RequireTrialProfile();
        string path=ProfileGuard.TrialPath(Dir,hostPid,epoch);
        if ((File.GetAttributes(path) & FileAttributes.ReparsePoint)!=0 ||
            File.GetLastWriteTimeUtc(path).ToFileTimeUtc()<hostStart ||
            DateTime.UtcNow-File.GetLastWriteTimeUtc(path)>TimeSpan.FromMinutes(30) ||
            File.Exists(Path.Combine(Dir,"steam-startup.pending")) ||
            File.Exists(Path.Combine(Dir,"vendor-startup.pending")) ||
            File.Exists(Path.Combine(Dir,"account-startup.pending")) ||
            File.Exists(Path.Combine(Dir,"user-startup.pending")))
            throw new InvalidOperationException("startup-trial-not-ready");
        var ready=Isolation.LatestReady(File.ReadAllText(Path.Combine(Dir,"host.log")));
        if (!ready.Success || ready.Groups[5].Success || ready.Groups[4].Value!=hostPid.ToString() ||
            ready.Groups[3].Value!=epoch.ToString() || ready.Groups[2].Value!=child.ToString() ||
            ready.Groups[1].Value!=parent.ToString()) throw new InvalidOperationException("trial-session-changed");
        using(var token=new FileStream(path,FileMode.Open,FileAccess.Read,FileShare.None,4096,
            consume?FileOptions.DeleteOnClose:FileOptions.None))
        {
            if(prepared) {
                var reader=new BinaryReader(token);
                if(token.Length!=10 || reader.ReadByte()!=0x42 || reader.ReadByte()!=1 || reader.ReadUInt32()>1024)
                    throw new InvalidOperationException("invalid-prepared-receipt");
                int launcher=reader.ReadInt32();
                if(launcher<=0)throw new InvalidOperationException("invalid-prepared-launcher");
                return launcher;
            } else if(token.Length==6) {
                var reader=new BinaryReader(token);
                if(reader.ReadByte()!=0x41 || reader.ReadByte()!=1 || reader.ReadUInt32()>1024)
                    throw new InvalidOperationException("invalid-account-startup-receipt");
            } else if (token.Length!=1 || token.ReadByte()!=10) throw new InvalidOperationException("invalid-trial-receipt");
        }
        return 0;
    }
    static void Dispatch(string operation,int requestedChild=0,int requestedPid=0,long requestedBirth=0,int replaceWorker=0) {
        Isolation.CheckParent();
        var ready=Isolation.LatestReady(File.ReadAllText(Path.Combine(Dir,"host.log")));
        if (!ready.Success) throw new InvalidOperationException("no-session");
        parent=int.Parse(ready.Groups[1].Value);
        child=int.Parse(ready.Groups[2].Value);
        epoch=long.Parse(ready.Groups[3].Value);
        hostPid=int.Parse(ready.Groups[4].Value);
        hostStart=Process.GetProcessById(hostPid).StartTime.ToUniversalTime().ToFileTimeUtc();
        if (Isolation.Id!=parent) throw new InvalidOperationException("not-the-controller");
        MatchHost();
        bool prepared=operation=="prepared-play" || operation=="prepared-test";
        bool trial=operation=="trial-play" || operation=="prepared-play";
        bool resume=operation=="resume-worker";
        bool play=operation=="play" || trial || resume;
        if (prepared) {
            int launcher=CheckMeasuredSession(false,true);
            if(operation=="prepared-play") {
                RequirePreparedBinding(launcher);
            } else if(IsElevated())throw new InvalidOperationException("ordinary-test-required");
            if(Process.GetProcessesByName("StarRail").Length!=0 || File.Exists(Path.Combine(Dir,"manual.flag")))
                throw new InvalidOperationException("prepared-child-not-empty");
        } else if (trial) CheckMeasuredSession(false);
        string originalGame="";
        if (!play && (operation=="replay" || operation=="selftest") &&
            Process.GetProcessesByName("StarRail").Length!=0) throw new InvalidOperationException("game-running");
        if(play) {
            if(!IsElevated()) throw new InvalidOperationException("windows-consent-required");
            if (resume) {
                if (requestedChild!=child || requestedPid<=0 || requestedBirth<=0 ||
                    File.Exists(Path.Combine(Dir,"manual.flag")) ||
                    File.Exists(Path.Combine(Dir,"vendor-startup.pending")) ||
                    File.Exists(Path.Combine(Dir,"account-startup.pending")) ||
                    File.Exists(Path.Combine(Dir,"user-startup.pending")) ||
                    File.Exists(Path.Combine(Dir,"steam-startup.pending")))
                    throw new InvalidOperationException("not-ready-to-resume");
                var target=new ReconnectTarget(File.ReadAllText(Path.Combine(Dir,"host.log")),
                    File.ReadAllText(Path.Combine(Dir,"worker.log")),child,requestedPid,requestedBirth);
                if (target.Epoch!=epoch) throw new InvalidOperationException("original-child-mismatch");
                target.VerifySession(false);
                target.VerifyGame();
                if (replaceWorker>0) {
                    // Consent and target checks happen before the ordinary controller
                    // is invited to stop the original worker. Never kill a process.
                    ApprovedFile();
                    using (var prior=Process.GetProcessById(replaceWorker)) {
                        if (prior.SessionId!=child || prior.ProcessName!="RailWorker" ||
                            prior.StartTime.ToUniversalTime().ToFileTimeUtc()<epoch)
                            throw new InvalidOperationException("wrong-prior-worker");
                        Note("replace-ready dispatcher="+Isolation.Pid+" prior="+replaceWorker);
                        if(!prior.WaitForExit(15000)) throw new InvalidOperationException("prior-worker-not-closed");
                    }
                    MatchHost();
                    target.VerifySession(false);
                    target.VerifyGame();
                    if (File.Exists(Path.Combine(Dir,"manual.flag")) ||
                        File.Exists(Path.Combine(Dir,"vendor-startup.pending")) ||
                        File.Exists(Path.Combine(Dir,"account-startup.pending")) ||
                        File.Exists(Path.Combine(Dir,"user-startup.pending")) ||
                        File.Exists(Path.Combine(Dir,"steam-startup.pending")))
                        throw new InvalidOperationException("session-changed-before-replacement");
                }
                originalGame=String.Format(" {0} {1}",requestedPid,requestedBirth);
            } else if (ready.Groups[5].Success) {
                int pid=int.Parse(ready.Groups[5].Value);
                long birth=long.Parse(ready.Groups[6].Value);
                if (Isolation.GameBirth(pid,child)!=birth) throw new InvalidOperationException("original-game-mismatch");
                originalGame=String.Format(" {0} {1}",pid,birth);
            }
            ApprovedFile();
        }
        // Transient interactive launch. Only a caller already elevated by
        // Windows can dispatch the game, and the self-test always stays standard.
        // No credentials, logon/startup triggers, or repeat schedule.
        dynamic scheduler=Activator.CreateInstance(Type.GetTypeFromProgID("Schedule.Service",true));
        scheduler.Connect();
        dynamic root=scheduler.GetFolder(@"\");
        string name="RailLocal-Launch-"+Guid.NewGuid().ToString("N");
        dynamic def=scheduler.NewTask(0);
        def.Principal.UserId=Isolation.Sid;
        def.Principal.LogonType=3;
        def.Principal.RunLevel=play?1:0;
        def.Settings.DisallowStartIfOnBatteries=false;
        def.Settings.StopIfGoingOnBatteries=false;
        def.Settings.AllowDemandStart=true;
        dynamic action=def.Actions.Create(0);
        action.Path=Exe;
        action.WorkingDirectory=Path.GetDirectoryName(Exe);
        action.Arguments=String.Format("child {0} {1} {2} {3} {4} {5}{6}",operation,parent,child,epoch,hostPid,hostStart,originalGame);
        var registered=root.RegisterTaskDefinition(name,def,2,Isolation.Sid,null,3,null);
        try {
            MatchHost();
            if(operation=="prepared-play")RequirePreparedBinding(CheckMeasuredSession(false,true));
            var instance=registered.RunEx(null,4,child,"");
            for(int i=0;i<60 && instance.State==2;i++) { Thread.Sleep(100);instance.Refresh(); }
        } finally { root.DeleteTask(name,0); }
        Note("dispatched "+operation+" to "+child);
    }
    [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr window);
    [DllImport("user32.dll",SetLastError=true)] static extern bool SetCursorPos(int x,int y);
    [DllImport("user32.dll")] static extern bool PrintWindow(IntPtr window,IntPtr dc,uint flags);
    [DllImport("user32.dll")] static extern IntPtr OpenInputDesktop(uint flags,bool inherit,uint access);
    [DllImport("user32.dll")] static extern bool CloseDesktop(IntPtr desktop);
    [DllImport("user32.dll",CharSet=CharSet.Unicode)]
    static extern bool GetUserObjectInformationW(IntPtr obj, int index, System.Text.StringBuilder value, int len, out int need);
    [StructLayout(LayoutKind.Explicit,Size=40)]
    struct Stroke {
        [FieldOffset(0)] public uint kind;
        [FieldOffset(8)] public ushort vk;
        [FieldOffset(8)] public int mouseX;
        [FieldOffset(10)] public ushort scan;
        [FieldOffset(12)] public uint keyFlags;
        [FieldOffset(20)] public uint mouseFlags;
    }
    [DllImport("user32.dll", SetLastError=true)] static extern uint SendInput(uint count,Stroke[] events,int size);
    [DllImport("user32.dll")] static extern uint MapVirtualKey(uint code,uint mode);
    static bool RegularDesktop() {
        IntPtr d=OpenInputDesktop(0,false,1);
        if (d==IntPtr.Zero) return false;
        try {
            var name=new System.Text.StringBuilder(128);
            int size;
            return GetUserObjectInformationW(d,2,name,256,out size) && name.ToString()=="Default";
        } finally {CloseDesktop(d);}
    }
    static void FocusGuard(IntPtr target,int pid) {
        Guard();
        int actual;
        if (!RegularDesktop()) throw new InvalidOperationException("secure-or-locked-desktop");
        if (target==IntPtr.Zero || Isolation.GetForegroundWindow()!=target ||
            Isolation.GetWindowThreadProcessId(target,out actual)==0 || actual!=pid ||
            !InSession(actual,child))
            throw new InvalidOperationException("window-not-active-in-child");
    }
    static void CheckTarget(IntPtr target,int pid,Point? cursor,bool focusTest) {
        if(!focusTest) { FocusGuard(target,pid); return; }
        // Only our synthetic window may receive a focus-establishing click.
        Guard();
        int actual;
        if(!RegularDesktop() || !cursor.HasValue || pid!=Isolation.Pid || WindowFromPoint(cursor.Value)!=target ||
            Isolation.GetWindowThreadProcessId(target,out actual)==0 || actual!=pid)
            throw new InvalidOperationException("test-window-covered");
    }
    static void DownUp(IntPtr target,int pid,ushort key,Point? cursor,int hold,bool focusTest=false) {
        CheckTarget(target,pid,cursor,focusTest);
        // A fresh session may not have a usable pointer yet. Only the
        // synthetic test window may wait for it, before any button press.
        if(cursor.HasValue) {
            for(int i=0;!SetCursorPos(cursor.Value.X,cursor.Value.Y);i++) {
                if(pid!=Isolation.Pid || i>=5) {
                    var error=new Win32Exception();
                    if(pid==Isolation.Pid && focusTest) {
                        int actual;
                        Isolation.GetWindowThreadProcessId(Isolation.GetForegroundWindow(),out actual);
                        Note("test-pointer-denied active-pid="+actual+" target="+Isolation.Pid+
                             " regular="+RegularDesktop()+" pointer-in-test="+(WindowFromPoint(Cursor.Position)==target));
                    }
                    throw error;
                }
                Thread.Sleep(150);
                CheckTarget(target,pid,cursor,focusTest);
            }
        }
        if(cursor.HasValue) {
            Thread.Sleep(45);
            if(Cursor.Position!=cursor.Value || WindowFromPoint(cursor.Value)!=target)
                throw new InvalidOperationException("click-target-moved");
        }
        CheckTarget(target,pid,cursor,focusTest);
        Stroke stroke = cursor.HasValue
            ? new Stroke {mouseFlags=2}
            : new Stroke {kind=1,scan=(ushort)MapVirtualKey(key,0),keyFlags=8};
        if(SendInput(1,new[]{stroke},40)!=1) throw new InvalidOperationException("input-refused");
        try {
            // Re-check during a walk and always release on a focus change.
            if(!cursor.HasValue && hold>80) {
                var elapsed=Stopwatch.StartNew();
                while(elapsed.ElapsedMilliseconds<hold) {
                    Thread.Sleep(Math.Min(32,Math.Max(1,hold-(int)elapsed.ElapsedMilliseconds)));
                    FocusGuard(target,pid);
                }
            } else Thread.Sleep(hold);
        }
        finally {
            if(cursor.HasValue) stroke.mouseFlags=4;
            else stroke.keyFlags|=2;
            if(SendInput(1,new[]{stroke},40)!=1) throw new InvalidOperationException("release-refused");
        }
    }
    static void Look(IntPtr target,int pid,int dx) {
        if(dx==0 || dx < -120 || dx > 120) throw new InvalidOperationException("invalid-relative-look");
        FocusGuard(target,pid);
        if(SendInput(1,new[]{new Stroke {mouseX=dx,mouseFlags=1}},40)!=1)
            throw new InvalidOperationException("look-refused");
        FocusGuard(target,pid);
    }
    static Bitmap PrintClient(IntPtr target,int width,int height) {
        var image=new Bitmap(width,height,System.Drawing.Imaging.PixelFormat.Format24bppRgb);
        try {
            using(var surface=Graphics.FromImage(image)) {
                var dc=surface.GetHdc();
                try {
                    if (!PrintWindow(target,dc,3)) throw new InvalidOperationException("window-capture-failed");
                } finally {surface.ReleaseHdc(dc);}
            }
            return image;
        } catch {image.Dispose();throw;}
    }
    static void SelfTest() {
        Guard();
        if (IsElevated() || Process.GetProcessesByName("StarRail").Length!=0)
            throw new InvalidOperationException("selftest-needs-standard-session-without-game");
        bool owner;
        using (var mutex=new Mutex(true,@"Local\RailLocal-Worker",out owner)) {
            if (!owner) throw new InvalidOperationException("already-running");
            RunSyntheticTest();
        }
    }
    static void RunSyntheticTest() {
        using(var window=new Form { Text="Star Rail · 子会话隔离自测", ClientSize=new Size(640,360),
            StartPosition=FormStartPosition.CenterScreen,BackColor=Color.DarkRed, KeyPreview=true,TopMost=true }) {
            int clicks=0, keys=0, walks=0, releases=0;
            window.KeyDown+=(s,e)=>{if(e.KeyCode==Keys.F4){keys++;window.BackColor=Color.Orange;}};
            window.KeyDown+=(s,e)=>{if(e.KeyCode==Keys.W) walks++;};
            window.KeyUp+=(s,e)=>{if(e.KeyCode==Keys.W) releases++;};
            window.MouseClick+=(s,e)=>{if(e.X>=305 && e.X<=335 && e.Y>=165 && e.Y<=195) {
                clicks++;window.BackColor=Color.Green;}};
            window.Show();
            window.Activate();
            bool requested=SetForegroundWindow(window.Handle);
            Action wait=()=>{
                for(int i=0;i<30;i++) { Application.DoEvents(); Thread.Sleep(10); }
            };
            wait();
            IntPtr target=window.Handle;
            if(Isolation.GetForegroundWindow()!=target) {
                DownUp(target,Isolation.Pid,0,window.PointToScreen(new Point(40,40)),65,true);
                wait();
            }
            Note("test-focus requested="+requested+" received="+(Isolation.GetForegroundWindow()==target));
            FocusGuard(target,Isolation.Pid);
            using(var image=PrintClient(target,640,360))
                if (image.GetPixel(10,10).ToArgb()!=Color.DarkRed.ToArgb()) throw new InvalidOperationException("capture-red");
            DownUp(target,Isolation.Pid,0x73,null,65);
            wait();
            using(var image=PrintClient(target,640,360))
                if(keys!=1 || image.GetPixel(10,10).ToArgb()!=Color.Orange.ToArgb())
                    throw new InvalidOperationException("F4-failed-"+keys);
            DownUp(target,Isolation.Pid,0,window.PointToScreen(new Point(320,180)),65);
            wait();
            using(var image=PrintClient(target,640,360))
                if(clicks!=1 || image.GetPixel(10,10).ToArgb()!=Color.Green.ToArgb())
                    throw new InvalidOperationException("click-failed-"+clicks);
            DownUp(target,Isolation.Pid,0x57,null,132);
            wait();
            if(walks!=1 || releases!=1) throw new InvalidOperationException("walk-release-failed");
            var before=Cursor.Position;
            Look(target,Isolation.Pid,24);
            wait();
            var after=Cursor.Position;
            if(after.X<=before.X || after.Y!=before.Y) throw new InvalidOperationException("look-failed");
            Note("selftest pass session="+child+" captures=3 keys="+keys+" clicks="+clicks+" walks="+walks+
                " releases="+releases+" relative-dx="+(after.X-before.X));
        }
    }
    [STAThread]
    public static int Main(string[] args) {
#if RAIL_SERVICE
        try {
            bool elevated=IsElevated();
            RailInstall.RequireParticipant(RailInstall.Worker,elevated);
            if(elevated && args.Length==1 && args[0]==RailInstall.Action)return BeginApprovedLaunch();
            if(!ServiceLaunch.Allowed(args,elevated))return 2;
        } catch(Exception error) { Fail(error);return 1; }
#endif
        if (args.Length>0 && (args[0]=="play" || (args[0]=="child" && args.Length>1 && args[1]=="play")) &&
            ProfileGuard.Current) return ProfileGuard.BlockedExit;
        try {
            Isolation.SetProcessDPIAware();
            if(args.Length==3 && args[0]=="prepare-game")
                return PrepareGame(int.Parse(args[1]),long.Parse(args[2]));
            if(args.Length==1 && args[0]=="prepared-test"){Dispatch("prepared-test");return 0;}
            if(args.Length==1 && Array.IndexOf(new[]{"selftest","play","replay","activate","inspect","closecisconotice","trial-play"},args[0])>=0) {Dispatch(args[0]);return 0;}
            if(args.Length==4 && args[0]=="resume-worker") {
                Dispatch(args[0],int.Parse(args[1]),int.Parse(args[2]),long.Parse(args[3]));
                return 0;
            }
            if(args.Length==5 && args[0]=="resume-worker" && int.Parse(args[4])>0) {
                Dispatch(args[0],int.Parse(args[1]),int.Parse(args[2]),long.Parse(args[3]),int.Parse(args[4]));
                return 0;
            }
            if((args.Length!=7 && (args.Length!=9 || (args[1]!="play" && args[1]!="resume-worker"))) || args[0]!="child") return 2;
            if(args[1]=="resume-worker" && args.Length!=9) return 2;
            parent=int.Parse(args[2]);child=int.Parse(args[3]);epoch=long.Parse(args[4]);
            hostPid=int.Parse(args[5]);hostStart=long.Parse(args[6]);
            Guard();
            Note("worker pid="+Isolation.Pid+" session="+Isolation.Id+" display="+Screen.PrimaryScreen.Bounds);
            if(args[1]=="selftest") SelfTest();
            else if(args[1]=="prepared-test")TestPreparedGame();
            else if(args[1]=="replay") Replay();
            else if(args[1]=="play" || args[1]=="trial-play" || args[1]=="prepared-play" || args[1]=="resume-worker") Play(args);
            else if(args[1]=="activate" || args[1]=="inspect") ActivateGame(args[1]=="inspect");
            else if(args[1]=="closecisconotice") ActivateGame(false,true);
            else return 2;
            return 0;
        } catch(Exception e){ Fail(e);return 1; }
    }
}
}
