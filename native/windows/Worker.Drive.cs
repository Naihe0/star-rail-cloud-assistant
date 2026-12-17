using System;
using System.Diagnostics;
using System.Threading;

namespace RailLocal {
internal static partial class Worker {
    static readonly Stopwatch driveClock=Stopwatch.StartNew();
    static readonly ForwardActuator forward=new ForwardActuator(
        ()=>driveClock.ElapsedMilliseconds, Thread.Sleep, ForwardKey, ForwardTurn);
    static void ForwardKey(bool press) {
        var stroke=new Stroke { kind=1,scan=(ushort)MapVirtualKey((ushort)'W',0),keyFlags=press?8u:10u };
        if(SendInput(1,new[]{stroke},40)!=1)
            throw new InvalidOperationException(press?"input-refused":"release-refused");
    }
    static void ForwardTurn(int dx) {
        if(SendInput(1,new[]{new Stroke {mouseX=dx,mouseFlags=1}},40)!=1)
            throw new InvalidOperationException("look-refused");
    }
    static object Drive(string line) {
        Ticket t=ticket;
        ticket=null;
        int start,ms,dx;
        string[] words=line.Split(' ');
        if(replayHandle!=IntPtr.Zero || t==null || words.Length!=5 || words[1]!=t.id ||
            !int.TryParse(words[2],out start) || !int.TryParse(words[3],out ms) || !int.TryParse(words[4],out dx) ||
            t.age.ElapsedMilliseconds>500 || GameWindow()!=t.hwnd || Bounds(t.hwnd)!=t.bounds)
            throw new InvalidOperationException("invalid-drive-ticket");
        bool renewed=forward.Issue(start,ms,dx,()=>{
            FocusGuard(t.hwnd,game.Id);
            if(Bounds(t.hwnd)!=t.bounds || IsIconic(t.hwnd) || !IsWindowVisible(t.hwnd))
                throw new InvalidOperationException("drive-viewport-changed");
        });
        return new {ok=true,session=child,pid=game.Id,parent=parent,epoch=epoch.ToString(),
            replay=false,active=forward.Active,renewed=renewed};
    }
    static object Brake() {
        long elapsed=forward.Stop();
        return new {ok=true,session=child,pid=game.Id,parent=parent,epoch=epoch.ToString(),
            replay=false,active=false,heldMs=elapsed};
    }
}
}
