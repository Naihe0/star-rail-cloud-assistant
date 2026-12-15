// Only the worker running inside our verified child session can open or control the game.
using System;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;
using System.Security.Cryptography.X509Certificates;
using System.Security.Principal;
using System.Text;
using System.Threading;
using System.Windows.Forms;
using System.Web.Script.Serialization;

namespace RailLocal {
internal static partial class Worker {
    [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(Point point);
    [DllImport("user32.dll")] static extern bool GetClientRect(IntPtr hwnd, out Rectangle rect);
    [DllImport("user32.dll")] static extern bool ClientToScreen(IntPtr hwnd, ref Point point);
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr hwnd);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr hwnd);
    [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern int GetClassNameW(IntPtr hwnd,StringBuilder text,int count);
    [DllImport("wintrust.dll",ExactSpelling=true)]
    static extern int WinVerifyTrust(IntPtr window,ref Guid action,ref Trust trust);
    [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)]
    struct SignedFile {
        public int length;
        [MarshalAs(UnmanagedType.LPWStr)] public string path;
        public IntPtr file, subject;
    }
    [StructLayout(LayoutKind.Sequential)]
    struct Trust {
        public int length;
        public IntPtr data, client;
        public uint ui, revocation, choice;
        public IntPtr file;
        public uint state;
        public IntPtr saved, url;
        public uint flags, context;
        public IntPtr signature;
    }
    static string ApprovedFile() {
        string path=File.ReadAllText(Path.Combine(Dir,"game-path.txt")).Trim();
        if (path.Length<4 || path[1]!=':' || path[2]!='\\' || !Path.GetFileName(path).Equals(
                "StarRail.exe",StringComparison.OrdinalIgnoreCase) || !File.Exists(path) ||
                new DriveInfo(Path.GetPathRoot(path)).DriveType!=DriveType.Fixed)
            throw new InvalidOperationException("select-local-StarRail.exe");
        path=Path.GetFullPath(path);
        var file=new SignedFile {length=Marshal.SizeOf(typeof(SignedFile)),path=path};
        var raw=Marshal.AllocHGlobal(file.length);
        Marshal.StructureToPtr(file,raw,false);
        try {
            var action=new Guid("00AAC56B-CD44-11D0-8CC2-00C04FC295EE");
            var trust=new Trust {length=Marshal.SizeOf(typeof(Trust)),ui=2,choice=1,file=raw,flags=0x1000};
            if(WinVerifyTrust(new IntPtr(-1),ref action,ref trust)!=0)
                throw new InvalidOperationException("unknown-game-signature");
        } finally { Marshal.DestroyStructure(raw,typeof(SignedFile));Marshal.FreeHGlobal(raw); }
        using(var certificate=new X509Certificate2(X509Certificate.CreateFromSignedFile(path))) {
            string name=certificate.GetNameInfo(X509NameType.SimpleName,false);
            if(name!="miHoYo Co.,Ltd." && name!="COGNOSPHERE PTE. LTD." && name!="miHoYo Co., Ltd.")
                throw new InvalidOperationException("unexpected-publisher");
        }
        return path;
    }

    static bool IsElevated() {
        return new WindowsPrincipal(WindowsIdentity.GetCurrent()).IsInRole(WindowsBuiltInRole.Administrator);
    }
    static Process game;
    static string gamePath;
    static long startStamp;
    delegate bool WindowVisitor(IntPtr window,IntPtr state);
    [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr root,WindowVisitor visit,IntPtr state);
    [DllImport("user32.dll")] static extern bool EnumWindows(WindowVisitor visit,IntPtr state);
    // One explicit activation request. Never click through a dialog or use
    // keyboard input to change focus. The main worker still verifies each frame.
    static void ActivateGame(bool inspect) {
        Guard();
        var link=Json.Deserialize<System.Collections.Generic.Dictionary<string,object>>(
            File.ReadAllText(Path.Combine(Dir,"pipe.json")));
        if((int)link["parent"]!=parent || (int)link["session"]!=child ||
            (string)link["epoch"]!=epoch.ToString() || (bool)link["replay"] || !RegularDesktop())
            throw new InvalidOperationException("wrong-endpoint");
        using(var process=Process.GetProcessById((int)link["pid"])) {
            if(process.SessionId!=child || process.ProcessName!="StarRail")
                throw new InvalidOperationException("wrong-game");
            var hwnd=process.MainWindowHandle;
            var name=new StringBuilder(128);
            GetClassNameW(hwnd,name,128);
            int pid,other;
            if(hwnd==IntPtr.Zero || !IsWindowVisible(hwnd) || IsIconic(hwnd) || name.ToString()!="UnityWndClass" ||
                Isolation.GetWindowThreadProcessId(hwnd,out pid)==0 || pid!=process.Id)
                throw new InvalidOperationException("no-game-window");
            IntPtr fg=Isolation.GetForegroundWindow();
            if(inspect) {
                Note("game-active="+(fg==hwnd)+" bounds="+Bounds(hwnd));
                WindowVisitor visit=(h,value)=>{
                    int owner;
                    if(!IsWindowVisible(h) || h==hwnd || Isolation.GetWindowThreadProcessId(h,out owner)==0 ||
                        (owner!=pid && value==IntPtr.Zero)) return true;
                    Rectangle client;
                    GetClientRect(h,out client);
                    GetClassNameW(h,name,128);
                    Note("game-surface class="+name+" size="+client.Size+" child="+(value!=IntPtr.Zero));
                    return true;
                };
                EnumWindows(visit,IntPtr.Zero);
                EnumChildWindows(hwnd,visit,hwnd);
                return;
            }
            if(fg==hwnd) { Note("game-active=True"); return; }
            Isolation.GetWindowThreadProcessId(fg,out other);
            GetClassNameW(fg,name,128);
            Note("activation check: same-game="+(other==pid));
            if(other==pid || name.ToString()=="#32770")
                throw new InvalidOperationException("dialog-needs-review");
            Guard();
            bool granted=SetForegroundWindow(hwnd);
            if(!granted && Isolation.GetForegroundWindow()==fg) {
                // Windows lets the foreground application transfer focus. Use
                // only our own harmless window, entirely inside this child.
                using(var box=new Form {Text="Star Rail",ClientSize=new Size(260,90),
                    StartPosition=FormStartPosition.CenterScreen,TopMost=true}) {
                    box.Show();
                    box.Activate();
                    Action wait=()=>{for(int i=0;i<25;i++) {Application.DoEvents();Thread.Sleep(12);}};
                    wait();
                    if(Isolation.GetForegroundWindow()==fg) {
                        DownUp(box.Handle,Isolation.Pid,0,box.PointToScreen(new Point(40,40)),70,true);
                        wait();
                    }
                    FocusGuard(box.Handle,Isolation.Pid);
                    box.TopMost=false;
                    granted=SetForegroundWindow(hwnd);
                    wait();
                }
            }
            Thread.Sleep(300);
            Note("activation granted="+granted+" active="+(Isolation.GetForegroundWindow()==hwnd));
            FocusGuard(hwnd,pid);
        }
    }
    static IntPtr GameWindow() {
        Guard();
        if(replayHandle!=IntPtr.Zero) {
            FocusGuard(replayHandle, Isolation.Pid);
            return replayHandle;
        }
        if(game==null || game.HasExited || game.SessionId!=child || game.StartTime.ToFileTimeUtc()!=startStamp)
            throw new InvalidOperationException("game-exited");
        game.Refresh();
        IntPtr hwnd=game.MainWindowHandle;
        if(hwnd==IntPtr.Zero || !IsWindowVisible(hwnd) || IsIconic(hwnd))
            throw new InvalidOperationException("game-not-visible");
        var text=new StringBuilder(256);
        GetClassNameW(hwnd,text,256);
        if(text.ToString()!="UnityWndClass") throw new InvalidOperationException("waiting-for-game-window");
        FocusGuard(hwnd,game.Id);
        return hwnd;
    }
    static Rectangle Bounds(IntPtr hwnd) {
        Rectangle r;
        Point pt=Point.Empty;
        if(!GetClientRect(hwnd,out r) || !ClientToScreen(hwnd,ref pt) || r.Width<768 || r.Height<400 ||
            r.Width>4096 || r.Height>2400) throw new InvalidOperationException("invalid-size");
        return new Rectangle(pt,r.Size);
    }
    static byte[] EncodeJpeg(Bitmap frame) {
        using(var data=new MemoryStream())
        using(var parms=new EncoderParameters(1)) {
            var codec=Array.Find(ImageCodecInfo.GetImageEncoders(),item=>item.FormatID==ImageFormat.Jpeg.Guid);
            parms.Param[0]=new EncoderParameter(System.Drawing.Imaging.Encoder.Quality,88L);
            frame.Save(data,codec,parms);
            return data.ToArray();
        }
    }
    class Ticket {
        public string id=Guid.NewGuid().ToString("N");
        public Stopwatch age=Stopwatch.StartNew();
        public IntPtr hwnd;
        public Rectangle bounds;
    }
    static Ticket ticket;
    // Keep the four sample positions and rounding of resizeViewport. A
    // generic smoother can erase strokes of the short Chinese card labels.
    static void Resize(Bitmap source,Bitmap dest) {
        int w=dest.Width, h=dest.Height;
        double dx=(double)source.Width/w, dy=(double)source.Height/h;
        var a=source.LockBits(new Rectangle(Point.Empty,source.Size),ImageLockMode.ReadOnly,PixelFormat.Format24bppRgb);
        try {
            var b=dest.LockBits(new Rectangle(Point.Empty,dest.Size),ImageLockMode.WriteOnly,PixelFormat.Format24bppRgb);
            try {
                byte[] top=new byte[source.Width*3],bottom=new byte[top.Length],row=new byte[w*3];
                int[] left=new int[w],right=new int[w];
                for(int i=0;i<w;i++) {
                    left[i]=3*(int)((i+.25)*dx);right[i]=3*(int)((i+.75)*dx);
                }
                for(int y=0;y<h;y++) {
                    Marshal.Copy(IntPtr.Add(a.Scan0,(int)((y+.25)*dy)*a.Stride),top,0,top.Length);
                    Marshal.Copy(IntPtr.Add(a.Scan0,(int)((y+.75)*dy)*a.Stride),bottom,0,bottom.Length);
                    int pos=0;
                    for(int x=0;x<w;x++) {
                        int l=left[x],r=right[x];
                        for(int k=0;k<3;k++)
                            row[pos++]=(byte)((top[l+k]+top[r+k]+bottom[l+k]+bottom[r+k]+2)>>2);
                    }
                    Marshal.Copy(row,0,IntPtr.Add(b.Scan0,y*b.Stride),row.Length);
                }
            } finally {dest.UnlockBits(b);}
        } finally {source.UnlockBits(a);}
    }
    static object Capture(int preferredWidth) {
        ticket=null;
        var t=new Ticket();
        t.hwnd=GameWindow();
        t.bounds=Bounds(t.hwnd);
        int width=preferredWidth==0? t.bounds.Width:Math.Min(preferredWidth,t.bounds.Width);
        int height=(int)Math.Round((double)t.bounds.Height*width/t.bounds.Width,MidpointRounding.AwayFromZero);
        byte[] jpeg;
        using(var bmp=PrintClient(t.hwnd,t.bounds.Width,t.bounds.Height)) {
            if(width==t.bounds.Width) jpeg=EncodeJpeg(bmp);
            else using(var scaled=new Bitmap(width,height,PixelFormat.Format24bppRgb)) {
                Resize(bmp,scaled);
                jpeg=EncodeJpeg(scaled);
            }
        }
        if (GameWindow()!=t.hwnd || Bounds(t.hwnd)!=t.bounds || t.age.ElapsedMilliseconds>2500)
            throw new InvalidOperationException("frame-changed");
        ticket=t;
        return new { ok=true, session=child, pid=game.Id, parent=parent, epoch=epoch.ToString(), replay=replayHandle!=IntPtr.Zero,
            width=t.bounds.Width, height=t.bounds.Height,
            jpegWidth=width, jpegHeight=height,
            elapsed=t.age.ElapsedMilliseconds, ticket=t.id, jpeg=Convert.ToBase64String(jpeg) };
    }
    static void Act(string[] words) {
        Ticket t=ticket;
        ticket=null;
        if(t==null || words.Length<3 || words[1]!=t.id || t.age.ElapsedMilliseconds>3500 ||
            GameWindow()!=t.hwnd || Bounds(t.hwnd)!=t.bounds)
            throw new InvalidOperationException("expired-or-wrong-frame");
        if(words[0]=="click" && words.Length==4) {
            int x,y;
            if(!int.TryParse(words[2],out x) || !int.TryParse(words[3],out y) ||
                x<0 || y<0 || x>=t.bounds.Width || y>=t.bounds.Height)
                throw new InvalidOperationException("bounds");
            var pt=new Point(x+t.bounds.Left,y+t.bounds.Top);
            if(WindowFromPoint(pt)!=t.hwnd) {
                Note("blocked client="+t.bounds+" display="+Screen.PrimaryScreen.Bounds);
                throw new InvalidOperationException("target-covered");
            }
            int prior=index;
            if(replayHandle!=IntPtr.Zero) replayRelease.Reset();
            DownUp(t.hwnd,game.Id,0,pt,72);
            if(replayHandle!=IntPtr.Zero && (!replayRelease.Wait(1500) || index!=prior+1))
                throw new InvalidOperationException("replay-click-not-confirmed");
        } else if(words[0]=="key" && words.Length==3) {
            if(replayHandle!=IntPtr.Zero) throw new InvalidOperationException("replay-expected-click");
            ushort key;
            switch(words[2]) {
                case "F4": key=0x73;break;
                case "Escape": key=0x1B;break;
                case "V": key=0x56;break;
                case "F": key=0x46;break;
                default: throw new InvalidOperationException("key-not-allowed");
            }
            DownUp(t.hwnd,game.Id,key,null,78);
        } else if(words[0]=="walk" && words.Length==4) {
            int hold;
            if(words[2].Length!=1 || "WASD".IndexOf(words[2][0])<0 ||
                !Int32.TryParse(words[3],out hold) || hold<33 || hold>198 || hold%33!=0)
                throw new InvalidOperationException("invalid-walk");
            int prior=index;
            if(replayHandle!=IntPtr.Zero) replayRelease.Reset();
            DownUp(t.hwnd,game.Id,(ushort)words[2][0],null,hold);
            if(replayHandle!=IntPtr.Zero && (!replayRelease.Wait(1500) || index!=prior+1))
                throw new InvalidOperationException("replay-walk-not-confirmed");
        } else if(words[0]=="look" && words.Length==3) {
            int dx;
            if(!Int32.TryParse(words[2],out dx)) throw new InvalidOperationException("invalid-look");
            if(replayHandle!=IntPtr.Zero) throw new InvalidOperationException("replay-no-camera");
            Look(t.hwnd,game.Id,dx);
        } else throw new InvalidOperationException("invalid-action");
    }
    static void Play(string[] args) {
        Guard();
        gamePath=ApprovedFile();
        // Child sessions do not support an elevation prompt. The user must
        // already have consented to this launcher on the parent desktop.
        if (!IsElevated()) throw new InvalidOperationException("missing-interactive-consent");
        Guard();
        bool owner;
        using (var mutex=new Mutex(true,@"Local\RailLocal-Worker",out owner)) {
            if (!owner) throw new InvalidOperationException("already-running");
            var games=Process.GetProcessesByName("StarRail");
            if (games.Length==0) {
                Guard();
                game=Process.Start(new ProcessStartInfo(gamePath) {
                    UseShellExecute=false, WorkingDirectory=Path.GetDirectoryName(gamePath)
                });
                Note("game-launched-in-child");
            } else if (games.Length==1 && games[0].SessionId==child) game=games[0];
            else throw new InvalidOperationException("another-game-running");
            if(game==null || game.SessionId!=child ||
                !String.Equals(game.MainModule.FileName,gamePath,StringComparison.OrdinalIgnoreCase))
                throw new InvalidOperationException("game-not-in-child");
            startStamp=game.StartTime.ToFileTimeUtc();
            Note("bound game="+game.Id+" session="+child);
            Serve();
        }
    }
}
}
