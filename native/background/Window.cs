using System;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;

namespace RailBackground {
internal static partial class Probe {
    [DllImport("kernel32.dll")] static extern uint WTSGetActiveConsoleSessionId();
    [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr value);
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern bool GetCursorPos(out Point p);
    [DllImport("user32.dll")] static extern bool GetClipCursor(out Rectangle r);
    [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(Point p);
    [DllImport("user32.dll",SetLastError=true)]
    static extern IntPtr SendMessageTimeoutW(IntPtr target,uint msg,IntPtr w,IntPtr l,uint flags,uint ms,out IntPtr result);
    [DllImport("user32.dll")] static extern bool GetClientRect(IntPtr hwnd,out Rectangle rect);
    [DllImport("user32.dll")] static extern bool ClientToScreen(IntPtr hwnd,ref Point pt);
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr hwnd);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr hwnd);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr hwnd,out int pid);
    [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern int GetClassNameW(IntPtr hwnd,StringBuilder name,int size);
    [DllImport("user32.dll")] static extern IntPtr OpenInputDesktop(uint flags,bool inherit,uint access);
    [DllImport("user32.dll")] static extern bool CloseDesktop(IntPtr desktop);
    [DllImport("user32.dll",CharSet=CharSet.Unicode)]
    static extern bool GetUserObjectInformationW(IntPtr h,int index,StringBuilder value,int size,out int required);

    static void EnsureDesktop() {
        var id=Process.GetCurrentProcess().SessionId;
        var desktop=OpenInputDesktop(0,false,1);
        if(desktop==IntPtr.Zero) throw new InvalidOperationException("desktop-inaccessible");
        try {
            int bytes; var name=new StringBuilder(128);
            if(id<=0 || WTSGetActiveConsoleSessionId()!=id ||
                !GetUserObjectInformationW(desktop,2,name,256,out bytes) || name.ToString()!="Default")
                throw new InvalidOperationException("not-interactive-console");
        } finally { CloseDesktop(desktop); }
    }
    class Target {
        public IntPtr window;
        public int pid;
        public long started;
        public Rectangle rect;
        public Rectangle Check() {
            EnsureDesktop();
            int owner; Rectangle size; Point origin=Point.Empty;
            var cls=new StringBuilder(128);
            if(window==IntPtr.Zero || !IsWindowVisible(window) || IsIconic(window) ||
                GetWindowThreadProcessId(window,out owner)==0 || owner!=pid ||
                GetClassNameW(window,cls,128)==0 || cls.ToString()!="UnityWndClass" ||
                !GetClientRect(window,out size) || !ClientToScreen(window,ref origin) ||
                size.Width<640 || size.Height<360 || size.Width>7680 || size.Height>4320)
                throw new InvalidOperationException("game-hidden-or-changed");
            using(var game=Process.GetProcessById(pid)) {
                if(game.SessionId!=Process.GetCurrentProcess().SessionId || game.ProcessName!="StarRail" ||
                    game.StartTime.ToFileTimeUtc()!=started || game.MainWindowHandle!=window)
                    throw new InvalidOperationException("game-identity-changed");
            }
            var bounds=new Rectangle(origin,size.Size);
            if(!rect.IsEmpty && bounds!=rect) throw new InvalidOperationException("game-moved");
            return bounds;
        }
    }
    static Target Bind(int pid) {
        SetProcessDpiAwarenessContext(new IntPtr(-4));
        var games=Process.GetProcessesByName("StarRail");
        if(games.Length!=1 || games[0].Id!=pid || Process.GetProcessesByName("RailHost").Length!=0)
            throw new InvalidOperationException("unique-local-game-required");
        using(var game=games[0]) {
            var t=new Target {window=game.MainWindowHandle,pid=pid,started=game.StartTime.ToFileTimeUtc()};
            t.rect=t.Check();
            return t;
        }
    }
    class DesktopSample {
        public IntPtr front=GetForegroundWindow();
        public Point cursor;
        public Rectangle clip;
        public DesktopSample() {
            if(front==IntPtr.Zero || !GetCursorPos(out cursor) || !GetClipCursor(out clip))
                throw new InvalidOperationException("desktop-not-ready");
        }
    }
    static object Ping(Target t) {
        var before=new DesktopSample();
        IntPtr result;
        // WM_NULL only. This is a queue reachability check, never evidence of game input.
        var ok=SendMessageTimeoutW(t.window,0,IntPtr.Zero,IntPtr.Zero,0x22,400,out result)!=IntPtr.Zero;
        int error=ok?0:Marshal.GetLastWin32Error();
        t.Check();
        var after=new DesktopSample();
        return new {reachable=ok,win32=error,background=before.front!=t.window && after.front!=t.window,
            focusStable=before.front==after.front,clipStable=before.clip==after.clip,
            cursorUnchanged=before.cursor==after.cursor};
    }
    static byte[] Jpeg(Bitmap source,int width) {
        width=Math.Min(width,source.Width);
        var height=(int)Math.Round((double)source.Height*width/source.Width);
        using(var dest=new Bitmap(width,height,PixelFormat.Format24bppRgb))
        using(var ms=new MemoryStream()) {
            using(var g=Graphics.FromImage(dest)) {
                // The wider filter preserves small interface strokes against
                // previously reviewed, compressed WGC frames.
                g.InterpolationMode=InterpolationMode.HighQualityBilinear;
                g.DrawImage(source,0,0,width,height);
            }
            dest.Save(ms,ImageFormat.Jpeg);
            return ms.ToArray();
        }
    }
    static object Capture(Target t,int count) {
        if(count<1 || count>12) throw new InvalidOperationException("invalid-sample-count");
        var sw=Stopwatch.StartNew();
        var before=new DesktopSample();
        var r=t.rect;
        var frames=new System.Collections.Generic.List<object>();
        WindowCapture.Collect(t.window,r,count,(bitmap,ticks)=>{
            t.Check();
            var jpeg=Jpeg(bitmap,1280);
            var current=new DesktopSample();
            if(current.front!=before.front || current.clip!=before.clip)
                throw new InvalidOperationException("desktop-changed");
            frames.Add(new {atMs=sw.ElapsedMilliseconds,frameTime=ticks.ToString(),
                cursorUnchanged=current.cursor==before.cursor,jpeg=Convert.ToBase64String(jpeg)});
        });
        int visible=0;
        for(int i=1;i<10;i+=2) for(int j=1;j<10;j+=2)
            if(WindowFromPoint(new Point(r.X+r.Width*i/10,r.Y+r.Height*j/10))==t.window) visible++;
        t.Check();
        var after=new DesktopSample();
        return new {pid=t.pid,born=t.started.ToString(),hwnd=t.window.ToInt64().ToString(),
            width=r.Width,height=r.Height,visibleOf25=visible,
            background=before.front!=t.window && after.front!=t.window,
            focusStable=before.front==after.front,clipStable=before.clip==after.clip,
            cursorUnchanged=before.cursor==after.cursor,
            elapsedMs=sw.ElapsedMilliseconds,frames};
    }
}
}
