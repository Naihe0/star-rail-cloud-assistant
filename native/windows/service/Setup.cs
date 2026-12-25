// One explicit interactive elevation for install, game review or removal. Protected binaries
// are embedded in this installer, never loaded from a caller-provided path.
using System;
using System.IO;
using System.Reflection;
using System.Collections.Generic;
using System.Linq;
using System.Diagnostics;
using System.Threading;
using System.Security.AccessControl;
using System.Security.Principal;
using System.ServiceProcess;
using System.ComponentModel;
namespace RailLocal {
internal static class Setup {
    static int step;
    static readonly string Probe=Path.Combine(RailInstall.State,"installing");
    static readonly string Verified=Path.Combine(RailInstall.State,"verified");
    static readonly string[] Images={RailInstall.Broker,RailInstall.Worker,RailInstall.Host};
    static void Folder(string path,bool service) {
        RailInstall.Check(!Directory.Exists(path) && !File.Exists(path),"installation-already-exists");
        var security=new DirectorySecurity();
        security.SetSecurityDescriptorSddlForm("O:BAD:P(A;OICI;FA;;;BA)(A;OICI;FA;;;SY)"+
            "(A;OICI;0x1200a9;;;"+RailInstall.Current+")"+(service?"(A;OICI;0x1200a9;;;LS)":""));
        Directory.CreateDirectory(path,security);
        GameTrust.RequireProtected(new DirectoryInfo(path));
    }
    static void Expand() {
        foreach(var path in Images) {
            using(var input=Assembly.GetExecutingAssembly().GetManifestResourceStream(Path.GetFileName(path)))
            using(var file=new FileStream(path,FileMode.CreateNew,FileAccess.Write,FileShare.None))input.CopyTo(file);
            GameTrust.RequireProtected(new FileInfo(path));
            using(var input=Assembly.GetExecutingAssembly().GetManifestResourceStream(Path.GetFileName(path)))
                RailInstall.Check(RailInstall.Hash(input)==RailInstall.Hash(path),"invalid-installation-binary");
        }
        File.WriteAllLines(RailInstall.Receipt,new[]{RailInstall.Version,RailInstall.Current,
            RailInstall.Hash(RailInstall.Host),RailInstall.Hash(RailInstall.Worker),RailInstall.Hash(RailInstall.Broker)});
        RailInstall.Check(RailInstall.Current==RailInstall.ReadOwner(),"wrong-installation-owner");
    }
    static void Clean() {
        // Refuse unknown entries or links. Never delete a folder recursively.
        GameTrust.Plain(RailInstall.Home);
        if(Directory.Exists(RailInstall.State)) {
            GameTrust.Plain(RailInstall.State);
            foreach(string file in new[]{"verified","installing","worker.log","pipe.json"}) {
                var path=Path.Combine(RailInstall.State,file);
                if(File.Exists(path)) { GameTrust.Plain(path); File.Delete(path); }
            }
            Directory.Delete(RailInstall.State,false);
        }
        foreach(var path in Images.Concat(new[]{GameTrust.Catalog,Path.Combine(RailInstall.Home,"folders.before"),
                Path.Combine(RailInstall.Home,"folders.after"),RailInstall.Receipt}))
            if(File.Exists(path)) { GameTrust.Plain(path);File.Delete(path); }
        Directory.Delete(RailInstall.Home,false);
    }
    static void Test() {
        File.WriteAllText(Probe,RailInstall.Version);
        using(var service=new ServiceController(RailInstall.ServiceName)) {
            service.Start();
            var clock=Stopwatch.StartNew();
            while(!File.Exists(Verified) && clock.ElapsedMilliseconds<30000)Thread.Sleep(125);
            service.WaitForStatus(ServiceControllerStatus.Stopped,TimeSpan.FromSeconds(10));
            service.Refresh();
            if(!File.Exists(Verified)) {
                using(var record=new System.Management.ManagementObject("Win32_Service.Name='StarRailDesktop'")) {
                    int error=Convert.ToInt32(record["ExitCode"]);
                    if(error!=0)throw new Win32Exception(error);
                }
                dynamic scheduler=Activator.CreateInstance(Type.GetTypeFromProgID("Schedule.Service",true));
                scheduler.Connect();
                int code=scheduler.GetFolder(@"\").GetTask(RailInstall.TaskName).LastTaskResult;
                if(code!=0)throw new Win32Exception(code);
            }
            RailInstall.Check(File.Exists(Verified) && File.ReadAllText(Verified)==RailInstall.Current,"service-probe-failed");
            for(int i=0;i<100 && Process.GetProcessesByName("RailWorker").Length!=0;i++)Thread.Sleep(100);
            RailInstall.RequireIdle();
            File.Delete(Probe);
        }
    }
    static void Install(bool protect) {
        step=10;
        RailInstall.Check(!Directory.Exists(RailInstall.Home),"existing-installation");
        var initial=GameTrust.Inventory(false,true,true);
        RailInstall.Check(!GameFolders.NeedsChange() || protect,"folder-choice-required");
        step=11;
        Folder(RailInstall.Home,true);
        bool service=false,action=false;
        try {
            Folder(RailInstall.State,false);
            step=12;
            Expand();
            File.WriteAllLines(GameTrust.Catalog,initial);
            step=13;
            RailInstall.RequireIdle();
            GameFolders.Apply(protect);
            step=14;
            GameTrust.Verify(true);
            step=15;
            Registration.Create();service=true;
            step=16;
            Registration.RegisterAction();action=true;
            step=17;
            Test();
            step=18;
            RailInstall.RequireIdle();
        }catch {
            int failure=step;
            try {
                step=30;
                if(action)Registration.RemoveAction();
                step=31;
                if(service)Registration.Remove();
                step=32;
                GameFolders.Restore();
                step=33;
                Clean();
                step=failure;
            }catch{throw;}
            throw;
        }
    }
    // Explicit interactive maintenance only. No path, digest or bytes are
    // supplied by the caller. Do not reinstall the broker or touch the ACLs.
    static void ReviewUpdate() {
        step=40;
        GameTrust.RequireProtected(new DirectoryInfo(RailInstall.Home));
        GameTrust.RequireProtected(new DirectoryInfo(RailInstall.State));
        GameTrust.RequireProtected(new FileInfo(GameTrust.Catalog));
        using(var catalog=File.OpenRead(GameTrust.Catalog))GameTrust.Single(catalog);
        RailInstall.Check(RailInstall.ReadOwner()==RailInstall.Current && !File.Exists(Probe) &&
            File.ReadAllText(Verified)==RailInstall.Current,"different-installation-owner");
        using(var service=new ServiceController(RailInstall.ServiceName))
            RailInstall.Check(service.Status==ServiceControllerStatus.Stopped,"service-still-active");
        GameFolders.CanRestore();
        step=41;
        string previous=RailInstall.Hash(GameTrust.Catalog);
        var next=GameTrust.Inventory(true,true,true);
        if(File.ReadAllLines(GameTrust.Catalog).SequenceEqual(next))return;
        step=42;
        string temp=Path.Combine(RailInstall.Home,"review-"+Guid.NewGuid().ToString("N"));
        string backup=temp+".previous";
        using(var stream=new FileStream(temp,FileMode.CreateNew,FileAccess.Write,FileShare.None))
        using(var writer=new StreamWriter(stream))foreach(string line in next)writer.WriteLine(line);
        try {
            GameTrust.RequireProtected(new FileInfo(temp));
            RailInstall.RequireIdle();
            RailInstall.Check(RailInstall.Hash(GameTrust.Catalog)==previous &&
                File.ReadAllLines(temp).SequenceEqual(next),"changed-during-review");
            File.Replace(temp,GameTrust.Catalog,backup);
            try {
                step=43;
                GameTrust.RequireProtected(new FileInfo(GameTrust.Catalog));
                GameTrust.Verify(true);
                RailInstall.RequireIdle();
            } catch {
                step=44;
                File.Replace(backup,GameTrust.Catalog,null);
                RailInstall.Check(RailInstall.Hash(GameTrust.Catalog)==previous,"restoration-needs-review");
                step=43;
                throw;
            }
            File.Delete(backup);
        } finally {
            if(File.Exists(temp))File.Delete(temp);
        }
    }
    static void Remove() {
        step=20;
        GameTrust.RequireProtected(new DirectoryInfo(RailInstall.Home));
        RailInstall.Check(RailInstall.ReadOwner()==RailInstall.Current,"different-installation-owner");
        GameFolders.CanRestore();
        step=21;
        Registration.RemoveAction();
        Registration.Remove();
        step=22;
        GameFolders.Restore();
        step=23;
        Clean();
    }
    static int Main(string[] args) {
        step=1;
        if(args.Length!=1 || !new[]{"install","install-protect-original","remove","verify","preflight","reviewupdate"}.Contains(args[0]))return 2;
        try {
            if(!Environment.UserInteractive || Process.GetCurrentProcess().SessionId!=RailInstall.ConsoleSession())return 3;
            if(args[0]=="preflight") {
                GameTrust.Inventory(false,true,true);
                return GameFolders.NeedsChange()?5:0;
            }
            if(args[0]=="verify") {
                RailInstall.Check(RailInstall.Current==RailInstall.ReadOwner(),"other-installation");
                GameTrust.Verify(true);
                return 0;
            }
            if(!RailInstall.IsAdmin())return 4;
            using(var stream=Assembly.GetExecutingAssembly().GetManifestResourceStream("owner.txt"))
                RailInstall.Check(new StreamReader(stream).ReadToEnd()==RailInstall.Current,"wrong-consenting-user");
            RailInstall.RequireIdle();
            Isolation.CheckParent();
            if(args[0]=="reviewupdate")ReviewUpdate();
            else if(args[0]=="remove")Remove();
            else {
                ProfileGuard.RequireTrialProfile();
                Install(args[0]=="install-protect-original");
            }
            return 0;
        }catch(Exception e) {
            var w=e as Win32Exception;
            int known=Array.IndexOf(new[]{"game-update-requires-review","writable-game-path","unexpected-game-owner",
                "unsigned-game-component","unexpected-game-publisher","linked-game-file","linked-game-entry",
                "folder-permissions-changed","service-probe-failed","restoration-needs-review"},e.Message);
            if(known>=0)return 100000*step+81000+known;
            return 100000*step+((w==null?e.HResult:w.NativeErrorCode)&65535);
        }
    }
}
}
