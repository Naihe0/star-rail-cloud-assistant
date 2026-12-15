// Local screen replay uses a separate pipe, no game and no elevated process.
// Clicks and bounded walks reach only the test form in the isolated session.
using System;
using System.Drawing;
using System.Diagnostics;
using System.IO;
using System.Threading;
using System.Windows.Forms;

namespace RailLocal {
internal static partial class Worker {
    static IntPtr replayHandle;
    static Form surface;
    static readonly ManualResetEventSlim replayRelease=new ManualResetEventSlim();
    static int index;
    static Step[] frames;
    public class Step {
        public int x {get;set;}
        public int y {get;set;}
        public string next {get;set;}
        public string key {get;set;}
    }
    static void Display(int i) {
        if(i>=frames.Length) throw new InvalidOperationException("replay-overrun");
        string file=Path.Combine(Dir,"replay",i+".jpg");
        var previous=surface.BackgroundImage;
        var image=new Bitmap(file);
        if (image.Width<768 || image.Width>1920 || image.Height<400 || image.Height>1080)
            throw new InvalidOperationException("replay-size");
        surface.ClientSize=image.Size;
        surface.BackgroundImage=image;
        surface.Refresh();
        if(previous!=null) previous.Dispose();
        index=i;
    }
    static void AfterFrame() {
        surface.Invoke(new Action(()=>{
            if (frames[index].next=="frame") Display(index+1);
        }));
    }
    static void Replay() {
        if(IsElevated() || Process.GetProcessesByName("StarRail").Length!=0)
            throw new InvalidOperationException("replay-needs-standard-session-without-game");
        bool owner;
        using(var mutex=new Mutex(true,@"Local\RailLocal-Worker",out owner)) {
            if(!owner) throw new InvalidOperationException("already-running");
            Guard();
            frames=Json.Deserialize<Step[]>(File.ReadAllText(Path.Combine(Dir,"replay","steps.json")));
            if (frames.Length<1 || frames.Length>100 || frames[frames.Length-1].next!="end")
                throw new InvalidOperationException("bad-replay");
            game=Process.GetCurrentProcess();
            using(surface=new Form {Text="Star Rail · 仅回放", FormBorderStyle=FormBorderStyle.None,
                StartPosition=FormStartPosition.Manual, Location=Point.Empty, BackgroundImageLayout=ImageLayout.None,
                AutoScaleMode=AutoScaleMode.None, TopMost=true}) {
                Display(0);
                surface.Show();
                replayHandle=surface.Handle;
                Application.DoEvents();
                if(Isolation.GetForegroundWindow()!=replayHandle) {
                    DownUp(replayHandle,Isolation.Pid,0,surface.PointToScreen(new Point(25,25)),65,true);
                    Application.DoEvents();
                }
                FocusGuard(replayHandle,Isolation.Pid);
                // WinForms coalesces two close clicks on the same target into
                // a double-click. Every release still advances exactly once.
                surface.MouseUp+=(s,e)=>{
                    if(e.Button!=MouseButtons.Left || replayRelease.IsSet) return;
                    var step=frames[index];
                    if (step.next=="click" && Math.Abs(step.x-e.X)<=12 && Math.Abs(step.y-e.Y)<=12) {
                        Note("replay-click-ok frame="+index);
                        Display(index+1);
                    } else Note("replay-click-mismatch frame="+index+" at="+e.X+","+e.Y);
                    replayRelease.Set();
                };
                replayRelease.Set();
                surface.KeyUp+=(s,e)=>{
                    if(replayRelease.IsSet) return;
                    var step=frames[index];
                    if(step.next=="walk" && step.key==e.KeyCode.ToString()) {
                        Note("replay-walk-ok frame="+index);
                        Display(index+1);
                    }
                    replayRelease.Set();
                };
                var worker=new Thread(()=>{
                    try { Serve(); } catch(Exception e) { Fail(e); }
                    finally { if(!surface.IsDisposed) surface.BeginInvoke(new Action(()=>surface.Close())); }
                }){IsBackground=true};
                worker.Start();
                Application.Run(surface);
                Note("replay-end frame="+index+" of "+frames.Length);
            }
        }
    }
}
}
