using System;
using System.IO;
using System.IO.Pipes;
using System.Diagnostics;
using System.Text;
using System.Threading;

namespace RailLocal {
// Link the real pipe server to an in-memory fake client. No desktop or input APIs.
internal static partial class Worker {
    static readonly string Dir=AppDomain.CurrentDomain.BaseDirectory;
    static readonly Process game=Process.GetCurrentProcess();
    static readonly int parent=game.SessionId, child=parent+1;
    static readonly IntPtr replayHandle=IntPtr.Zero;
    const long epoch=1;
    static readonly ManualResetEventSlim ready=new ManualResetEventSlim();
    static readonly ManualResetEventSlim stopped=new ManualResetEventSlim();
    static readonly FakeForward forward=new FakeForward();
    static string ticket;
    static int frames,actions,guideRequests;
    static Exception fault;
    sealed class FakeForward {
        internal bool Active {get{return false;}}
        internal void Watch(){}
        internal void Stop(){stopped.Set();}
    }
    static void Guard(){}
    static void Note(string line){if(line=="worker-ready")ready.Set();}
    static void GameWindow(){throw new Exception("no game");}
    static bool CloseGameBehindGuide(){
        if(ticket!=null)throw new Exception("a shutdown request must consume the previous ticket");
        guideRequests++;
        return false;
    }
    static object Brake(){throw new Exception("no brake");}
    static object Drive(string line){throw new Exception("no drive");}
    static void AfterFrame(){throw new Exception("no replay");}
    static object Capture(int width){
        ticket="frame-"+(++frames);
        return new {ok=true,ticket=ticket,width=width};
    }
    static void Act(string[] parts){
        if(parts.Length!=1 || parts[0]!="simulate")throw new Exception("no real actions");
        actions++;
    }
    static void Request(string pipe,string request,string expected,bool confirm) {
        using(var client=new NamedPipeClientStream(".",pipe,PipeDirection.InOut)){
            client.Connect(2000);
            var message=Encoding.ASCII.GetBytes(request+"\n");
            client.Write(message,0,message.Length);
            string line=new StreamReader(client).ReadLine();
            if(line==null || !line.Contains(expected))throw new Exception("unexpected response");
            if(confirm)client.Write(new byte[]{49},0,1);
        }
    }
    public static int Main() {
        try {
            var thread=new Thread(()=>{try{Serve();}catch(Exception e){fault=e;ready.Set();}});
            thread.IsBackground=true;
            thread.Start();
            if(!ready.Wait(3000))throw new Exception("server timeout");
            if(fault!=null)throw fault;
            string location=Path.Combine(Dir,"pipe.json");
            string pipe=Json.Deserialize<System.Collections.Generic.Dictionary<string,object>>(File.ReadAllText(location))["pipe"].ToString();
            for(int i=0;i<3;i++){
                stopped.Reset();
                Request(pipe,"frame 1200","frame-"+(i+1),false);
                if(!stopped.Wait(2500)||ticket!=null)throw new Exception("stale ticket");
            }
            Request(pipe,"frame 1200","frame-4",true);
            Request(pipe,"close-behind-guide","\"ok\":false",true);
            if(guideRequests!=1 || ticket!=null || actions!=0)throw new Exception("invalid shutdown dispatch");
            Request(pipe,"frame 1200","frame-5",true);
            Request(pipe,"simulate","\"ok\":true",false);
            if(!thread.Join(3000))throw new Exception("missing action acknowledgement did not stop server");
            if(fault!=null)throw fault;
            if(frames!=5||actions!=1||ticket!=null||File.Exists(location))throw new Exception("unsafe recovery");
            Console.WriteLine("verified");
            return 0;
        } catch(Exception e) {
            Console.Error.WriteLine(fault??e);
            return 1;
        }
    }
}
}
