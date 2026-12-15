using System;
using System.IO;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Security.Principal;
using System.ComponentModel;
using System.Drawing;
using System.Threading;
using System.Windows.Forms;
using System.Text.RegularExpressions;

namespace RailLocal {
internal static partial class Worker {
    static readonly string Dir=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                                            "StarRailNative","active");
    static readonly string Exe=Application.ExecutablePath;
    static int parent, child, hostPid;
    static long epoch, hostStart;
    static void Note(string line) {
        Isolation.AppendLog(Path.Combine(Dir,"worker.log"), DateTime.UtcNow.ToString("o")+" "+line+"\r\n");
    }
    static void Fail(Exception e) {
        Note("error "+e.GetType().Name+" "+e.HResult.ToString("x8")+" "+
              (e is Win32Exception ? ("win32-"+((Win32Exception)e).NativeErrorCode+" "):"")+
              (e is InvalidOperationException || e is Microsoft.CSharp.RuntimeBinder.RuntimeBinderException ?
                  e.Message : new StackTrace(e).GetFrame(0).GetMethod().Name));
    }
    static void MatchHost() {
        Isolation.CheckPair(parent,child,epoch);
        using(var host=Process.GetProcessById(hostPid)) {
            if (host.StartTime.ToUniversalTime().ToFileTimeUtc()!=hostStart || host.SessionId!=parent ||
                host.ProcessName!="RailHost" || host.HasExited) throw new InvalidOperationException("stale-host");
        }
    }
    static void Guard() {
        if(File.Exists(Path.Combine(Dir,"manual.flag"))) throw new InvalidOperationException("manual-mode");
        if (Isolation.Id!=child || child==Isolation.ConsoleId())
            throw new InvalidOperationException("not-in-child-session");
        MatchHost();
    }
    static void Dispatch(string operation) {
        Isolation.CheckParent();
        var ready=Regex.Match(File.ReadAllText(Path.Combine(Dir,"host.log")),
            @"ready parent=(\d+) child=(\d+) epoch=(\d+) pid=(\d+)");
        if (!ready.Success) throw new InvalidOperationException("no-session");
        parent=int.Parse(ready.Groups[1].Value);
        child=int.Parse(ready.Groups[2].Value);
        epoch=long.Parse(ready.Groups[3].Value);
        hostPid=int.Parse(ready.Groups[4].Value);
        hostStart=Process.GetProcessById(hostPid).StartTime.ToUniversalTime().ToFileTimeUtc();
        if (Isolation.Id!=parent) throw new InvalidOperationException("not-the-controller");
        MatchHost();
        bool play=operation=="play";
        if (!play && (operation=="replay" || operation=="selftest") &&
            Process.GetProcessesByName("StarRail").Length!=0) throw new InvalidOperationException("game-running");
        if(play) {
            if(!IsElevated()) throw new InvalidOperationException("windows-consent-required");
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
        action.Arguments=String.Format("child {0} {1} {2} {3} {4} {5}",operation,parent,child,epoch,hostPid,hostStart);
        var registered=root.RegisterTaskDefinition(name,def,2,Isolation.Sid,null,3,null);
        try {
            MatchHost();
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
            Process.GetProcessById(actual).SessionId!=child)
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
                if(pid!=Isolation.Pid || i>=5) throw new Win32Exception();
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
        try {
            Isolation.SetProcessDPIAware();
            if(args.Length==1 && Array.IndexOf(new[]{"selftest","play","replay","activate","inspect"},args[0])>=0) {Dispatch(args[0]);return 0;}
            if(args.Length!=7 || args[0]!="child") return 2;
            parent=int.Parse(args[2]);child=int.Parse(args[3]);epoch=long.Parse(args[4]);
            hostPid=int.Parse(args[5]);hostStart=long.Parse(args[6]);
            Guard();
            Note("worker pid="+Isolation.Pid+" session="+Isolation.Id+" display="+Screen.PrimaryScreen.Bounds);
            if(args[1]=="selftest") SelfTest();
            else if(args[1]=="replay") Replay();
            else if(args[1]=="play") Play(args);
            else if(args[1]=="activate" || args[1]=="inspect") ActivateGame(args[1]=="inspect");
            else return 2;
            return 0;
        } catch(Exception e){ Fail(e);return 1; }
    }
}
}
