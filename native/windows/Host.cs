using System;
using System.IO;
using System.Diagnostics;
using System.Drawing;
using System.ComponentModel;
using System.Runtime.InteropServices;
using System.Threading;
using System.Windows.Forms;
using System.Globalization;

namespace RailLocal {
[ComImport, Guid("302D8188-0052-4807-806A-362B628F9AC5"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface ExtendedRdp {
    void Set([MarshalAs(UnmanagedType.BStr)] string key, [MarshalAs(UnmanagedType.Struct)] ref object value);
    void Get([MarshalAs(UnmanagedType.BStr)] string key, [MarshalAs(UnmanagedType.Struct)] out object value);
}

sealed class Host : Form {
    const string Clsid = "{A0C63C30-F08D-4AB4-907C-34905D770C7D}";
    [DllImport("atl.dll")] static extern bool AtlAxWinInit();
    [DllImport("atl.dll", PreserveSig=false)]
    static extern void AtlAxGetControl(IntPtr hwnd,[MarshalAs(UnmanagedType.IUnknown)] out object control);
    [DllImport("user32.dll", CharSet=CharSet.Unicode,SetLastError=true)]
    static extern IntPtr CreateWindowEx(int ex, string cls, string label, uint style, int x, int y, int w, int h,
        IntPtr parent, IntPtr menu, IntPtr instance, IntPtr data);
    [DllImport("user32.dll")] static extern bool MoveWindow(IntPtr hwnd,int x,int y,int w,int h,bool paint);
    [DllImport("wtsapi32.dll",SetLastError=true)] static extern bool WTSLogoffSession(IntPtr server,int id,bool wait);
    static readonly string Dir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
        "StarRailNative","active");
    static readonly string LogPath = Path.Combine(Dir,"host.log");
    static readonly string Manual = Path.Combine(Dir,"manual.flag");
    static void Note(string text) {
        Isolation.AppendLog(LogPath,DateTime.UtcNow.ToString("o", CultureInfo.InvariantCulture)+" "+text+"\r\n");
    }
    static void Report(Exception e) {
        var msg = e is Win32Exception ? "win32-"+((Win32Exception)e).NativeErrorCode : e.GetType().Name;
        if (e is InvalidOperationException || e is Microsoft.CSharp.RuntimeBinder.RuntimeBinderException)
            msg += " "+e.Message;
        var frame = new StackTrace(e,true).GetFrame(0);
        Note("error "+msg+" "+e.HResult.ToString("X8")+" "+(frame==null?"":frame.GetMethod().Name));
    }

    dynamic control;
    IntPtr panel;
    bool connected, closing, signedIn;
    int disconnected = -1;
    int child = -1;
    long epoch, started;
    readonly SteamStartupPause steam = new SteamStartupPause(new WindowsSteamStartup(), Dir, Note);
    long shellReadyAt = -1;
    bool published;
    string last = "";
    readonly System.Windows.Forms.Timer timer = new System.Windows.Forms.Timer();
    readonly Stopwatch life = Stopwatch.StartNew();
    protected override bool ShowWithoutActivation { get { return true; } }
    internal Host() {
        Text = "Star Rail · 本地隔离会话（关闭此窗口可隐藏）";
        StartPosition=FormStartPosition.CenterScreen;
        ClientSize = new Size(960,540);
        FormClosing += (s,e) => { if (!closing && e.CloseReason==CloseReason.UserClosing) { e.Cancel=true; Hide(); } };
        Resize += (s,e) => { if (panel!=IntPtr.Zero && WindowState!=FormWindowState.Minimized)
            MoveWindow(panel,0,0,ClientSize.Width,ClientSize.Height,true); };
    }
    void Prepare() {
        if (!AtlAxWinInit()) throw new InvalidOperationException("no-atl");
        panel=CreateWindowEx(0,"AtlAxWin",Clsid,0x56000000,0,0,960,540,Handle,IntPtr.Zero,IntPtr.Zero,IntPtr.Zero);
        if (panel==IntPtr.Zero) throw new Win32Exception();
        object instance;
        AtlAxGetControl(panel,out instance);
        object yes = true, check;
        var extra = (ExtendedRdp)instance;
        extra.Set("ConnectToChildSession",ref yes);
        extra.Get("ConnectToChildSession",out check);
        if (!(check is bool) || !(bool)check) throw new InvalidOperationException("missing-child-flag");
        control=instance;
        Guid events = new Guid("336D5562-EFA8-482E-8CB3-C5C0FC7A7DB6");
        ComEventsHelper.Combine(instance, events, 3, new Action(() => { signedIn=true; Note("login-complete"); }));
        ComEventsHelper.Combine(instance, events, 4, new Action<int>(reason => {
            disconnected = reason; Note("rdp-disconnect="+reason);
        }));
        ComEventsHelper.Combine(instance, events, 10, new Action<int>(reason => {
            disconnected = reason; Note("rdp-error="+reason);
        }));
        control.Server="localhost";
        control.DesktopWidth=1920; control.DesktopHeight=1080;
        control.ColorDepth=32;
        dynamic settings=control.AdvancedSettings8;
        settings.GrabFocusOnConnect=false;
        settings.SmartSizing=true;
        settings.EnableAutoReconnect=false;
        settings.EnableCredSspSupport=true;
        settings.RedirectDrives=false;
        settings.RedirectClipboard=false;
        settings.RedirectPrinters=false;
        settings.RedirectPorts=false;
        settings.RedirectSmartCards=false;
        control.SecuredSettings2.AudioRedirectionMode=2;
        Note("configured local-only focus=false clipboard=false audio=off size=1920x1080");
    }
    void Start(bool pauseSteam) {
        int prior=Isolation.Child();
        if (prior!=-1) {
            // WTSGetChildSessionId can retain a deleted session ID after an interrupted sign-in.
            try { Isolation.Active(prior); throw new InvalidOperationException("child-already-exists"); }
            catch(Win32Exception e) {
                if(e.NativeErrorCode!=2 || Array.Exists(Process.GetProcesses(), p=>p.SessionId==prior)) throw;
                Note("stale-id="+prior);
            }
        }
        if (Process.GetProcessesByName("StarRail").Length>0) throw new InvalidOperationException("game-already-open");
        steam.Begin(pauseSteam,Array.Exists(Process.GetProcessesByName("steam"),p=>p.SessionId==Isolation.Id));
        started=DateTime.UtcNow.ToFileTimeUtc();
        control.Connect();
        Note("connecting");
        timer.Interval=300;
        timer.Tick += (sender,e) => {
            try { TickHost(); }
            catch(Exception failure) { Report(failure); Finish(); }
        };
        timer.Start();
        Application.Run();
    }
    void TickHost() {
        string commandFile=Path.Combine(Dir,"host.command");
        if(File.Exists(commandFile)) {
            string op=File.ReadAllText(commandFile).Trim();
            File.Delete(commandFile);
            if(op=="show") {
                if(Array.Exists(Process.GetProcessesByName("RailWorker"),p=>p.SessionId==child)) {
                    Note("stop-worker-first"); return;
                }
                File.WriteAllText(Manual,"manual");
                Show(); Note("visible-for-user");
            }
            if(op=="hide") {Hide(); File.Delete(Manual); Note("hidden");}
            if(op=="end" && child>0) {
                Isolation.CheckPair(Isolation.Id,child,epoch);
                if (Visible || File.Exists(Manual) ||
                    Array.Exists(Process.GetProcessesByName("RailWorker"),p=>p.SessionId==child) ||
                    Array.Exists(Process.GetProcessesByName("StarRail"),p=>p.SessionId==child)) {
                    Note("close-game-first"); return;
                }
                if (!WTSLogoffSession(IntPtr.Zero,child,false)) throw new Win32Exception();
                Note("end-requested");
                Finish();return;
            }
        }
        int state=control.Connected;
        string now=String.Format("connection={0} child={1}",state,Isolation.Child());
        if (now!=last) {Note(now);last=now;}
        if (state==1) connected=true;
        if (disconnected>=0 || (state==0 && (connected || life.Elapsed.TotalSeconds>6))) {
            Note("disconnected reason="+control.ExtendedDisconnectReason);Finish();return;
        }
        if(child<=0) {
            int candidate = Isolation.Child();
            if(state==1 && signedIn && candidate>0 && candidate!=Isolation.Id && Isolation.Active(candidate)) {
                long logged=Isolation.Epoch(candidate);
                if(logged<started-20000000L) throw new InvalidOperationException("preexisting-login");
                Isolation.CheckPair(Isolation.Id,candidate,logged);
                File.Delete(Manual);
                child=candidate;epoch=logged;
            } else if (life.Elapsed.TotalSeconds>120) {
                Note("connection-timeout");Finish();return;
            }
        } else Isolation.CheckPair(Isolation.Id,child,epoch);
        if (child<=0 || published) return;
        if (steam.Active) {
            // RDP login completes before Explorer processes delayed startup
            // entries. Keep the caller waiting until the setting is restored.
            if (life.Elapsed.TotalSeconds>120) throw new InvalidOperationException("child-shell-timeout");
            if (!Array.Exists(Process.GetProcessesByName("explorer"), p=>p.SessionId==child)) {
                shellReadyAt=-1;
                return;
            }
            if (shellReadyAt<0) {shellReadyAt=life.ElapsedMilliseconds; Note("child-shell-running");}
            if (life.ElapsedMilliseconds-shellReadyAt<20000) return;
            steam.RestorePending();
            if (Array.Exists(Process.GetProcessesByName("steam"),p=>p.SessionId==child))
                Note("unexpected-steam-in-child");
        }
        Note(String.Format("ready parent={0} child={1} epoch={2} pid={3}",
                         Isolation.Id,child,epoch,Isolation.Pid));
        published=true;
    }
    void Finish() {
        closing=true;
        timer.Stop();
        Application.ExitThread();
    }
    void Cleanup() {
        timer.Dispose();
        try { if(control!=null && control.Connected!=0) control.Disconnect(); } catch(Exception e) {Report(e);}
        if (steam.Active) steam.RestorePending();
        Note("host-exit");
    }
    [STAThread]
    public static int Main(string[] args) {
        if (args.Length!=1 || Array.IndexOf(new[]{"check","probe","connect","connect-pause-steam","restore-steam"},args[0])<0) return 2;
        bool created;
        using(var mutex=new Mutex(true,@"Local\RailNative-Host",out created)) {
            if (!created) return 3;
            Directory.CreateDirectory(Dir);
            File.WriteAllText(LogPath,"");
            try {
                if(args[0]=="restore-steam") {
                    new SteamStartupPause(new WindowsSteamStartup(),Dir,Note).RestorePending();
                    Note("steam-startup recovery-check-complete"); return 0;
                }
                File.Delete(Path.Combine(Dir,"host.command"));
                Note(String.Format("check session={0} console={1} enabled={2} child={3} active={4} ours={5} epoch={6}",
                    Isolation.Id,Isolation.ConsoleId(),Isolation.Enabled(),Isolation.Child(),Isolation.Active(Isolation.Id),
                    Isolation.IsOurs(Isolation.Id),Isolation.Epoch(Isolation.Id)));
                Isolation.CheckParent();
                if (args[0]=="check") return 0;
                Isolation.SetProcessDPIAware();
                Application.OleRequired();
                using(var window=new Host()) {
                    try {
                        window.Prepare();
                        if(args[0]=="connect" || args[0]=="connect-pause-steam") window.Start(args[0]=="connect-pause-steam");
                    } finally {window.Cleanup();}
                }
                return 0;
            } catch(Exception e) {Report(e);return 1;}
        }
    }
}
}
