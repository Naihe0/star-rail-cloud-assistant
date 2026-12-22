// Demand start only. The service is LocalService, never an interactive account.
// Windows authenticates SERVICE_START. Only this service SID receives execute
// permission on the installer-owned, triggerless, single-action launch task.
using System;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.ServiceProcess;
using System.Threading;
namespace RailLocal {
internal sealed class RailDesktopService : ServiceBase {
    RailDesktopService() {
        ServiceName=RailInstall.ServiceName;
        CanStop=true;
        AutoLog=false;
    }
    protected override void OnStart(string[] args) {
        RailInstall.Check(args.Length==0 && RailInstall.Current==RailInstall.LocalService &&
            Process.GetCurrentProcess().SessionId==0 && !RailInstall.IsAdmin() &&
            RailInstall.Same(Process.GetCurrentProcess().MainModule.FileName,RailInstall.Broker),"unexpected-start");
        // Hide no launch failures. A stopped service alone is never evidence
        // of success; the caller must authenticate the new process and pipe.
        ThreadPool.QueueUserWorkItem(delegate {
            try { Dispatch(); }
            catch(Exception error) { ExitCode=error.HResult & 0xffff; if(ExitCode==0)ExitCode=1; }
            finally { Stop(); }
        });
    }
    static void Dispatch() {
        int session=RailInstall.ConsoleSession();
        RailInstall.Check(session>0,"no-active-console");
        string owner=RailInstall.ReadOwner();
        dynamic scheduler=Activator.CreateInstance(Type.GetTypeFromProgID("Schedule.Service",true));
        scheduler.Connect();
        dynamic task=scheduler.GetFolder(@"\").GetTask(RailInstall.TaskName);
        dynamic def=task.Definition;
        RailInstall.Check((bool)task.Enabled && (int)def.Triggers.Count==0 && (int)def.Actions.Count==1 &&
            (int)def.Principal.LogonType==3 && (int)def.Principal.RunLevel==1,"invalid-launch-task");
        string user=def.Principal.UserId;
        if(!user.StartsWith("S-1-",StringComparison.Ordinal))
            user=new System.Security.Principal.NTAccount(user).Translate(typeof(System.Security.Principal.SecurityIdentifier)).Value;
        dynamic a=def.Actions.Item(1);
        RailInstall.Check(user==owner && (int)a.Type==0 && RailInstall.Same((string)a.Path,RailInstall.Worker) &&
            RailInstall.Same((string)a.WorkingDirectory,RailInstall.Home) && (string)a.Arguments==RailInstall.Action &&
            session==RailInstall.ConsoleSession(),"unexpected-launch-target");
        // No task parameters, no task edits, no arbitrary session or user from the caller.
        task.RunEx(null,4,session,"");
    }
    static int Main(string[] args) {
        if(args.Length!=0 || Environment.UserInteractive)return 2;
        ServiceBase.Run(new RailDesktopService());
        return 0;
    }
}
}
