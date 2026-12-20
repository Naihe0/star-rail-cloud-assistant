// The guard accepts no caller-supplied task names, paths, arguments or XML.
// Preview, the ordinary host and the elevated helper use the same identity checks.
using System;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Security.Principal;
using System.Text;
using System.Threading;
using System.Xml;

namespace RailLocal {
internal sealed class VendorTask {
    internal readonly string Full, Shape;
    internal readonly bool Enabled;
    internal readonly long LastRun;
    internal VendorTask(bool enabled,string full,string shape,long lastRun) {
        Enabled=enabled; Full=full; Shape=shape; LastRun=lastRun;
    }
    internal static string Hash(string value) {
        using(var sha=SHA256.Create())
            return BitConverter.ToString(sha.ComputeHash(Encoding.UTF8.GetBytes(value))).Replace("-","");
    }
    internal static string Snapshot(VendorTask[] tasks) {
        return String.Join("|",tasks.Select(t=>t==null ? "missing" : (t.Enabled?"on:":"off:")+t.Full));
    }
    internal static void Require(bool valid) {
        if(!valid) throw new InvalidOperationException("vendor-task-unverified");
    }
}
internal interface IVendorTasks {
    VendorTask Read(int index);
    void Set(int index,VendorTask expected,bool enabled,Action beforeWrite);
}
internal sealed class WindowsVendorTasks : IVendorTasks,IDisposable {
    static readonly string[] Names={ "AIMemoryBoost","NoiseCancelingEngine" };
    static readonly string[] Folders={ @"\",@"\ASUS" };
    readonly object scheduler;
    internal WindowsVendorTasks() {
        scheduler=Activator.CreateInstance(Type.GetTypeFromProgID("Schedule.Service",true));
        Call(scheduler,"Connect");
    }
    public void Dispose() { Marshal.ReleaseComObject(scheduler); }
    static object Call(object obj,string name,params object[] args) {
        return obj.GetType().InvokeMember(name,BindingFlags.InvokeMethod,null,obj,args);
    }
    static object Get(object obj,string name) {
        return obj.GetType().InvokeMember(name,BindingFlags.GetProperty,null,obj,null);
    }
    static void Require(bool ok) { VendorTask.Require(ok); }
    // Refuse same-name replacements, other users, extra actions/triggers and launch arguments.
    internal static void Validate(int i,string path,XmlDocument doc,string sid) {
        Require(String.Equals(path,Folders[i].TrimEnd('\\')+@"\"+Names[i],StringComparison.OrdinalIgnoreCase));
        var ns=new XmlNamespaceManager(doc.NameTable);
        ns.AddNamespace("t","http://schemas.microsoft.com/windows/2004/02/mit/task");
        Func<string,XmlNode> node=p=>doc.SelectSingleNode("/t:Task/"+p,ns);
        Func<string,string> value=p=>node(p)==null ? "" : node(p).InnerText;
        foreach(string kind in new[]{"Actions","Triggers","Principals"})
            Require(doc.SelectNodes("/t:Task/t:"+kind+"/*",ns).Count==1);
        const string trigger="t:Triggers/t:LogonTrigger";
        const string user="t:Principals/t:Principal/";
        const string action="t:Actions/t:Exec/";
        string expected=i==0 ? Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles),
            @"GIGABYTE\AIMemoryBoostModule\GbtVarDumpCmd.exe") :
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86),
            @"ASUS\ArmouryDevice\dll\MBLedSDK\NoiseCancelingEngine.exe");
        string cmd=value(action+"t:Command");
        Require(String.Equals(cmd,expected,StringComparison.OrdinalIgnoreCase) ||
            String.Equals(cmd,"\""+expected+"\"",StringComparison.OrdinalIgnoreCase));
        Require(value(action+"t:Arguments")=="" && value(action+"t:WorkingDirectory")=="" &&
            node(trigger)!=null && value(trigger+"/t:UserId")=="" && node(trigger+"/t:Repetition")==null &&
            (node(trigger+"/t:Enabled")==null || value(trigger+"/t:Enabled")=="true") &&
            value(trigger+"/t:Delay")== (i==0 ? "PT1S":"") && value(user+"t:RunLevel")=="HighestAvailable");
        if(i==0) Require(value(user+"t:UserId")==sid && value(user+"t:LogonType")=="InteractiveToken");
        else Require(value(user+"t:GroupId")=="S-1-5-32-545");
    }
    static VendorTask Inspect(int i,object task) {
        var xml=new XmlDocument { XmlResolver=null };
        string raw=(string)Get(task,"Xml");
        xml.LoadXml(raw);
        using(var id=WindowsIdentity.GetCurrent()) Validate(i,(string)Get(task,"Path"),xml,id.User.Value);
        var flag=xml.SelectSingleNode("/*[local-name()='Task']/*[local-name()='Settings']/*[local-name()='Enabled']");
        bool enabled=(bool)Get(task,"Enabled");
        VendorTask.Require(flag==null ? enabled : XmlConvert.ToBoolean(flag.InnerText)==enabled);
        if(flag!=null) flag.ParentNode.RemoveChild(flag);
        return new VendorTask(enabled,VendorTask.Hash(raw),VendorTask.Hash(xml.OuterXml),
            ((DateTime)Get(task,"LastRunTime")).Ticks);
    }
    object Open(int i) {
        object folder=null;
        try {
            folder=Call(scheduler,"GetFolder",Folders[i]);
            return Call(folder,"GetTask",Names[i]);
        } catch(Exception e) {
            // No access or unavailable scheduler must never mean "not installed".
            int code=e.GetBaseException().HResult;
            if(code==unchecked((int)0x80070002)||code==unchecked((int)0x80070003))return null;
            throw;
        } finally { if(folder!=null)Marshal.ReleaseComObject(folder); }
    }
    public VendorTask Read(int i) {
        object task=Open(i);
        if(task==null)return null;
        try { return Inspect(i,task); }
        finally { Marshal.ReleaseComObject(task); }
    }
    public void Set(int i,VendorTask expected,bool enabled,Action beforeWrite) {
        object task=Open(i);
        Require(task!=null);
        try {
            var current=Inspect(i,task);
            Require(current.Full==expected.Full && current.Enabled!=enabled);
            if(beforeWrite!=null)beforeWrite();
            task.GetType().InvokeMember("Enabled",BindingFlags.SetProperty,null,task,new object[]{enabled});
        } finally { Marshal.ReleaseComObject(task); }
    }
}

public sealed class VendorPreview {
    public bool ReadOnly { get { return true; } }
    public int WouldPause { get; private set; }
    public int Disabled { get; private set; }
    public int Missing { get; private set; }
    public int Unknown { get; private set; }
    public static VendorPreview Preview() {
        using(var store=new WindowsVendorTasks())return Inspect(store);
    }
    internal static VendorPreview Inspect(IVendorTasks store) {
        var counts=new VendorPreview();
        for(int i=0;i<2;i++){
            try {
                var task=store.Read(i);
                if(task==null)counts.Missing++;
                else if(task.Enabled)counts.WouldPause++;
                else counts.Disabled++;
            } catch {counts.Unknown++;}
        }
        return counts;
    }
}

// The only mutation is the Enabled bit of a previously enabled, verified task.
// Ownership is recorded BEFORE writing. Restore each independently after a partial failure.
internal sealed class VendorChange {
    readonly IVendorTasks store;
    readonly VendorTask[] before;
    readonly bool[] owned=new bool[2];
    readonly VendorTask[] paused=new VendorTask[2];
    internal VendorChange(IVendorTasks store) {
        this.store=store;
        before=ReadBoth(store);
    }
    internal static VendorTask[] ReadBoth(IVendorTasks store) {
        return new[]{store.Read(0),store.Read(1)};
    }
    internal string Signature { get {return VendorTask.Hash(VendorTask.Snapshot(before));} }
    internal void Pause(string expected) {
        VendorTask.Require(expected==Signature && before.Any(t=>t!=null && t.Enabled));
        for(int i=0;i<2;i++){
            var t=before[i];
            if(t==null||!t.Enabled)continue;
            // Recheck on the same COM handle before claiming the write. A
            // user's intervening disable must not be undone on rollback.
            store.Set(i,t,false,()=>{owned[i]=true;});
            paused[i]=store.Read(i);
            VendorTask.Require(paused[i]!=null && !paused[i].Enabled && paused[i].Shape==t.Shape);
        }
        VerifyPaused(before,ReadBoth(store));
    }
    internal static void VerifyPaused(VendorTask[] original,VendorTask[] now) {
        for(int i=0;i<2;i++) {
            var a=original[i];var b=now[i];
            VendorTask.Require(a==null ? b==null : b!=null && !b.Enabled && a.Shape==b.Shape &&
                a.LastRun==b.LastRun && (a.Enabled || b.Full==a.Full));
        }
    }
    internal bool Restore() {
        for(int i=1;i>=0;i--){
            if(!owned[i])continue;
            for(int attempt=0;attempt<5;attempt++){
                try {
                    var cur=store.Read(i);
                    if(cur==null)break;
                    if(!cur.Enabled){
                        if(cur.Shape!=before[i].Shape || (paused[i]!=null && cur.Full!=paused[i].Full))break;
                        store.Set(i,cur,true,null);
                        cur=store.Read(i);
                    }
                    if(cur!=null && cur.Enabled && cur.Full==before[i].Full){owned[i]=false;break;}
                } catch { /* Try the other task even if this one becomes inaccessible. */ }
                Thread.Sleep(150);
            }
        }
        return !owned.Any(v=>v);
    }
}
}
