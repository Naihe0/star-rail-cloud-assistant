// Ordinary executables with private test pipes. No OS login, elevation,
// scheduled tasks or game. The tested gate and its process checks are real.
using System;
using System.Diagnostics;
using System.IO;
using System.IO.Pipes;
using System.Security.Principal;
using System.Threading;
using RailLocal;

class PreparedGateTests {
    static void Require(bool ok,string label) {if(!ok)throw new Exception(label);}
    static int Client(string name,int pid,string mode) {
        try {
            using(var client=new NamedPipeClientStream(".",name,PipeAccessRights.ReadWrite,
                    PipeOptions.Asynchronous,TokenImpersonationLevel.Identification,HandleInheritability.None)){
                client.Connect(2400);
                VendorLink.VerifyServer(client,mode=="wrong-server"?pid+1:pid);
                client.WriteByte(mode=="wrong-byte"?VendorLink.Close:VendorLink.Ok);
                VendorLink.Expect(client,VendorLink.Ok,3000);
                return mode=="nonzero"?1:0;
            }
        }catch{return 3;}
    }
    static void Exercise(string mode) {
        int me=Process.GetCurrentProcess().Id;
        int session=Process.GetCurrentProcess().SessionId;
        string exe=Process.GetCurrentProcess().MainModule.FileName;
        string name="Rail.Test."+Guid.NewGuid().ToString("N");
        using(var life=VendorGuard.Listen(name+".host"))
        using(var owner=new NamedPipeClientStream(".",name+".host",PipeAccessRights.ReadWrite,
                PipeOptions.Asynchronous,TokenImpersonationLevel.Identification,HandleInheritability.None)) {
            var wait=life.BeginWaitForConnection(null,null);
            owner.Connect(2500);
            life.EndWaitForConnection(wait);
            var closed=life.ReadAsync(new byte[1],0,1);
            if(mode=="timeout"||mode=="drop"||mode=="unexpected"){
                if(mode=="drop")owner.Dispose();
                if(mode=="unexpected")owner.WriteByte(VendorLink.Ok);
                var watch=Stopwatch.StartNew();
                Require(!PreparedTestGate.Wait(name,closed,session,exe,0,mode=="timeout"?70:3000),mode);
                Require(watch.ElapsedMilliseconds<1800,mode+" slow");
                return;
            }
            long after=DateTime.UtcNow.AddSeconds(mode=="stale"?60:-1).ToFileTimeUtc();
            var task=new ProcessStartInfo(exe,name+" "+me+" "+mode){UseShellExecute=false,CreateNoWindow=true};
            using(var child=Process.Start(task)) {
                bool ok=false;
                try{ok=PreparedTestGate.Wait(name,closed,session+(mode=="other"?1:0),mode=="different-image"?exe+".other":exe,after,3500);}
                catch(InvalidOperationException){if(mode=="success")throw;}
                catch(IOException){if(mode=="success")throw;}
                Require(child.WaitForExit(4000),"timeout "+mode);
                Require(ok==(mode=="success"),"unexpected gate decision "+mode+" client "+child.ExitCode);
                if(mode=="success" || mode=="nonzero")Require(child.ExitCode==(ok?0:1),"code "+mode);
            }
        }
    }
    public static int Main(string[] args) {
        if(args.Length==3)return Client(args[0],int.Parse(args[1]),args[2]);
        foreach(string mode in new[]{"success","timeout","drop","unexpected","other","stale","different-image","wrong-server","wrong-byte","nonzero"}) {
            try { Exercise(mode); }
            catch(Exception e){
                Console.Error.WriteLine(mode+" "+e.GetType().Name+" "+e.HResult.ToString("X8"));
                try { Console.Error.WriteLine(e.Message); }catch{}
                Console.Error.WriteLine(e.StackTrace);
                return 1;
            }
            Console.WriteLine("pass "+mode);
        }
        return 0;
    }
}
