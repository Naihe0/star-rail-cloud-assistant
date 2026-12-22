// Only the interactive installer contains registration code.
using System;
using System.ComponentModel;
using System.Runtime.InteropServices;
using System.Security.AccessControl;
using System.Security.Principal;
using System.ServiceProcess;
namespace RailLocal {
internal static class Registration {
    [DllImport("advapi32.dll",CharSet=CharSet.Unicode,SetLastError=true)]
    static extern IntPtr OpenSCManager(string machine,string database,uint access);
    [DllImport("advapi32.dll",CharSet=CharSet.Unicode,SetLastError=true)]
    static extern IntPtr CreateService(IntPtr manager,string name,string display,uint access,uint type,uint start,
        uint error,string executable,string group,IntPtr tag,string depends,string account,string password);
    [DllImport("advapi32.dll",CharSet=CharSet.Unicode,SetLastError=true)]
    static extern IntPtr OpenService(IntPtr manager,string name,uint access);
    [DllImport("advapi32.dll",SetLastError=true)]
    static extern bool DeleteService(IntPtr service);
    [DllImport("advapi32.dll",SetLastError=true)]
    static extern bool CloseServiceHandle(IntPtr handle);
    [DllImport("advapi32.dll",SetLastError=true,CharSet=CharSet.Unicode)]
    static extern bool ChangeServiceConfig2(IntPtr service,int option,ref int data);
    [DllImport("advapi32.dll",SetLastError=true)]
    static extern bool SetServiceObjectSecurity(IntPtr service,int info,byte[] descriptor);
    static void Require(bool ok) {if(!ok)throw new Win32Exception();}
    internal static void Create() {
        // SERVICE_WIN32_OWN_PROCESS, SERVICE_DEMAND_START; no startup trigger,
        // no LocalSystem account and no password.
        var manager=OpenSCManager(null,null,3);
        Require(manager!=IntPtr.Zero);
        try {
            var handle=CreateService(manager,RailInstall.ServiceName,RailInstall.Product,0x00050002,
                0x10,3,1,"\""+RailInstall.Broker+"\"",null,IntPtr.Zero,null,@"NT AUTHORITY\LocalService",null);
            Require(handle!=IntPtr.Zero);
            try {
                int ownSid=1;
                Require(ChangeServiceConfig2(handle,5,ref ownSid));
                // Only the local owner can request/query. Configuration,
                // ownership and DACL edits remain administrative operations.
                var dacl=new RawSecurityDescriptor("D:P(D;;0xF01FF;;;NU)(A;;0xF01FF;;;SY)(A;;0xF01FF;;;BA)(A;;CCLCRPRC;;;"+
                    RailInstall.Current+")");
                byte[] data=new byte[dacl.BinaryLength];
                dacl.GetBinaryForm(data,0);
                Require(SetServiceObjectSecurity(handle,4,data));
            }catch{DeleteService(handle);throw;}
            finally{CloseServiceHandle(handle);}
        }finally{CloseServiceHandle(manager);}
    }
    internal static void Remove() {
        var manager=OpenSCManager(null,null,1);
        Require(manager!=IntPtr.Zero);
        try {
            var handle=OpenService(manager,RailInstall.ServiceName,0x10000);
            if(handle==IntPtr.Zero && Marshal.GetLastWin32Error()==1060)return;
            Require(handle!=IntPtr.Zero);
            try { Require(DeleteService(handle)); }
            finally {CloseServiceHandle(handle);}
        }finally{CloseServiceHandle(manager);}
    }
    internal static string ServiceSid() {
        return new NTAccount("NT SERVICE",RailInstall.ServiceName).Translate(typeof(SecurityIdentifier)).Value;
    }
    static dynamic Scheduler() {
        dynamic scheduler=Activator.CreateInstance(Type.GetTypeFromProgID("Schedule.Service",true));
        scheduler.Connect();
        return scheduler;
    }
    internal static void RegisterAction() {
        dynamic scheduler=Scheduler();
        dynamic task=scheduler.NewTask(0);
        task.RegistrationInfo.Description="Star Rail Assistant: only start a verified desktop game after isolation checks. On demand, no triggers.";
        task.Principal.UserId=RailInstall.Current;
        task.Principal.LogonType=3; // the already signed-in user; no credentials
        task.Principal.RunLevel=1;
        task.Settings.AllowDemandStart=true;
        task.Settings.DisallowStartIfOnBatteries=false;
        task.Settings.StopIfGoingOnBatteries=false;
        task.Settings.MultipleInstances=2;
        task.Settings.ExecutionTimeLimit="PT20M";
        task.Settings.StartWhenAvailable=false;
        task.Settings.Enabled=true;
        dynamic launch=task.Actions.Create(0);
        launch.Path=RailInstall.Worker;
        launch.WorkingDirectory=RailInstall.Home;
        launch.Arguments=RailInstall.Action;
        // TASK_CREATE | TASK_DONT_ADD_PRINCIPAL_ACE. The ordinary account can
        // inspect but cannot edit or run this action directly.
        string acl="O:BAG:SYD:P(A;;FA;;;SY)(A;;FA;;;BA)(A;;FR;;;"+RailInstall.Current+")(A;;FRFX;;;"+ServiceSid()+")";
        scheduler.GetFolder(@"\").RegisterTaskDefinition(RailInstall.TaskName,task,0x12,RailInstall.Current,null,3,acl);
    }
    internal static void RemoveAction() {
        dynamic root=Scheduler().GetFolder(@"\");
        try {
            dynamic task=root.GetTask(RailInstall.TaskName);
            dynamic def=task.Definition;
            RailInstall.Check((int)def.Actions.Count==1 && (int)def.Triggers.Count==0 &&
                RailInstall.Same((string)def.Actions.Item(1).Path,RailInstall.Worker) &&
                (string)def.Actions.Item(1).Arguments==RailInstall.Action,"changed-action");
            root.DeleteTask(RailInstall.TaskName,0);
        } catch(COMException ex) { if((ex.HResult & 65535)!=2)throw; }
    }
}
}
