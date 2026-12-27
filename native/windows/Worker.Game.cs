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
    [StructLayout(LayoutKind.Sequential)]
    struct GamePointerInfo {
        public int cbSize, flags;
        public IntPtr handle;
        public Point screen;
    }
    [DllImport("user32.dll")] static extern bool GetCursorInfo(ref GamePointerInfo info);
    static bool LockedAimPoint(IntPtr hwnd, Rectangle field) {
        var info = new GamePointerInfo {cbSize=Marshal.SizeOf(typeof(GamePointerInfo))};
        if(!GetCursorInfo(ref info) || info.flags!=0) return false;
        var p=info.screen;
        return field.Contains(p) && WindowFromPoint(p)==hwnd &&
            Math.Abs(p.X-(field.Left+field.Width/2))<=1 &&
            Math.Abs(p.Y-(field.Top+field.Height/2))<=1;
    }
    [DllImport("user32.dll")] static extern bool GetClientRect(IntPtr hwnd, out Rectangle rect);
    [DllImport("user32.dll")] static extern bool ClientToScreen(IntPtr hwnd, ref Point point);
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr hwnd);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr hwnd);
    [DllImport("user32.dll")] static extern bool IsWindowEnabled(IntPtr hwnd);
    [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr hwnd,uint cmd);
    [DllImport("user32.dll")] static extern int GetWindowLongW(IntPtr hwnd,int index);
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
#if RAIL_SERVICE
        string path=RailInstall.Game;
#else
        string path=File.ReadAllText(Path.Combine(Dir,"game-path.txt")).Trim();
#endif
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
    static void ActivateGame(bool inspect,bool notice=false) {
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
                // PrintWindow returns the game even behind a floating window.
                // Report child-only occlusion bounds without reading any other
                // application's pixels, text or command line.
                Rectangle field = Bounds(hwnd);
                // A locked camera can recenter the pointer between ordinary
                // click checks. Report only the game-relative position while
                // the verified child game owns the point and has focus.
                if (fg == hwnd) {
                    Point? first = null;
                    int delta = 0;
                    for (int sample = 0; sample < 9; sample++) {
                        if (sample > 0) Thread.Sleep(15);
                        Point point = Cursor.Position;
                        if (!field.Contains(point) || WindowFromPoint(point) != hwnd ||
                            Isolation.GetForegroundWindow() != hwnd || !RegularDesktop()) {
                            first = null;
                            break;
                        }
                        if (!first.HasValue) first = point;
                        delta = Math.Max(delta, Math.Max(Math.Abs(first.Value.X - point.X),
                            Math.Abs(first.Value.Y - point.Y)));
                    }
                    if (first.HasValue)
                        Note("game-pointer=" + new Point(first.Value.X - field.X, first.Value.Y - field.Y)
                            + " max-shift=" + delta + " hidden-center=" + LockedAimPoint(hwnd,field));
                }
                var seen = new System.Collections.Generic.HashSet<IntPtr>();
                for (int y = field.Top + 20; y < field.Bottom; y += 64)
                    for (int x = field.Left + 20; x < field.Right; x += 64) {
                        IntPtr hit = WindowFromPoint(new Point(x, y));
                        int owner;
                        if (hit == hwnd || hit == IntPtr.Zero || !seen.Add(hit) ||
                            Isolation.GetWindowThreadProcessId(hit, out owner) == 0 || owner == pid) continue;
                        try {
                            using (var app = Process.GetProcessById(owner)) {
                                if (app.SessionId != child) continue;
                                Rectangle rect;
                                Point origin = Point.Empty;
                                if (GetClientRect(hit,out rect) && ClientToScreen(hit,ref origin))
                                    Note("covered-by=" + app.ProcessName + " rect=" + new Rectangle(origin,rect.Size));
                            }
                        } catch (ArgumentException) { /* window closed during inspection */ }
                    }
                if(fg!=IntPtr.Zero && fg!=hwnd && Isolation.GetWindowThreadProcessId(fg,out other)!=0) {
                    GetClassNameW(fg,name,128);
                    using(var owner=Process.GetProcessById(other)) {
                        if(owner.SessionId==child)
                            Note("focus-owner="+owner.ProcessName+" class="+name+" same-game="+(other==pid)+
                                " ordinary-root="+(GetWindow(fg,4)==IntPtr.Zero && owner.MainWindowHandle==fg)+
                                " style="+GetWindowLongW(fg,-16).ToString("X8")+" ex="+GetWindowLongW(fg,-20).ToString("X8")+
                                " game-enabled="+IsWindowEnabled(hwnd));
                    }
                }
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
                Note("inspection-complete game=" + pid);
                return;
            }
            if(fg==hwnd) { Note("game-active=True"); return; }
            Isolation.GetWindowThreadProcessId(fg,out other);
            GetClassNameW(fg,name,128);
            Note("activation check: same-game="+(other==pid));
            if(notice) {
                // A separate, explicitly requested window close. This path
                // never sends input, ends processes or touches services.
                Rectangle client;
                if(other<=0 || other==pid || !IsWindowEnabled(hwnd) || name.ToString()!="#32770" ||
                    GetWindow(hwnd,4)!=IntPtr.Zero || GetWindow(fg,4)!=IntPtr.Zero ||
                    IsElevated() || Process.GetProcessesByName("StarRail").Length!=1 ||
                    !GetClientRect(fg,out client) || client.Width!=415 || client.Height!=140)
                    throw new InvalidOperationException("unexpected-reminder");
                using(var owner=Process.GetProcessById(other)) {
                    string expected=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86),
                        @"Cisco\Cisco Secure Client\UI\csc_ui.exe");
                    if(owner.SessionId!=child || owner.MainWindowHandle!=fg || owner.ProcessName!="csc_ui" ||
                       !String.Equals(owner.MainModule.FileName,expected,StringComparison.OrdinalIgnoreCase))
                        throw new InvalidOperationException("unrecognized-notification");
                    using(var cert=new X509Certificate2(X509Certificate.CreateFromSignedFile(expected)))
                        if(cert.GetNameInfo(X509NameType.SimpleName,false)!="Cisco Systems, Inc.")
                            throw new InvalidOperationException("unknown-notification-publisher");
                    Guard();
                    owner.Refresh();
                    if(!RegularDesktop() || Isolation.GetForegroundWindow()!=fg || owner.HasExited ||
                        owner.SessionId!=child || owner.MainWindowHandle!=fg || !owner.CloseMainWindow())
                        throw new InvalidOperationException("notification-changed");
                    Thread.Sleep(400);
                    if(IsWindowVisible(fg))throw new InvalidOperationException("notice-still-open");
                    Note("isolated-notice-closed session="+child);
                }
                return;
            }
            if(other==pid || name.ToString()=="#32770" || !IsWindowEnabled(hwnd))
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
    // Only for normal shutdown of this worker's original game behind a
    // newly opened help browser. Never direct input to the foreground app.
    // Keep this path separate from all frame, click and keyboard tickets.
    static bool CloseGameBehindGuide() {
        Guard();
        if(replayHandle!=IntPtr.Zero || game==null || game.HasExited || !RegularDesktop() ||
           !InSession(game.Id,child) || game.StartTime.ToFileTimeUtc()!=startStamp ||
           Process.GetProcessesByName("StarRail").Length!=1)
            throw new InvalidOperationException("original-game-mismatch");
        game.Refresh();
        var hwnd=game.MainWindowHandle;
        var fg=Isolation.GetForegroundWindow();
        var text=new StringBuilder(128);
        int pid,other;
        if(hwnd==IntPtr.Zero || fg==IntPtr.Zero || hwnd==fg || IsIconic(hwnd) ||
           !IsWindowVisible(hwnd) || !IsWindowEnabled(hwnd) || !IsWindowEnabled(fg) ||
           GetWindow(hwnd,4)!=IntPtr.Zero || GetWindow(fg,4)!=IntPtr.Zero ||
           Isolation.GetWindowThreadProcessId(hwnd,out pid)==0 || pid!=game.Id ||
           Isolation.GetWindowThreadProcessId(fg,out other)==0 || other==pid ||
           GetClassNameW(hwnd,text,128)==0 || text.ToString()!="UnityWndClass" ||
           GetClassNameW(fg,text,128)==0 || text.ToString()!="Chrome_WidgetWin_1")
            throw new InvalidOperationException("unexpected-window");
        using(var browser=Process.GetProcessById(other)) {
            if(browser.SessionId!=child || browser.ProcessName!="chrome" ||
               browser.MainWindowHandle!=fg || browser.StartTime.ToFileTimeUtc()<=startStamp)
                throw new InvalidOperationException("unexpected-browser");
            Guard();
            game.Refresh();
            if(!RegularDesktop() || Isolation.GetForegroundWindow()!=fg || browser.HasExited ||
               game.HasExited || game.MainWindowHandle!=hwnd || !IsWindowEnabled(hwnd) ||
               game.StartTime.ToFileTimeUtc()!=startStamp)
                throw new InvalidOperationException("window-changed");
            return game.CloseMainWindow();
        }
    }
    static IntPtr GameWindow() {
        Guard();
        if(replayHandle!=IntPtr.Zero) {
            FocusGuard(replayHandle, Isolation.Pid);
            return replayHandle;
        }
        if(game==null || game.HasExited || !InSession(game.Id,child) || game.StartTime.ToFileTimeUtc()!=startStamp)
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
    // At exactly 3:2 the two adjacent output pixels use (0,1) and (1,2)
    // in each source triplet. Share the middle row and column, preserving
    // the original integer rounding. Both strides may include padding.
    static void ResizeThreeToTwo(BitmapData src,BitmapData dest) {
        int bytes=src.Width*3;
        byte[] top=new byte[bytes],mid=new byte[bytes],bottom=new byte[bytes];
        byte[] even=new byte[dest.Width*3],odd=new byte[even.Length];
        for(int y=0,j=0;y<dest.Height;y+=2,j+=3) {
            Marshal.Copy(IntPtr.Add(src.Scan0,j*src.Stride),top,0,bytes);
            Marshal.Copy(IntPtr.Add(src.Scan0,(j+1)*src.Stride),mid,0,bytes);
            Marshal.Copy(IntPtr.Add(src.Scan0,(j+2)*src.Stride),bottom,0,bytes);
            for(int i=0,p=0;i<bytes;i+=9,p+=6) {
                for(int k=0;k<3;k++) {
                    int q=i+k,z=p+k;
                    int a=top[q+3]+mid[q+3]+2,b=mid[q+3]+bottom[q+3]+2;
                    even[z]=(byte)((top[q]+mid[q]+a)>>2);
                    even[z+3]=(byte)((top[q+6]+mid[q+6]+a)>>2);
                    odd[z]=(byte)((bottom[q]+mid[q]+b)>>2);
                    odd[z+3]=(byte)((bottom[q+6]+mid[q+6]+b)>>2);
                }
            }
            Marshal.Copy(even,0,IntPtr.Add(dest.Scan0,y*dest.Stride),even.Length);
            Marshal.Copy(odd,0,IntPtr.Add(dest.Scan0,(y+1)*dest.Stride),odd.Length);
        }
    }
    static void Resize(Bitmap source,Bitmap dest) {
        int w=dest.Width, h=dest.Height;
        double dx=(double)source.Width/w, dy=(double)source.Height/h;
        var a=source.LockBits(new Rectangle(Point.Empty,source.Size),ImageLockMode.ReadOnly,PixelFormat.Format24bppRgb);
        try {
            var b=dest.LockBits(new Rectangle(Point.Empty,dest.Size),ImageLockMode.WriteOnly,PixelFormat.Format24bppRgb);
            try {
                if(source.Width*2==w*3 && source.Height*2==h*3) {
                    ResizeThreeToTwo(a,b);
                    return;
                }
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
        // Partition this ticket's existing stopwatch. No extra capture, no
        // new lifetime and no per-frame file I/O. Include disposal in encode.
        long checkedAt=t.age.ElapsedMilliseconds, printedAt, scaledAt;
        byte[] jpeg;
        using(var bmp=PrintClient(t.hwnd,t.bounds.Width,t.bounds.Height)) {
            printedAt=scaledAt=t.age.ElapsedMilliseconds;
            if(width==t.bounds.Width) jpeg=EncodeJpeg(bmp);
            else using(var scaled=new Bitmap(width,height,PixelFormat.Format24bppRgb)) {
                Resize(bmp,scaled);
                scaledAt=t.age.ElapsedMilliseconds;
                jpeg=EncodeJpeg(scaled);
            }
        }
        long encodedAt=t.age.ElapsedMilliseconds;
        if (GameWindow()!=t.hwnd || Bounds(t.hwnd)!=t.bounds || t.age.ElapsedMilliseconds>2500)
            throw new InvalidOperationException("frame-changed");
        long elapsed=t.age.ElapsedMilliseconds;
        ticket=t;
        return new { ok=true, session=child, pid=game.Id, parent=parent, epoch=epoch.ToString(), replay=replayHandle!=IntPtr.Zero,
            width=t.bounds.Width, height=t.bounds.Height,
            jpegWidth=width, jpegHeight=height,
            elapsed=elapsed, captureParts=new long[] {checkedAt,printedAt-checkedAt,scaledAt-printedAt,
                encodedAt-scaledAt,elapsed-encodedAt}, ticket=t.id, jpeg=Convert.ToBase64String(jpeg) };
    }
    // Keep every position and guard. Charge the time spent checking the
    // previous position and scheduler jitter against the next 18 ms tick.
    // Rebase after a stall so we cannot race through a backlog of points.
    static int StraightDragPause(long elapsed,ref long due) {
        int pause=(int)Math.Max(8L,Math.Min(18L,due+18-elapsed));
        due=elapsed+pause;
        return pause;
    }
    // One bounded polyline on a previously checked puzzle surface. Never keep
    // the mouse down between requests, including when the window loses focus.
    static void Drag(Ticket t,string[] words) {
        if(replayHandle!=IntPtr.Zero || words.Length<6 || words.Length>34 || words.Length%2!=0)
            throw new InvalidOperationException("invalid-drag");
        var path=new System.Collections.Generic.List<Point>();
        var last=Point.Empty;
        double length=0;
        for(int i=2;i<words.Length;i+=2) {
            int x,y;
            if(!int.TryParse(words[i],out x)||!int.TryParse(words[i+1],out y)||
               x<0||y<0||x>=t.bounds.Width||y>=t.bounds.Height) throw new InvalidOperationException("drag-bounds");
            var point=new Point(x+t.bounds.Left,y+t.bounds.Top);
            if(i==2) path.Add(point);
            else {
                int dx=point.X-last.X,dy=point.Y-last.Y;
                double span=Math.Sqrt(dx*dx+dy*dy);
                length+=span;
                if(span<3||length>Math.Min(2200,1.5*t.bounds.Width)) throw new InvalidOperationException("drag-length");
                int steps=(int)Math.Ceiling(span/Math.Max(12,t.bounds.Width/90));
                for(int j=1;j<=steps;j++) path.Add(new Point(last.X+dx*j/steps,last.Y+dy*j/steps));
            }
            last=point;
        }
        foreach(var p in path) if(WindowFromPoint(p)!=t.hwnd) throw new InvalidOperationException("drag-covered");
        FocusGuard(t.hwnd,game.Id);
        if(!SetCursorPos(path[0].X,path[0].Y)) throw new InvalidOperationException("drag-position");
        Thread.Sleep(55);
        if(Cursor.Position!=path[0] || WindowFromPoint(path[0])!=t.hwnd || GameWindow()!=t.hwnd ||
           Bounds(t.hwnd)!=t.bounds || t.age.ElapsedMilliseconds>3500) throw new InvalidOperationException("drag-start-moved");
        if(SendInput(1,new[]{new Stroke {mouseFlags=2}},40)!=1) throw new InvalidOperationException("drag-refused");
        try {
            Thread.Sleep(65);
            var timer=Stopwatch.StartNew();
            long due=0;
            for(int j=1;j<path.Count;j++) {
                FocusGuard(t.hwnd,game.Id);
                var p=path[j];
                if(timer.ElapsedMilliseconds>4200||Bounds(t.hwnd)!=t.bounds||WindowFromPoint(p)!=t.hwnd||
                   Cursor.Position!=path[j-1]||!SetCursorPos(p.X,p.Y))
                    throw new InvalidOperationException("drag-interrupted");
                // Preserve puzzle corners and the full dwell at release.
                Thread.Sleep(words.Length==6 && j!=path.Count-1 ?
                    StraightDragPause(timer.ElapsedMilliseconds,ref due) : 18);
            }
            Thread.Sleep(52);
            FocusGuard(t.hwnd,game.Id);
            if(Cursor.Position!=last || WindowFromPoint(last)!=t.hwnd) throw new InvalidOperationException("drag-end-moved");
        } finally {
            if(SendInput(1,new[]{new Stroke {mouseFlags=4}},40)!=1) throw new InvalidOperationException("release-refused");
        }
    }
    // One ordinary overworld attack. Do not warp a mouse that the game
    // recenters, and never allow a visible menu cursor or a caller position.
    static void FieldAttack(Ticket t) {
        if(replayHandle!=IntPtr.Zero) throw new InvalidOperationException("replay-no-attack");
        for(int i=0;i<3;i++) {
            if(i>0) Thread.Sleep(22);
            if(t.age.ElapsedMilliseconds>900 || GameWindow()!=t.hwnd || Bounds(t.hwnd)!=t.bounds ||
                !LockedAimPoint(t.hwnd,t.bounds)) throw new InvalidOperationException("no-locked-aim");
        }
        FocusGuard(t.hwnd,game.Id);
        if(SendInput(1,new[]{new Stroke {mouseFlags=2}},40)!=1) throw new InvalidOperationException("attack-refused");
        try {
            Thread.Sleep(65);
        } finally {
            if(SendInput(1,new[]{new Stroke {mouseFlags=4}},40)!=1) throw new InvalidOperationException("release-refused");
        }
        FocusGuard(t.hwnd,game.Id);
    }
    // One bounded up/down pulse on the verified flight HUD. Never move
    // the pointer or use this command as a click on a visible menu.
    static void Altitude(Ticket t,bool up) {
        if(replayHandle!=IntPtr.Zero) throw new InvalidOperationException("replay-no-flight");
        for(int i=0;i<3;i++) {
            if(i>0) Thread.Sleep(22);
            if(t.age.ElapsedMilliseconds>900 || GameWindow()!=t.hwnd || Bounds(t.hwnd)!=t.bounds ||
                !LockedAimPoint(t.hwnd,t.bounds)) throw new InvalidOperationException("no-locked-aim");
        }
        FocusGuard(t.hwnd,game.Id);
        var press=new Stroke {mouseFlags=up?8u:2u};
        var release=new Stroke {mouseFlags=up?16u:4u};
        if(SendInput(1,new[]{press},40)!=1) throw new InvalidOperationException("flight-refused");
        try {
            var clock=Stopwatch.StartNew();
            while(clock.ElapsedMilliseconds<396) {
                Thread.Sleep(22);
                FocusGuard(t.hwnd,game.Id);
                if(!LockedAimPoint(t.hwnd,t.bounds)) break;
            }
        } finally {
            if(SendInput(1,new[]{release},40)!=1) throw new InvalidOperationException("release-refused");
        }
        FocusGuard(t.hwnd,game.Id);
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
        } else if(words[0]=="field-attack" && words.Length==3 && words[2]=="once") {
            FieldAttack(t);
        } else if(words[0]=="altitude" && words.Length==3 && (words[2]=="up" || words[2]=="down")) {
            Altitude(t,words[2]=="up");
        } else if(words[0]=="drag") {
            Drag(t,words);
        } else if(words[0]=="key" && words.Length==3) {
            if(replayHandle!=IntPtr.Zero) throw new InvalidOperationException("replay-expected-click");
            ushort key;
            switch(words[2]) {
                case "F4": key=0x73;break;
                case "Escape": key=0x1B;break;
                case "V": key=0x56;break;
                case "F": key=0x46;break;
                case "R": key=0x52;break;
                case "J": key=0x4A;break;
                case "M": key=0x4D;break;
                case "Space": key=0x20;break;
                default: throw new InvalidOperationException("key-not-allowed");
            }
            DownUp(t.hwnd,game.Id,key,null,78);
        } else if(words[0]=="stride" && words.Length==3) {
            // Forward only. The model's six-slot walk command stays separate.
            if(replayHandle!=IntPtr.Zero || words[2]!="396")
                throw new InvalidOperationException("invalid-stride");
            DownUp(t.hwnd,game.Id,(ushort)'W',null,396);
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
            bool prepared=args[1]=="prepared-play";
            bool trial=args[1]=="trial-play" || prepared;
            if (args[1]=="resume-worker" && args.Length!=9)
                throw new InvalidOperationException("resume-needs-original-game");
            if (trial && (games.Length!=0 || args.Length!=7)) throw new InvalidOperationException("trial-needs-empty-child");
            if (args.Length==9) {
                int pid=int.Parse(args[7]);
                long birth=long.Parse(args[8]);
                if (games.Length!=1 || games[0].Id!=pid || games[0].SessionId!=child || Isolation.GameBirth(pid,child)!=birth)
                    throw new InvalidOperationException("original-game-mismatch");
                game=games[0];
            } else if (games.Length==0) {
                Guard();
                if (trial) CheckMeasuredSession(true,prepared);
                else ProfileGuard.RequireUnprotected();
#if RAIL_SERVICE
                GameTrust.Verify(true);
                Guard();
#endif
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
