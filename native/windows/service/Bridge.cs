using System;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.ServiceProcess;
using System.Threading;
namespace RailLocal {
// The ordinary host publishes data in the user's workspace. An elevated
// worker never creates, deletes or appends files there, including on errors.
internal sealed class DesktopRelay {
    long offset;
    string published;
    static readonly string Log=Path.Combine(RailInstall.State,"worker.log");
    static readonly string Pipe=Path.Combine(RailInstall.State,"pipe.json");
    internal DesktopRelay() {
        if(File.Exists(Log))offset=new FileInfo(Log).Length;
    }
    internal static int Request() {
        RailInstall.RequireParticipant(RailInstall.Host,false);
        RailInstall.Check(Isolation.ConsoleId()==Isolation.Id,"ordinary-console-host-required");
        if(Process.GetProcessesByName("RailWorker").Any(p=>p.SessionId==Isolation.Id))
            throw new InvalidOperationException("other-launcher-present");
        var caller=Process.GetCurrentProcess();
        using(var service=new ServiceController(RailInstall.ServiceName)) {
            RailInstall.Check(service.Status==ServiceControllerStatus.Stopped,"service-busy");
            service.Start();
        }
        var timer=Stopwatch.StartNew();
        while(timer.ElapsedMilliseconds<24000) {
            var found=Process.GetProcessesByName("RailWorker").Where(p=>p.SessionId==Isolation.Id).ToArray();
            if(found.Length>0) {
                RailInstall.Check(found.Length==1 && found[0].StartTime>=caller.StartTime,"new-launcher-required");
                return found[0].Id;
            }
            Thread.Sleep(100);
        }
        throw new InvalidOperationException("service-launch-timeout");
    }
    internal void Sync(string dir,string trial,int child) {
        try {
            if(File.Exists(Log)) {
                using(var file=new FileStream(Log,FileMode.Open,FileAccess.Read,FileShare.ReadWrite)) {
                    if(file.Length<offset)offset=0;
                    file.Position=offset;
                    string delta=new StreamReader(file).ReadToEnd();
                    int end=delta.LastIndexOf('\n');
                    if(end>=0) {
                        string chunk=delta.Substring(0,end+1);
                        Isolation.AppendLog(Path.Combine(dir,"worker.log"),chunk);
                        offset+=System.Text.Encoding.UTF8.GetByteCount(chunk);
                    }
                }
            }
            if(child<=0 || trial==null)return;
            string target=Path.Combine(dir,"pipe.json");
            if(File.Exists(Pipe)) {
                if(published!=null)return;
                string content=File.ReadAllText(Pipe);
                if(!content.EndsWith("}",StringComparison.Ordinal) ||
                    !Process.GetProcessesByName("StarRail").Any(p=>p.SessionId==child))return;
                var serializer=new System.Web.Script.Serialization.JavaScriptSerializer();
                var record=serializer.Deserialize<System.Collections.Generic.Dictionary<string,object>>(content);
                if((int)record["session"]!=child || (int)record["parent"]!=Isolation.Id ||
                    (string)record["epoch"]!=Isolation.Epoch(child).ToString() || (bool)record["replay"])return;
                string tmp=Path.Combine(dir,"relay-"+Guid.NewGuid().ToString("N")+".tmp");
                File.WriteAllText(tmp,content);
                File.Move(tmp,target);
                published=content;
                File.Delete(trial);
            } else if(published!=null) {
                if(File.Exists(target) && File.ReadAllText(target)==published)File.Delete(target);
                published=null;
            }
        } catch(IOException) { /* A writer can still own the file. Retry on the next host tick. */ }
    }
}
}
