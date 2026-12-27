using System;
using System.IO;
using System.IO.Pipes;
using System.Runtime.InteropServices;
using System.Diagnostics;
using System.Security.AccessControl;
using System.Security.Principal;
using System.Text;
using System.Web.Script.Serialization;
using Microsoft.Win32.SafeHandles;

namespace RailLocal {
internal static partial class Worker {
    [DllImport("kernel32.dll",SetLastError=true)]
    static extern bool GetNamedPipeClientSessionId(SafePipeHandle pipe,out int session);
    static readonly JavaScriptSerializer Json=new JavaScriptSerializer {MaxJsonLength=12000000};

    static object Execute(string line,ref bool done) {
        if(line=="brake" && replayHandle==IntPtr.Zero) return Brake();
        Guard();
        if(line.StartsWith("drive ",StringComparison.Ordinal)) return Drive(line);
        if(line=="frame" || line.StartsWith("frame ",StringComparison.Ordinal)) {
            int width=0;
            if (line!="frame" && (!int.TryParse(line.Substring(6),out width) || width<768 || width>4096))
                throw new InvalidOperationException("invalid-request-width");
            var result=Capture(width);
            if(replayHandle!=IntPtr.Zero) AfterFrame();
            return result;
        }
        if(forward.Active) forward.Stop();
        if(line=="status") {
            string status="active";
            try {GameWindow();}
            catch (InvalidOperationException e) {status=e.Message;}
            return new {ok=true, status=status,session=child,pid=game.Id,parent=parent,epoch=epoch.ToString(),replay=replayHandle!=IntPtr.Zero};
        }
        if(line=="stop") {done=true;ticket=null;return new { ok=true };}
        if(line=="close-behind-guide" && replayHandle==IntPtr.Zero) {
            ticket=null;
            return new {ok=CloseGameBehindGuide()};
        }
        if(line=="close-game" && replayHandle==IntPtr.Zero) {
            ticket=null;
            GameWindow();
            return new {ok=game.CloseMainWindow()};
        }
        Act(line.Split(' '));
        return new {ok=true,session=child,pid=game.Id,parent=parent,epoch=epoch.ToString(),replay=replayHandle!=IntPtr.Zero};
    }
    static void Serve() {
        string id="RailLocal-"+Guid.NewGuid().ToString("N");
        var policy=new PipeSecurity();
        policy.SetAccessRuleProtection(true,false);
        policy.AddAccessRule(new PipeAccessRule(new SecurityIdentifier(WellKnownSidType.NetworkSid,null),
            PipeAccessRights.FullControl,AccessControlType.Deny));
        policy.AddAccessRule(new PipeAccessRule(WindowsIdentity.GetCurrent().User,
            PipeAccessRights.ReadWrite|PipeAccessRights.CreateNewInstance|PipeAccessRights.Synchronize,AccessControlType.Allow));
        var active=Stopwatch.StartNew();
        bool replay=replayHandle!=IntPtr.Zero;
        string location=Path.Combine(Dir,replay?"replay.json":"pipe.json");
#if RAIL_SERVICE
        if(replay || !IsElevated())throw new InvalidOperationException("service-game-only");
        location=Path.Combine(RailInstall.State,"pipe.json");
#endif
        bool done=false;
        using(var watchdog=new System.Threading.Timer(state=>forward.Watch(),null,12,12))
        using(var server=new NamedPipeServerStream(id,PipeDirection.InOut,1,PipeTransmissionMode.Byte,
            PipeOptions.Asynchronous,4096,65536,policy)) {
            File.WriteAllText(location,Json.Serialize(new {pipe=id,session=child,parent=parent,pid=game.Id,epoch=epoch.ToString(),replay=replay}));
            Note("worker-ready");
            try {
                while(!done && !game.HasExited && active.Elapsed.TotalMinutes<(replay?2:20)) {
                    Guard();
                    var wait=server.BeginWaitForConnection(null,null);
                    using(var handle=wait.AsyncWaitHandle) {
                        while(!handle.WaitOne(1000)) {
                            if(game.HasExited || active.Elapsed.TotalMinutes>=(replay?2:20)) return;
                            Guard();
                        }
                        server.EndWaitForConnection(wait);
                    }
                    bool inputPending=false;
                    try {
                        int source;
                        if(!GetNamedPipeClientSessionId(server.SafePipeHandle,out source) || source!=parent) continue;
                        byte[] bytes=new byte[256];
                        int used=0;
                        while(used<bytes.Length && Array.IndexOf(bytes,(byte)10,0,used)<0) {
                            var read=server.ReadAsync(bytes,used,bytes.Length-used);
                            if(!read.Wait(2500) || read.Result==0) throw new IOException("incomplete request");
                            used+=read.Result;
                        }
                        if(used==0 || bytes[used-1]!=10) throw new IOException("bad request");
                        string line=Encoding.ASCII.GetString(bytes,0,used-1);
                        // A read can be repeated with a fresh ticket. An unacknowledged
                        // action must stop the worker, since the game may have received it.
                        inputPending=line!="status" && line!="frame" && !line.StartsWith("frame ",StringComparison.Ordinal);
                        object answer;
                        try { answer=Execute(line,ref done);active.Restart(); }
                        catch (InvalidOperationException e) {
                            ticket=null;
                            forward.Watch();
                            try { forward.Stop(); } catch(InvalidOperationException) { done=true; }
                            answer=new {ok=false,error=e.Message};
                        }
                        byte[] output=Encoding.UTF8.GetBytes(Json.Serialize(answer)+"\n");
                        if(!server.WriteAsync(output,0,output.Length).Wait(5000)) throw new IOException("write timeout");
                        var ack=server.ReadAsync(bytes,0,1);
                        if(!ack.Wait(2500) || ack.Result!=1 || bytes[0]!=49) throw new IOException("missing reply acknowledgement");
                    } catch (IOException) { ticket=null;forward.Stop();if(inputPending) done=true; }
                    catch (AggregateException) { ticket=null;forward.Stop();if(inputPending) done=true; }
                    // EndWaitForConnection succeeded. Framework reports IsConnected=false
                    // for a broken pipe, but it still requires Disconnect before the next wait.
                    finally {server.Disconnect();}
                }
            } finally {
                try { forward.Stop(); }
                finally {File.Delete(location);Note("worker-exit");}
            }
        }
    }
}
}
