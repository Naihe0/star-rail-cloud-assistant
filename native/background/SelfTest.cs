using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading;
using System.Windows.Forms;

namespace RailBackground {
internal static partial class Probe {
    // A disposable, non-activating test window. It never receives a caller-
    // supplied handle or coordinates. Its messages have no game counterpart.
    sealed class TestForm : Form {
        [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr hwnd,IntPtr after,
            int x,int y,int w,int h,uint flags);
        [DllImport("user32.dll")] static extern bool PostMessageW(IntPtr hwnd,uint msg,IntPtr key,IntPtr point);
        protected override bool ShowWithoutActivation { get { return true; } }
        protected override CreateParams CreateParams {
            get {
                var p=base.CreateParams;
                p.ExStyle|=0x08000080; // WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW
                return p;
            }
        }
        int received;
        readonly int[] expected={0x100,0x101,0x201,0x202};
        protected override void WndProc(ref Message m) {
            if(m.Msg==0x84) { m.Result=new IntPtr(-1); return; } // HTTRANSPARENT
            if(m.Msg==0x21) { m.Result=new IntPtr(4); return; } // MA_NOACTIVATEANDEAT
            if(Array.IndexOf(expected,m.Msg)>=0) {
                if(received<expected.Length && m.Msg==expected[received]) received++;
                if(received==expected.Length) { BackColor=Color.FromArgb(20,175,90); Refresh(); }
                return;
            }
            base.WndProc(ref m);
        }
        internal TestForm(Rectangle rect) {
            FormBorderStyle=FormBorderStyle.None; ShowInTaskbar=false;
            StartPosition=FormStartPosition.Manual; Bounds=rect; BackColor=Color.FromArgb(33,61,186);
            if(!SetWindowPos(Handle,new IntPtr(1),rect.X,rect.Y,rect.Width,rect.Height,0x50))
                throw new InvalidOperationException("fixture-unavailable");
            Refresh();
            Application.DoEvents();
        }
        internal int TestQueue() {
            int owner;
            if(GetWindowThreadProcessId(Handle,out owner)==0 || owner!=Process.GetCurrentProcess().Id ||
                GetForegroundWindow()==Handle) throw new InvalidOperationException("fixture-ownership");
            foreach(int msg in expected) {
                if(!PostMessageW(Handle,(uint)msg,new IntPtr(msg<0x200?32:msg==0x201?1:0),
                    new IntPtr(msg<0x200?0:0x00200020))) throw new InvalidOperationException("fixture-post");
                Application.DoEvents();
            }
            return received;
        }
    }
    static int FixtureColor(IntPtr hwnd,Rectangle bounds) {
        int color=0;
        Application.DoEvents();
        WindowCapture.Collect(hwnd,bounds,1,(bitmap,stamp)=>{
            using(var data=new MemoryStream(Jpeg(bitmap,320)))
            using(var decoded=new Bitmap(data)) {
                Color c=decoded.GetPixel(decoded.Width/2,decoded.Height/2);
                color=c.B-c.G>60 ? 1 : c.G-c.B>40 ? 2 : 0;
            }
        });
        return color;
    }
    static object SelfTest(int gamePid) {
        var game=Bind(gamePid);
        var prior=new DesktopSample();
        var r=game.rect;
        var rect=new Rectangle(r.Left+r.Width/2-160,r.Top+r.Height/2-90,320,180);
        // Use the game itself as the cover. No z-order or geometry request
        // is ever made against the game or the user's foreground application.
        Func<int> covered=()=>{
            int hits=0;
            for(int i=1;i<10;i+=2) for(int j=1;j<10;j+=2)
                if(WindowFromPoint(new Point(rect.X+rect.Width*i/10,rect.Y+rect.Height*j/10))==game.window) hits++;
            return hits;
        };
        if(covered()!=25 || rect.Contains(prior.cursor)) throw new InvalidOperationException("fixture-location-unavailable");
        int first,second,count,hidden;
        using(var fixture=new TestForm(rect)) {
            Thread.Sleep(70);
            if(!IsWindowVisible(fixture.Handle) || GetForegroundWindow()!=prior.front || covered()!=25)
                throw new InvalidOperationException("fixture-not-covered");
            first=FixtureColor(fixture.Handle,rect);
            count=fixture.TestQueue();
            Thread.Sleep(80);
            second=FixtureColor(fixture.Handle,rect);
            hidden=covered();
        }
        game.Check();
        var after=new DesktopSample();
        return new {fixtureOnly=true,coveredOf25=hidden,fixtureMessages=count,expectedColors=first==1 && second==2,
            focusStable=prior.front==after.front,clipStable=prior.clip==after.clip,cursorUnchanged=prior.cursor==after.cursor};
    }
}
}
