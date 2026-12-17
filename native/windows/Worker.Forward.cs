using System;

namespace RailLocal {
// Testable independent of a desktop. The owner supplies the monotonic clock,
// the verified window guard and exactly two effects (W and horizontal turn).
internal sealed class ForwardActuator {
    readonly object gate=new object();
    readonly Func<long> clock;
    readonly Action<int> sleep, turn;
    readonly Action<bool> key;
    Action guard;
    bool down, fault;
    long pressed, deadline, lastHold;
    internal ForwardActuator(Func<long> now, Action<int> wait, Action<bool> change, Action<int> look) {
        clock=now; sleep=wait; key=change; turn=look;
    }
    internal static bool Valid(int start,int ms,int dx) {
        if(start<0 || start>165 || start%33!=0 || ms<33 || ms>660 || ms%33!=0 ||
           dx < -120 || dx > 120) return false;
        if(start+ms<=198) return true;
        return start==0 && (ms==330 || ms==462 || ms==594 || ms==660) && dx>=-48 && dx<=48;
    }
    internal bool Active { get { lock(gate) return down; } }
    void Release() {
        if(!down) return;
        try { key(false); }
        catch { fault=true; throw; }
        finally {
            lastHold=clock()-pressed;
            down=false;
            guard=null;
        }
    }
    internal long Stop() {
        lock(gate) {
            Release();
            if(fault) throw new InvalidOperationException("drive-interrupted");
            return lastHold;
        }
    }
    // Called by a clock independent of the inference worker and its pipe.
    // A lost focus is sticky. A normal lease expiry simply releases W.
    internal void Watch() {
        lock(gate) {
            if(!down) return;
            try {
                if(clock() < deadline) guard();
                if(clock() >= deadline) Release();
            } catch {
                fault=true;
                try { Release(); } catch { /* sticky fault, no retry */ }
            }
        }
    }
    internal bool Issue(int start,int ms,int dx,Action check) {
        bool renewed=false, successful=false;
        try {
            if(!Valid(start,ms,dx) || check==null) throw new InvalidOperationException("invalid-drive");
            check();
            if(start>0) {
                Stop();
                sleep(start);
            }
            long begin;
            lock(gate) {
                if(fault) throw new InvalidOperationException("drive-interrupted");
                if(down) {
                    guard();
                    if(clock()>=deadline || ms<=198) Release();
                }
                check();
                begin=clock();
                if(down && begin>=deadline) Release();
                renewed=down;
                if(!down) {
                    key(true);
                    down=true;
                    pressed=begin;
                }
                guard=check;
                deadline=begin+ms;
            }
            // Spread the approved horizontal delta without rounding loss.
            // Return after six slots. An additional hold needs a new ticket
            // before its absolute deadline, otherwise Watch releases it.
            int count=Math.Min(ms/33,6), sent=0;
            for(int slot=1;slot<=count;slot++) {
                lock(gate) {
                    if(!down || fault || clock()>=deadline)
                        throw new InvalidOperationException("drive-late");
                    guard();
                    if(clock()>=deadline) throw new InvalidOperationException("drive-late");
                    int target=dx*slot/count;
                    if(target!=sent) turn(target-sent);
                    sent=target;
                }
                long remaining=begin+slot*33-clock();
                if(remaining>0) sleep((int)remaining);
            }
            lock(gate) {
                if(ms<=198) Release();
                if(fault || (ms>198 && (!down || clock()>=deadline)))
                    throw new InvalidOperationException("drive-interrupted");
                check();
                successful=true;
                return renewed;
            }
        } finally {
            if(!successful) Stop();
        }
    }
}
}
