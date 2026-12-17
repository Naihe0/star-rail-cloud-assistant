using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Threading;
using RailLocal;

internal class ForwardTests {
    static int failures;
    static void Verify(bool ok,string name) {
        if(!ok) { Console.Error.WriteLine(name);failures++; }
    }
    static void Reject(Action action,string name) {
        try { action(); Verify(false,name); }
        catch(InvalidOperationException) {}
    }
    static void Main() {
        int dx=0, downs=0, ups=0;
        long now=0;
        bool held=false, focused=true;
        Action watch=()=>{if(!focused) throw new InvalidOperationException("lost-focus");};
        Action<bool> key=on=>{
            Verify(on!=held,"key transition");
            held=on;
            if(on) downs++;
            else ups++;
        };
        var steer=new List<int>();
        var a=new ForwardActuator(()=>now,ms=>now+=ms,key,d=>{
            Verify(held,"simultaneous motion");
            steer.Add(d);dx+=d;
        });
        for(int slot=0;slot<6;slot++) for(int n=1;n<=6-slot;n++) {
            long start=now;
            int turn=slot%2==0?47:-35;
            dx=0;steer.Clear();
            Verify(!a.Issue(slot*33,n*33,turn,watch),"fresh press");
            Verify(!a.Active && now-start==(n+slot)*33 && steer.Count==n && dx==turn,"exact six-slot geometry");
        }
        foreach(int ms in new[]{-1,0,1,32,34,199,231,693,Int32.MaxValue})
            Reject(()=>a.Issue(0,ms,1,watch),"duration");
        Reject(()=>a.Issue(33,198,0,watch),"late long");
        Reject(()=>a.Issue(0,198,121,watch),"turn size");
        Reject(()=>a.Issue(0,594,-49,watch),"large turn with lease");
        Verify(downs==21 && ups==21,"no invalid events");
        now=0;
        Verify(!a.Issue(0,594,-25,watch) && a.Active && now==198,"early acknowledgement");
        now=455;
        Verify(a.Issue(0,462,35,watch) && downs==22 && ups==21,"renewal without re-press");
        now=916;a.Watch();Verify(a.Active,"before deadline");
        now=917;a.Watch();
        Verify(a.Stop()==917 && !a.Active && !held && ups==22,"timeout releases once");
        a.Issue(0,660,0,watch);
        Verify(a.Stop()==198 && ups==23,"explicit early release");
        a.Issue(0,330,0,watch);
        focused=false;a.Watch();
        Verify(!a.Active && ups==24,"release after lost focus");
        focused=true;
        Reject(()=>a.Issue(0,198,0,watch),"no restart after focus loss");
        var bad=new ForwardActuator(()=>now,ms=>now+=ms,key,
            d=>{throw new InvalidOperationException("turn-refused");});
        Reject(()=>bad.Issue(0,462,10,watch),"turn rejected");
        Verify(!held && ups==downs,"release on exception");
        var releaseFail=new ForwardActuator(()=>now,ms=>now+=ms,
            press=>{if(!press)throw new InvalidOperationException("release-refused");},d=>{});
        Reject(()=>releaseFail.Issue(0,198,0,watch),"failed release");
        Reject(()=>releaseFail.Issue(0,198,0,watch),"failed release is sticky");
        // Real scheduling with a simulated keyboard and mouse. Never call
        // Windows input, window activation, RDP or game processes here.
        var sw=Stopwatch.StartNew();
        var released=new ManualResetEventSlim(false);
        var stamps=new List<long>();
        long end=0;
        var real=new ForwardActuator(()=>sw.ElapsedMilliseconds,Thread.Sleep,
            on=>{stamps.Add(sw.ElapsedMilliseconds);if(!on){end=sw.ElapsedMilliseconds;released.Set();}},
            d=>stamps.Add(sw.ElapsedMilliseconds));
        using(var timer=new Timer(s=>real.Watch(),null,12,12)) {
            real.Issue(0,660,37,()=>{});
            long ack=sw.ElapsedMilliseconds;
            Verify(released.Wait(2200) && !real.Active && stamps.Count==8,"watchdog releases on absent inference");
            Verify(end-stamps[0]>=660 && ack<end,"real clock");
            Console.WriteLine("simulated keys, actual clock ms: "+String.Join(",",stamps)+" ack="+ack);
        }
        Environment.ExitCode=failures==0 ? 0 : 1;
    }
}
