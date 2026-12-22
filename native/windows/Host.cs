using System;
using System.IO;
using System.Diagnostics;
using System.Drawing;
using System.ComponentModel;
using System.Runtime.InteropServices;
using System.Threading;
using System.Windows.Forms;
using System.Globalization;
using System.Linq;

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
    static string LogPath = Path.Combine(Dir,"host.log");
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
    readonly UserStartupPause apps = new UserStartupPause(new WindowsUserStartup(), Dir, Note);
    readonly AccountStartupPause account = new AccountStartupPause(new CurrentUserSignIn(),Dir,Note);
    readonly VendorSession vendors = new VendorSession(Dir,Note);
    string vendorMode;
    bool allUserStartup;
    readonly SessionMarkers markers = new SessionMarkers(Dir,new ExplorerMarkers(),Isolation.LoggedOff,Note);
    bool logoffRequested;
    string selectedApps;
    bool trial;
    string trialFile;
#if RAIL_SERVICE
    readonly DesktopRelay relay=new DesktopRelay();
#endif
    bool StartupPaused { get { return account.Active || steam.Active || apps.Active || vendors.Active; } }
    void RestoreStartup() {
        try {
            if (account.Active) account.RestorePending();
            try { if (apps.Active) apps.RestorePending(); }
            finally { if (steam.Active) steam.RestorePending(); }
        } finally { if(vendors.Active)vendors.Restore(); }
    }
    int shellPid = -1;
    long nextShellCheck, nextMarkerCheck;
    string parentSteam;
    bool published;
    ReconnectTarget reconnect;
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
    void Start(bool pauseSteam,ReconnectTarget target=null) {
        if (vendors.Pending) throw new InvalidOperationException("vendor-startup-recovery-required");
        if (account.Pending) throw new InvalidOperationException("account-startup-recovery-required");
        if (!trial) ProfileGuard.RequireUnprotected();
        else if (allUserStartup) {
            ProfileGuard.RequireTrialProfile();
            if (target!=null || selectedApps!=null || pauseSteam || apps.Pending || markers.Pending ||
                File.Exists(Path.Combine(Dir,"steam-startup.pending")))
                throw new InvalidOperationException("pending-guarded-startup");
        } else {
            ProfileGuard.RequireTrialProfile();
            if (!pauseSteam || target!=null || UserStartupPause.SelectApps(selectedApps).Length!=9 ||
                File.Exists(Path.Combine(Dir,"steam-startup.pending")) || apps.Pending ||
                selectedApps.Split(',').Any(a=>apps.Preview(a)!=1))
                throw new InvalidOperationException("incomplete-trial-set");
        }
        reconnect=target;
        if (target!=null) {
            CheckReconnect(target);
            // A host from before marker tracking may have no receipt.
            // Preserve everything already present in that login.
            if (!markers.Pending) markers.BeforeConnect();
        }
        else StartNewChild(pauseSteam);
        if (!trial) ProfileGuard.RequireUnprotected();
        else {
            ProfileGuard.RequireTrialProfile();
            if (allUserStartup ? !account.VerifyPaused() : (!steam.VerifyPaused() || !apps.VerifyPaused(9)))
                throw new InvalidOperationException("trial-not-fully-paused");
            vendors.VerifyPaused();
        }
        control.Connect();
        Note(target==null ? "connecting" : "reconnecting child="+target.Child+" epoch="+target.Epoch+" game="+target.Game+" born="+target.Birth);
        timer.Interval=300;
        timer.Tick += (sender,e) => {
            try { TickHost(); }
            catch(Exception failure) { Report(failure); Finish(); }
        };
        timer.Start();
        Application.Run();
    }
    static void CheckReconnect(ReconnectTarget target) {
        if (File.Exists(Manual) || File.Exists(Path.Combine(Dir,"host.command")))
            throw new InvalidOperationException("manual-or-pending-command");
        if (Array.Exists(Process.GetProcessesByName("RailWorker"),p=>p.SessionId==target.Child))
            throw new InvalidOperationException("work-in-progress");
        target.VerifyGame();
        target.VerifySession(true);
    }
    void StartNewChild(bool pauseSteam) {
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
        if (apps.Pending) throw new InvalidOperationException("user-startup-recovery-required");
        if (markers.Pending && !markers.Complete(Isolation.Id))
            throw new InvalidOperationException("old-marker-session-still-running");
        markers.BeforeConnect();
        if (allUserStartup || pauseSteam || selectedApps!=null) SteamShellEvidence.CheckLog();
        if (vendorMode!=null) {
            if (!allUserStartup || !trial)throw new InvalidOperationException("vendor-guard-needs-protected-login");
            vendors.Begin(vendorMode=="vendor-batch",vendorMode=="vendor-game");
            life.Restart();
            // Consent can take time. Recheck the parent before touching its login entries.
            Isolation.CheckParent();
            ProfileGuard.RequireTrialProfile();
            if (Process.GetProcessesByName("StarRail").Length>0 || Isolation.Child()!=prior)
                throw new InvalidOperationException("desktop-changed-during-consent");
        }
        parentSteam=SteamIdentity(Isolation.Id);
        if (allUserStartup) account.Begin();
        else {
            steam.Begin(pauseSteam,parentSteam.Length>0);
            if (selectedApps!=null) apps.Begin(selectedApps);
        }
        started=DateTime.UtcNow.ToFileTimeUtc();
    }
    static string SteamIdentity(int session) {
        return String.Join(",",Process.GetProcessesByName("steam").Where(p=>p.SessionId==session)
            .OrderBy(p=>p.Id).Select(p=>p.Id+":"+p.StartTime.ToUniversalTime().Ticks));
    }
    void CaptureMarkers(int session,long birth) {
        markers.Bind(Isolation.Id,session,birth);
        markers.Capture();
        nextMarkerCheck=life.ElapsedMilliseconds+1000;
    }
    void TickHost() {
#if RAIL_SERVICE
        relay.Sync(Dir,trialFile,child);
#endif
        string commandFile=Path.Combine(Dir,"host.command");
        if(published && File.Exists(commandFile)) {
            string op=File.ReadAllText(commandFile).Trim();
            File.Delete(commandFile);
            if(op=="show") {
                if(Array.Exists(Process.GetProcessesByName("RailWorker"),p=>p.SessionId==child)) {
                    Note("stop-worker-first"); return;
                }
                vendors.CancelGame();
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
                vendors.CancelGame();
                // A marker conflict must not prevent closing the game desktop.
                try { CaptureMarkers(child,epoch); } catch (Exception e) { Report(e); }
                Isolation.CheckPair(Isolation.Id,child,epoch);
                if (!WTSLogoffSession(IntPtr.Zero,child,false)) throw new Win32Exception();
                logoffRequested=true;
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
            if (reconnect!=null) {
                reconnect.VerifySession(false);
                if (state==1 && Isolation.Active(candidate)) {
                    if (File.Exists(Manual)) throw new InvalidOperationException("manual-mode");
                    Isolation.CheckPair(reconnect.Parent,reconnect.Child,reconnect.Epoch);
                    reconnect.VerifyGame();
                    child=reconnect.Child; epoch=reconnect.Epoch;
                } else if (life.Elapsed.TotalSeconds>25) {
                    Note("reconnect-timeout"); Finish(); return;
                }
            } else if(state==1 && signedIn && candidate>0 && candidate!=Isolation.Id && Isolation.Active(candidate)) {
                long logged=Isolation.Epoch(candidate);
                if(logged<started-20000000L) throw new InvalidOperationException("preexisting-login");
                Isolation.CheckPair(Isolation.Id,candidate,logged);
                File.Delete(Manual);
                child=candidate;epoch=logged;
            } else if (life.Elapsed.TotalSeconds>120) {
                Note("connection-timeout");Finish();return;
            }
            if (child>0) CaptureMarkers(child,epoch);
        } else Isolation.CheckPair(Isolation.Id,child,epoch);
        if (child<=0) return;
        // With no startup pause, the binding can be published before
        // Explorer creates its keys. Cover a subsequent external logoff too.
        if (markers.WaitingForShell && life.Elapsed.TotalSeconds<600 && life.ElapsedMilliseconds>=nextMarkerCheck) {
            CaptureMarkers(child,epoch);
        }
        if (published) return;
        if (StartupPaused) {
            // Explorer can spend 30 s on each system startup notification.
            // Wait for the same balanced event sequence, never publish or
            // restore solely because a timer expired.
            if (life.Elapsed.TotalSeconds>(trial ? 600 : 115))
                throw new InvalidOperationException("child-shell-evidence-timeout");
            if (life.ElapsedMilliseconds<nextShellCheck) return;
            nextShellCheck=life.ElapsedMilliseconds+950;
            var shells=Process.GetProcessesByName("explorer").Where(p=>p.SessionId==child).ToArray();
            if (shells.Length!=1) return;
            var shell=shells[0];
            if (shellPid<0) { shellPid=shell.Id; Note("child-shell-running pid="+shellPid); }
            if (shell.Id!=shellPid || shell.StartTime.ToUniversalTime().ToFileTimeUtc()<started)
                throw new InvalidOperationException("child-shell-changed");
            if (SteamIdentity(Isolation.Id)!=parentSteam || SteamIdentity(child).Length>0)
                throw new InvalidOperationException("steam-process-changed");
            long complete=allUserStartup ? SteamShellEvidence.Completed(shell,account.WasLaunched)
                : SteamShellEvidence.Completed(shell,apps.WasLaunched);
            // No full startup pass followed this sign-in. Fail through
            // normal synchronous child logoff before restoring the profile.
            if (trial && complete < 0 && life.Elapsed.TotalSeconds>60)
                throw new InvalidOperationException("child-shell-run-missing");
            if (complete<=0) return;
            Note("child-shell-startup-complete pid="+shellPid+" record="+complete);
            vendors.VerifyPaused();
            if (trial && (allUserStartup ? !account.VerifyPaused() : (!steam.VerifyPaused() || !apps.VerifyPaused(9))))
                throw new InvalidOperationException("startup-selection-changed");
            RestoreStartup();
            if (SteamIdentity(Isolation.Id)!=parentSteam || SteamIdentity(child).Length>0)
                throw new InvalidOperationException("steam-process-changed");
            Note("steam-processes-verified parent="+(parentSteam.Length>0 ? "unchanged" : "absent")+" child=absent");
            if (trial) {
                if (vendors.Pending || account.Pending || apps.Pending || File.Exists(Path.Combine(Dir,"steam-startup.pending")) ||
                    (allUserStartup ? !account.Restored : (selectedApps.Split(',').Any(a=>apps.Preview(a)!=1) ||
                    !new WindowsSteamStartup().Approval().SequenceEqual(new byte[]{2,0,0,0,0,0,0,0,0,0,0,0}))))
                    throw new InvalidOperationException("trial-restore-check");
                string name=ProfileGuard.TrialPath(Dir,Isolation.Pid,epoch);
                using(var file=new FileStream(name,FileMode.CreateNew,FileAccess.Write,FileShare.None)) {
                    trialFile=name;
                    if (allUserStartup) {
                        bool prepared=vendorMode=="vendor-game";
                        if(prepared && vendors.PreparedPid<=0)throw new InvalidOperationException("missing-game-launcher");
                        file.WriteByte(prepared?(byte)0x42:(byte)0x41); file.WriteByte(1);
                        file.Write(BitConverter.GetBytes(account.Count),0,4);
                        if(prepared)file.Write(BitConverter.GetBytes(vendors.PreparedPid),0,4);
                    } else file.WriteByte(10);
                    file.Flush(true);
                }
                Note(allUserStartup ? "account-startup verified count="+account.Count : "trial-verified count=10");
                if(vendorMode=="vendor-game")Note("game-prepared pid="+vendors.PreparedPid+" child="+child+" epoch="+epoch);
            }
        }
        Isolation.CheckPair(Isolation.Id,child,epoch);
        CaptureMarkers(child,epoch);
        var ready=String.Format("ready parent={0} child={1} epoch={2} pid={3}",Isolation.Id,child,epoch,Isolation.Pid);
        if (reconnect!=null) ready+=" game="+reconnect.Game+" born="+reconnect.Birth;
        Note(ready);
        published=true;
    }
    void Finish() {
        closing=true;
        timer.Stop();
        Application.ExitThread();
    }
    void Cleanup() {
        timer.Dispose();
#if RAIL_SERVICE
        relay.Sync(Dir,trialFile,child);
#endif
        if (trialFile!=null && File.Exists(trialFile)) File.Delete(trialFile);
        // Restoring while a pending logon can still launch startup entries
        // reintroduces the Steam race. On failure terminate only our new
        // child login, synchronously, before restoring the setting.
        if ((StartupPaused || vendorMode!=null) && !published && started>0) {
            int candidate=child>0 ? child : Isolation.Child();
            if (candidate>0 && candidate!=Isolation.Id) {
                try {
                    long logged=Isolation.Epoch(candidate);
                    if (logged<started-20000000L || !Isolation.IsOurs(candidate) || Isolation.Child()!=candidate ||
                        (child>0 && logged!=epoch) || Isolation.ConsoleId()==candidate)
                        throw new InvalidOperationException("unverified-failed-child");
                    try { CaptureMarkers(candidate,logged); } catch (Exception e) { Report(e); }
                    if (Isolation.Epoch(candidate)!=logged || Isolation.Child()!=candidate)
                        throw new InvalidOperationException("failed-child-changed");
                    if (!WTSLogoffSession(IntPtr.Zero,candidate,true)) throw new Win32Exception();
                    logoffRequested=true;
                    Note("unready-child-logged-off");
                } catch(Win32Exception e) {
                    if (e.NativeErrorCode!=2 || Array.Exists(Process.GetProcesses(),p=>p.SessionId==candidate)) throw;
                }
            } else if (signedIn || (control!=null && control.Connected!=0)) {
                try { if(control.Connected!=0) control.Disconnect(); } catch(Exception e) {Report(e);}
                throw new InvalidOperationException("pending-logon-steam-restore-deferred");
            }
        }
        try { if(control!=null && control.Connected!=0) control.Disconnect(); } catch(Exception e) {Report(e);}
        try { RestoreStartup(); }
        finally {
            if (logoffRequested && !markers.Bound)
                throw new InvalidOperationException("unverified-marker-owner");
            if (markers.Bound) {
                // End is asynchronous. Do not report success on the request
                // alone. A disconnected game can remain alive for reconnect.
                var wait=Stopwatch.StartNew();
                while (!markers.Complete(Isolation.Id,logoffRequested)) {
                    if (wait.ElapsedMilliseconds>=(logoffRequested ? 20000 : 2500)) {
                        Note("session-markers-deferred");
                        if (logoffRequested) throw new InvalidOperationException("child-logoff-unconfirmed");
                        break;
                    }
                    Thread.Sleep(150);
                }
            }
        }
        if (logoffRequested && child>0 && !markers.Bound && !markers.Pending)
            Note("end-verified child="+child+" epoch="+epoch);
        Note("host-exit");
    }
    [STAThread]
    public static int Main(string[] args) {
#if RAIL_SERVICE
        if(args.Length!=3 || args[0]!="connect-all-user" || args[1]!="startup-trial" || args[2]!="vendor-game")return 2;
        try {
            RailInstall.RequireParticipant(RailInstall.Host,false);
            if(File.Exists(Path.Combine(Dir,"pipe.json")))throw new InvalidOperationException("old-game-endpoint");
        } catch(Exception error) {Report(error);return 1;}
#endif
        if (args.Length==0) return 2;
        string vendor=null;
        if(args.Length==3 && args[0]=="connect-all-user" && args[1]=="startup-trial" &&
            (args[2]=="vendor-once" || args[2]=="vendor-batch" || args[2]=="vendor-game")){
            vendor=args[2]; args=args.Take(2).ToArray();
        }
        if(args.Length==1 && (args[0]=="vendor-stop" || args[0]=="vendor-check")) {
            try {return VendorSession.Idle(args[0]=="vendor-stop") ? 0:5;}
            catch {return 1;}
        }
        bool reattach=args[0]=="reconnect" || args[0]=="reconnect-check";
        bool dynamicTrial=args.Length==2 && args[0]=="connect-all-user" && args[1]=="startup-trial";
        bool fresh=dynamicTrial || args[0]=="connect" || args[0]=="connect-pause-steam";
        bool trial=dynamicTrial || (args.Length==3 && args[0]=="connect-pause-steam" && args[2]=="startup-trial");
        int child=0, game=0;
        long birth=0;
        if (reattach) {
            if (args.Length!=4 || !int.TryParse(args[1],out child) || !int.TryParse(args[2],out game) ||
                !long.TryParse(args[3],out birth) || child<1 || game<1 || birth<1) return 2;
        } else if (fresh && (args.Length==2 || trial)) {
            if(!dynamicTrial) {
                try { UserStartupPause.SelectApps(args[1]); } catch (InvalidOperationException) { return 2; }
            }
        } else if (args.Length!=1 || Array.IndexOf(new[]{"check","probe","connect","connect-pause-steam","restore-steam","restore-apps","restore-markers","confirm-vendors"},args[0])<0) return 2;
        // Before the mutex, ownership log, Steam guard and ActiveX login.
        if (ProfileGuard.OpensSession(args[0]) && ProfileGuard.Current && !trial) return ProfileGuard.BlockedExit;
        bool created;
        using(var mutex=new Mutex(true,@"Local\RailNative-Host",out created)) {
            if (!created) return 3;
            Directory.CreateDirectory(Dir);
            string ownershipLog=LogPath;
            if (args[0]=="reconnect-check") LogPath=Path.Combine(Dir,"reconnect-check.log");
            else if (!reattach && !fresh) LogPath=Path.Combine(Dir,"check.log");
            if (args[0]!="reconnect") File.WriteAllText(LogPath,"");
            try {
                if(args[0]=="confirm-vendors"){
                    if(Process.GetProcessesByName("RailVendorGuard").Any(p=>p.SessionId==Isolation.Id))
                        throw new InvalidOperationException("vendor-guard-still-active");
                    new VendorSession(Dir,Note).ConfirmPending(); return 0;
                }
                if (args[0]=="restore-markers") {
                    var pending=new SessionMarkers(Dir,new ExplorerMarkers(),Isolation.LoggedOff,Note);
                    if (!pending.Complete(Isolation.Id)) throw new InvalidOperationException("marker-session-still-running");
                    Note("restore-markers recovery-check-complete"); return 0;
                }
                if(args[0]=="restore-steam" || args[0]=="restore-apps") {
                    int pendingChild=Isolation.Child();
                    if (pendingChild>0 && Array.Exists(Process.GetProcesses(),p=>p.SessionId==pendingChild))
                        throw new InvalidOperationException("child-still-running-steam-restore-deferred");
                    if(args[0]=="restore-apps") {
                        new AccountStartupPause(new CurrentUserSignIn(),Dir,Note).RestorePending();
                        new UserStartupPause(new WindowsUserStartup(),Dir,Note).RestorePending();
                    }
                    else new SteamStartupPause(new WindowsSteamStartup(),Dir,Note).RestorePending();
                    Note(args[0]+" recovery-check-complete"); return 0;
                }
                if (!reattach && args[0]!="check" && args[0]!="probe") File.Delete(Path.Combine(Dir,"host.command"));
                Note(String.Format("check session={0} console={1} enabled={2} child={3} active={4} ours={5} epoch={6}",
                    Isolation.Id,Isolation.ConsoleId(),Isolation.Enabled(),Isolation.Child(),Isolation.Active(Isolation.Id),
                    Isolation.IsOurs(Isolation.Id),Isolation.Epoch(Isolation.Id)));
                Isolation.CheckParent();
                if (args[0]=="check") return 0;
                ReconnectTarget target=null;
                if (reattach) {
                    target=new ReconnectTarget(File.ReadAllText(ownershipLog),File.ReadAllText(Path.Combine(Dir,"worker.log")),child,game,birth);
                    CheckReconnect(target);
                    if (args[0]=="reconnect-check") {
                        Note("verified disconnected child="+target.Child+" epoch="+target.Epoch+" game="+target.Game+" born="+target.Birth);
                        return 0;
                    }
                }
                Isolation.SetProcessDPIAware();
                Application.OleRequired();
                using(var window=new Host()) {
                    try {
                        window.Prepare();
                        window.trial=trial;
                        window.allUserStartup=dynamicTrial;
                        window.vendorMode=vendor;
                        if (fresh && !dynamicTrial && args.Length>=2) window.selectedApps=args[1];
                        if(reattach || fresh) window.Start(args[0]=="connect-pause-steam",target);
                    } finally {
                        try {window.Cleanup();}
                        finally {window.vendors.CancelGame();}
                    }
                }
                return 0;
            } catch(Exception e) {Report(e);return 1;}
        }
    }
}
}
