// A one-way local monitor for a verified child desktop. No keyboard, mouse,
// clipboard, network endpoint, game tickets, recording or elevated code.
using System;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Globalization;
using System.IO;
using System.IO.Pipes;
using System.Linq;
using System.Runtime.InteropServices;
using System.Security.AccessControl;
using System.Security.Principal;
using System.Text;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Win32.SafeHandles;

namespace RailLocal {
internal static class LivePreview {
    internal const int W=1280,H=720,Rate=30,Bytes=W*H*4;
    static readonly string Profile=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"StarRailNative");
    static readonly string Active=Path.Combine(Profile,"active");
    static readonly string Switch=Path.Combine(Profile,"live-preview.v1");
    static readonly string Image=Application.ExecutablePath;
    static readonly StringComparison Same=StringComparison.OrdinalIgnoreCase;
    static int parent,child,host;
    static long birth,epoch;
    static Process owner;
    internal static volatile bool Done;
    internal static void Check(bool ok) { if(!ok)throw new InvalidOperationException("unverified-preview"); }
    internal static void Log(string info) {
        try { Isolation.AppendLog(Path.Combine(Active,"preview.log"),DateTime.UtcNow.ToString("o")+" host="+host+" "+info+"\r\n"); }
        catch(IOException) {} catch(UnauthorizedAccessException) {}
    }
    static bool Enabled() {
        return File.Exists(Switch) && (File.GetAttributes(Switch)&FileAttributes.ReparsePoint)==0 &&
            File.ReadAllText(Switch)=="720p30";
    }
    [DllImport("kernel32.dll")] static extern bool GetNamedPipeServerProcessId(SafePipeHandle pipe,out int pid);
    [DllImport("kernel32.dll")] static extern bool GetNamedPipeClientProcessId(SafePipeHandle pipe,out int pid);
    [DllImport("user32.dll")] static extern IntPtr OpenInputDesktop(uint flags,bool inherit,uint access);
    [DllImport("user32.dll")] static extern bool CloseDesktop(IntPtr desktop);
    [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern bool GetUserObjectInformationW(IntPtr obj,int kind,StringBuilder value,int length,out int need);
    [DllImport("user32.dll")] static extern IntPtr GetDC(IntPtr window);
    [DllImport("user32.dll")] static extern int ReleaseDC(IntPtr window,IntPtr dc);
    [DllImport("gdi32.dll")] static extern int SetStretchBltMode(IntPtr dc,int mode);
    [DllImport("gdi32.dll")] static extern bool StretchBlt(IntPtr dest,int x,int y,int width,int height,
        IntPtr source,int left,int top,int sw,int sh,int raster);
    [DllImport("user32.dll")] static extern IntPtr GetProcessWindowStation();
    [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
    [DllImport("user32.dll")] static extern IntPtr GetThreadDesktop(uint id);
    static bool Named(IntPtr handle,string expected) {
        int needed;
        var name=new StringBuilder(64);
        return handle!=IntPtr.Zero && GetUserObjectInformationW(handle,2,name,128,out needed) &&
            String.Equals(name.ToString(),expected,Same);
    }
    static bool Ordinary() {
        if(child<1 || Isolation.Id!=child || child==parent || Isolation.ConsoleId()!=parent ||
            !Named(GetThreadDesktop(GetCurrentThreadId()),"Default") ||
            !Named(GetProcessWindowStation(),"WinSta0"))return false;
        IntPtr active=OpenInputDesktop(0,false,1);
        if(active==IntPtr.Zero)return false;
        try{return Named(active,"Default");}finally{CloseDesktop(active);}
    }
    static void VerifyHost() {
        Check(parent>0 && host>0 && birth>0 && Enabled() && !owner.HasExited &&
            owner.Id==host && owner.SessionId==parent && owner.ProcessName=="RailHost" &&
            owner.StartTime.ToFileTimeUtc()==birth && parent==Isolation.ConsoleId());
    }
    static bool HasChild() {
        VerifyHost();
        int id=Isolation.Child();
        if(id<=0 || id==parent)return false;
        try {
            if(!Isolation.Active(id) || !Isolation.IsOurs(id))return false;
            long stamp=Isolation.Epoch(id);
            string log=Path.Combine(Active,"host.log");
            if(!File.Exists(log))return false;
            var text=File.ReadAllText(log);
            var ready=Isolation.LatestReady(text);
            bool bound=ready.Success && ready.Groups[1].Value==parent.ToString() &&
                ready.Groups[2].Value==id.ToString() && ready.Groups[3].Value==stamp.ToString() &&
                ready.Groups[4].Value==host.ToString();
            // For a new login show the desktop as soon as the shell belongs
            // to the verified child. A reconnect needs its full ready receipt.
            if(!bound && (stamp<birth-20000000L || !text.Contains(" login-complete") ||
                !text.Contains(" child-shell-running pid=") || File.GetLastWriteTimeUtc(log).ToFileTimeUtc()<birth))return false;
            Isolation.CheckPair(parent,id,stamp);
            child=id; epoch=stamp;
            return true;
        }catch(IOException){return false;}catch(System.ComponentModel.Win32Exception){return false;}
    }
    static Process Peer(PipeStream pipe,bool server,int expected,int session) {
        int pid;
        bool ok=server ? GetNamedPipeClientProcessId(pipe.SafePipeHandle,out pid):
            GetNamedPipeServerProcessId(pipe.SafePipeHandle,out pid);
        Check(ok && pid>0 && (expected==0 || pid==expected));
        var p=Process.GetProcessById(pid);
        Check(p.SessionId==session && !p.HasExited && String.Equals(p.MainModule.FileName,Image,Same));
        return p;
    }
    static string Channel(int viewer) {
        return "StarRail.Preview.v1."+Isolation.Sid+"."+host+"."+birth+"."+viewer;
    }
    static void Dispatch(int viewer) {
        VerifyHost();
        Isolation.CheckPair(parent,child,epoch);
        dynamic scheduler=Activator.CreateInstance(Type.GetTypeFromProgID("Schedule.Service",true));
        scheduler.Connect();
        dynamic root=scheduler.GetFolder(@"\");
        string name="RailLocal-Preview-"+Guid.NewGuid().ToString("N");
        dynamic def=scheduler.NewTask(0);
        def.Principal.UserId=Isolation.Sid;
        def.Principal.LogonType=3;
        def.Principal.RunLevel=0;
        def.Settings.DisallowStartIfOnBatteries=false;
        def.Settings.StopIfGoingOnBatteries=false;
        def.Settings.AllowDemandStart=true;
        def.Settings.ExecutionTimeLimit="PT0S";
        dynamic action=def.Actions.Create(0);
        action.Path=Image;
        action.WorkingDirectory=Path.GetDirectoryName(Image);
        action.Arguments=String.Format(CultureInfo.InvariantCulture,"source {0} {1} {2} {3} {4} {5}",parent,host,birth,child,epoch,viewer);
        var registered=root.RegisterTaskDefinition(name,def,2,Isolation.Sid,null,3,null);
        try {
            Isolation.CheckPair(parent,child,epoch);
            var instance=registered.RunEx(null,4,child,"");
            for(int i=0;i<60 && instance.State==2;i++){Thread.Sleep(100);instance.Refresh();}
        }finally{root.DeleteTask(name,0);}
    }
    static void Receive(PreviewWindow window) {
        try {
            while(!Done && !HasChild())Thread.Sleep(300);
            if(Done)return;
            var acl=new PipeSecurity();
            acl.SetAccessRuleProtection(true,false);
            acl.AddAccessRule(new PipeAccessRule(new SecurityIdentifier(WellKnownSidType.NetworkSid,null),
                PipeAccessRights.FullControl,AccessControlType.Deny));
            acl.AddAccessRule(new PipeAccessRule(WindowsIdentity.GetCurrent().User,PipeAccessRights.ReadWrite,AccessControlType.Allow));
            using(var pipe=new NamedPipeServerStream(Channel(Isolation.Pid),PipeDirection.In,1,PipeTransmissionMode.Byte,
                PipeOptions.Asynchronous,262144,0,acl)) {
                // A user can close the preview while the temporary action is
                // being registered. Keep that short finally block alive.
                Thread.CurrentThread.IsBackground=false;
                try { if(!Done)Dispatch(Isolation.Pid); }
                finally { Thread.CurrentThread.IsBackground=true; }
                if(Done)return;
                Check(pipe.WaitForConnectionAsync().Wait(15000));
                using(var peer=Peer(pipe,true,0,child)) {
                    VerifyHost();
                    Isolation.CheckPair(parent,child,epoch);
                    Log("source-ready session="+child+" epoch="+epoch+" source="+peer.Id);
                    var buffer=new byte[Bytes];
                    var timer=Stopwatch.StartNew();
                    while(!Done && !owner.HasExited && !peer.HasExited) {
                        if(timer.ElapsedMilliseconds>=750) {
                            VerifyHost(); Isolation.CheckPair(parent,child,epoch);timer.Restart();
                        }
                        int pos=0;
                        while(pos<Bytes) {
                            int count=pipe.Read(buffer,pos,Bytes-pos);
                            if(count<=0)return;
                            pos+=count;
                        }
                        if(!Done)window.Present(buffer);
                    }
                }
            }
        }catch(Exception e) {
            if(!Done && !owner.HasExited)Log("stream-ended "+e.GetType().Name+" "+e.HResult.ToString("x8"));
        }finally {Done=true;}
    }
    static void Source(int viewer) {
        VerifyHost();
        Check(child>0 && Isolation.Id==child && Isolation.Id!=Isolation.ConsoleId());
        Isolation.CheckPair(parent,child,epoch);
        using(var pipe=new NamedPipeClientStream(".",Channel(viewer),PipeDirection.Out,
                PipeOptions.None,TokenImpersonationLevel.Identification)) {
            pipe.Connect(8000);
            using(var peer=Peer(pipe,false,viewer,parent))
            using(var image=new Bitmap(W,H,PixelFormat.Format32bppRgb))
            using(var surface=Graphics.FromImage(image)) {
                var bytes=new byte[Bytes];
                var screen=Screen.PrimaryScreen.Bounds;
                Check(Screen.AllScreens.Length==1 && screen.Width==1920 && screen.Height==1080);
                var watch=Stopwatch.StartNew();
                long next=0,checkAt=0,period=Stopwatch.Frequency/Rate;
                while(!peer.HasExited && !owner.HasExited) {
                    long remaining=next-watch.ElapsedTicks;
                    if(remaining>0) {
                        Thread.Sleep(Math.Max(1,(int)(remaining*1000/Stopwatch.Frequency)));
                        continue;
                    }
                    next=Math.Max(next+period,watch.ElapsedTicks+period/3);
                    if(watch.ElapsedTicks>=checkAt) {
                        VerifyHost(); Isolation.CheckPair(parent,child,epoch);
                        checkAt=watch.ElapsedTicks+Stopwatch.Frequency/2;
                    }
                    if(!Ordinary()) {
                        Array.Clear(bytes,0,bytes.Length);
                        pipe.Write(bytes,0,bytes.Length);
                        Thread.Sleep(300);continue;
                    }
                    IntPtr source=GetDC(IntPtr.Zero);
                    Check(source!=IntPtr.Zero);
                    try {
                        IntPtr dc=surface.GetHdc();
                        try {
                            SetStretchBltMode(dc,3);
                            Check(StretchBlt(dc,0,0,W,H,source,screen.Left,screen.Top,screen.Width,screen.Height,0x00CC0020));
                        } finally {surface.ReleaseHdc(dc);}
                    } finally {ReleaseDC(IntPtr.Zero,source);}
                    var bits=image.LockBits(new Rectangle(0,0,W,H),ImageLockMode.ReadOnly,PixelFormat.Format32bppRgb);
                    try {
                        Check(bits.Stride==W*4);
                        Marshal.Copy(bits.Scan0,bytes,0,Bytes);
                    }finally{image.UnlockBits(bits);}
                    if(!Ordinary() || peer.HasExited || owner.HasExited)return;
                    pipe.Write(bytes,0,bytes.Length);
                }
            }
        }
    }
    [STAThread]
    static int Main(string[] args) {
        try {
            Check(!new WindowsPrincipal(WindowsIdentity.GetCurrent()).IsInRole(WindowsBuiltInRole.Administrator));
            Check((args.Length==4 && args[0]=="view") || (args.Length==7 && args[0]=="source"));
            Isolation.SetProcessDPIAware();
            parent=int.Parse(args[1]);host=int.Parse(args[2]);birth=long.Parse(args[3]);
            owner=Process.GetProcessById(host);
            VerifyHost();
            if(args[0]=="source") {
                child=int.Parse(args[4]);epoch=long.Parse(args[5]);
                Source(int.Parse(args[6]));return 0;
            }
            Isolation.CheckParent();
            Check(Isolation.Id==parent);
            bool fresh;
            using(var guard=new Mutex(true,@"Local\StarRail.LivePreview."+host,out fresh)) {
                if(!fresh)return 0;
                Application.EnableVisualStyles();
                using(var window=new PreviewWindow(owner)) {
                    var pump=new Thread(()=>Receive(window)){IsBackground=true,Name="Local preview"};
                    window.Shown+=(s,e)=>pump.Start();
                    Log("viewer-open id="+Isolation.Pid+" size=1280x720 target=30");
                    Application.Run(window);
                    Done=true;
                    Log("viewer-closed frames="+window.Count);
                }
            }
            return 0;
        }catch(Exception e) {
            if(host>0)Log("preview-stopped "+e.GetType().Name+" "+e.HResult.ToString("x8"));
            return 1;
        }
    }
}

internal sealed class PreviewWindow:Form {
    readonly Process owner;
    readonly Bitmap image=new Bitmap(LivePreview.W,LivePreview.H,PixelFormat.Format32bppRgb);
    readonly object sync=new object();
    readonly System.Windows.Forms.Timer clock=new System.Windows.Forms.Timer();
    readonly Stopwatch stats=Stopwatch.StartNew();
    long last;
    int count,changes,old,oldChanges,stamp,queued,painted,oldPainted,paintErrors;
    bool disposed;
    internal int Count {get{return count;}}
    bool Stale {get{return Stopwatch.GetTimestamp()-Interlocked.Read(ref last)>Stopwatch.Frequency*12/10;}}
    protected override bool ShowWithoutActivation {get{return true;}}
    protected override CreateParams CreateParams {
        get {var p=base.CreateParams;p.ExStyle|=0x08000000|0x00040000;return p;}
    }
    internal PreviewWindow(Process process) {
        owner=process;
        Text="星轨助手   ·   正在连接分身";
        StartPosition=FormStartPosition.Manual;
        BackColor=Color.FromArgb(17,21,33);
        MinimumSize=new Size(432,285);
        var area=Screen.PrimaryScreen.WorkingArea;
        int width=Math.Min(1280,Math.Min(area.Width-48,(area.Height-100)*16/9));
        ClientSize=new Size(width,width*9/16);
        Location=new Point(area.Right-Width-16,area.Top+16);
        DoubleBuffered=true;
        ResizeRedraw=true;
        clock.Interval=250;
        clock.Tick+=(s,e)=>{
            if(LivePreview.Done || owner.HasExited){Close();return;}
            if(Stale)Invalidate();
            if(stats.ElapsedMilliseconds>=2000) {
                double seconds=stats.Elapsed.TotalSeconds;
                int received=count-old,displayed=painted-oldPainted,changed=changes-oldChanges;
                old=count; oldChanges=changes;oldPainted=painted;
                stats.Restart();
                string hz=(received/seconds).ToString("0.0",CultureInfo.InvariantCulture);
                Text="星轨助手   ·   分身实时预览   |   720p   ·   "+(received==0?"等待画面":hz+" fps")+"   |   只读";
                if(received>0)LivePreview.Log("received="+received+" drawn="+displayed+" changed="+changed+
                    " seconds="+seconds.ToString("0.000",CultureInfo.InvariantCulture)+" fps="+hz);
            }
        };
        clock.Start();
    }
    internal void Present(byte[] frame) {
        int digest=17;
        for(int i=4016;i<frame.Length-4;i+=15524)digest=unchecked(digest*31+BitConverter.ToInt32(frame,i));
        lock(sync) {
            if(LivePreview.Done || disposed)return;
            var bits=image.LockBits(new Rectangle(0,0,LivePreview.W,LivePreview.H),ImageLockMode.WriteOnly,PixelFormat.Format32bppRgb);
            try{Marshal.Copy(frame,0,bits.Scan0,frame.Length);}finally{image.UnlockBits(bits);}
            if(digest!=stamp){changes++;stamp=digest;}
            count++;
            Interlocked.Exchange(ref last,Stopwatch.GetTimestamp());
        }
        if(Interlocked.Exchange(ref queued,1)==0) {
            if(LivePreview.Done || disposed || !IsHandleCreated || IsDisposed) {
                Interlocked.Exchange(ref queued,0);
                return;
            }
            try {
                BeginInvoke(new Action(()=>{Interlocked.Exchange(ref queued,0);if(!IsDisposed)Invalidate();}));
            }catch(InvalidOperationException){Interlocked.Exchange(ref queued,0);}
        }
    }
    protected override void OnPaint(PaintEventArgs e) {
        if(ClientSize.Width<=0 || ClientSize.Height<=0)return;
        var g=e.Graphics;
        g.Clear(BackColor);
        if(count==0 || Stale) {
            TextRenderer.DrawText(g,count==0?"正在连接分身…":"等待分身画面…",Font,ClientRectangle,Color.White,
                TextFormatFlags.HorizontalCenter|TextFormatFlags.VerticalCenter);
            return;
        }
        float scale=Math.Min(ClientSize.Width/(float)LivePreview.W,ClientSize.Height/(float)LivePreview.H);
        int w=(int)(scale*LivePreview.W),h=(int)(scale*LivePreview.H);
        if(w<=0 || h<=0)return;
        g.CompositingMode=CompositingMode.SourceCopy;
        g.InterpolationMode=InterpolationMode.Low;
        lock(sync) {
            if(disposed || LivePreview.Done)return;
            try {
                if(w==LivePreview.W && h==LivePreview.H)g.DrawImageUnscaled(image,(ClientSize.Width-w)/2,(ClientSize.Height-h)/2);
                else g.DrawImage(image,(ClientSize.Width-w)/2,(ClientSize.Height-h)/2,w,h);
                painted++;
            }catch(Exception ex) {
                if(paintErrors<5){paintErrors++;LivePreview.Log("paint-error "+ex.GetType().Name+" "+ex.HResult.ToString("x8"));}
            }
        }
    }
    protected override void Dispose(bool disposing) {
        if(disposing) {
            LivePreview.Done=true;clock.Dispose();
            lock(sync){disposed=true;image.Dispose();}
        }
        base.Dispose(disposing);
    }
}
}
