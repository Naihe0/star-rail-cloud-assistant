// Compiled with /main:VendorTests and isolated pipe/process names. The
// transport fixture uses in-memory tasks only and never requests elevation.
using System;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Text;
using System.Xml;
using RailLocal;

class VendorTests {
    static int checks;
    static void Check(bool ok){checks++;if(!ok)throw new Exception("failed "+checks);}
    static void Reject(Action action) {
        bool rejected=false;
        try {action();}catch(InvalidOperationException){rejected=true;}
        Check(rejected);
    }
    sealed class Fake:IVendorTasks {
        internal int writes,fail=-1,external=-1;
        internal bool throwAfter;
        internal VendorTask[] Items={Entry(0,true),Entry(1,true)};
        public VendorTask Read(int i){return Items[i];}
        public void Set(int i,VendorTask expected,bool enabled,Action beforeWrite){
            if(external==i)Items[i]=Entry(i,false);
            if(Items[i].Full!=expected.Full || Items[i].Enabled==enabled)throw new InvalidOperationException();
            if(fail==i&&!enabled&&!throwAfter)throw new InvalidOperationException();
            if(beforeWrite!=null)beforeWrite();
            writes++;
            Items[i]=Entry(i,enabled);
            if(fail==i&&!enabled&&throwAfter)throw new InvalidOperationException();
        }
    }
    static VendorTask Entry(int n,bool on){return new VendorTask(on,n+"-"+on,"shape"+n,6+n);}
    static void Identity(int i) {
        string cmd=i==0 ? Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles),
            @"GIGABYTE\AIMemoryBoostModule\GbtVarDumpCmd.exe") :
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86),
            @"ASUS\ArmouryDevice\dll\MBLedSDK\NoiseCancelingEngine.exe");
        string path=i==0 ? @"\AIMemoryBoost":@"\ASUS\NoiseCancelingEngine";
        string xml="<Task xmlns='http://schemas.microsoft.com/windows/2004/02/mit/task'><Triggers><LogonTrigger>"+
            (i==0?"<Delay>PT1S</Delay>":"")+"</LogonTrigger></Triggers><Principals><Principal>"+
            (i==0?"<UserId>self</UserId><LogonType>InteractiveToken</LogonType>":"<GroupId>S-1-5-32-545</GroupId>")+
            "<RunLevel>HighestAvailable</RunLevel></Principal></Principals><Actions><Exec><Command>"+cmd+
            "</Command></Exec></Actions></Task>";
        Action<string,string> test=(p,x)=>{var d=new XmlDocument();d.LoadXml(x);WindowsVendorTasks.Validate(i,p,d,"self");};
        test(path,xml);checks++;
        Reject(()=>test(path+"extra",xml));
        foreach(string changed in new[]{xml.Replace(cmd,cmd+".bak"),xml.Replace("</Exec>","<Arguments>unknown</Arguments></Exec>"),
            xml.Replace("</Exec>","<WorkingDirectory>other</WorkingDirectory></Exec>"),xml.Replace("</Actions>","<Exec/></Actions>"),
            xml.Replace("</Triggers>","<BootTrigger/></Triggers>"),xml.Replace("LogonTrigger","TimeTrigger"),
            xml.Replace("</LogonTrigger>","<Enabled>false</Enabled></LogonTrigger>"),xml.Replace("HighestAvailable","LeastPrivilege"),
            xml.Replace("PT1S","PT5S").Replace("</LogonTrigger>",i==0?"</LogonTrigger>":"<Delay>PT1S</Delay></LogonTrigger>"),
            xml.Replace("self","other").Replace("S-1-5-32-545","S-1-5-32-544")})
            Reject(()=>test(path,changed));
    }
    static void State() {
        Identity(0);Identity(1);
        var f=new Fake();
        var p=VendorPreview.Inspect(f);
        Check(p.ReadOnly && p.WouldPause==2 && f.writes==0);
        var change=new VendorChange(f);
        Reject(()=>change.Pause("mismatch"));
        Check(change.Restore() && f.writes==0);
        change.Pause(change.Signature);
        Check(f.Items.All(t=>!t.Enabled));
        Check(change.Restore()&&change.Restore()&&f.writes==4&&f.Items.All(t=>t.Enabled));
        f.Items[1]=Entry(1,false); change=new VendorChange(f);
        change.Pause(change.Signature);
        Check(change.Restore() && f.writes==6 && !f.Items[1].Enabled);
        f.Items[1]=null;change=new VendorChange(f);
        change.Pause(change.Signature);
        Check(change.Restore()&& f.writes==8 && f.Items[1]==null);
        f.Items[0]=Entry(0,false);change=new VendorChange(f);
        Reject(()=>change.Pause(change.Signature));
        Check(f.writes==8);
        foreach(bool after in new[]{false,true}){
            f=new Fake{fail=1,throwAfter=after};change=new VendorChange(f);
            Reject(()=>change.Pause(change.Signature));
            Check(change.Restore()&&f.Items.All(t=>t.Enabled));
        }
        f=new Fake{external=1};change=new VendorChange(f);
        Reject(()=>change.Pause(change.Signature));
        Check(change.Restore() && f.Items[0].Enabled && !f.Items[1].Enabled && f.writes==2);
        f=new Fake();change=new VendorChange(f);
        change.Pause(change.Signature);
        f.Items[1]=Entry(2,false);
        Check(!change.Restore() && f.Items[0].Enabled && !f.Items[1].Enabled);
        var path=Path.Combine(AppDomain.CurrentDomain.BaseDirectory,"pending");
        var expected=new Fake().Items;
        File.WriteAllText(path,VendorTask.Snapshot(expected));
        Reject(()=>VendorSession.Confirm(path,f.Items));
        Check(File.Exists(path));
        VendorSession.Confirm(path,expected);
        Check(!File.Exists(path));
        Check(VendorLink.Reusable(true,1,0)&&VendorLink.Reusable(true,2,1799));
        Check(!VendorLink.Reusable(true,3,1)&&!VendorLink.Reusable(true,1,1800)&&!VendorLink.Reusable(false,1,1));
    }
    static void Transport(string mode) {
        var cmd=new ProcessStartInfo(Path.Combine(AppDomain.CurrentDomain.BaseDirectory,"FixtureGuard.exe"),
            mode+" "+Process.GetCurrentProcess().Id){UseShellExecute=false,CreateNoWindow=true};
        using(var server=Process.Start(cmd)){
            int count=mode=="limit"?3:mode=="close"?2:1;
            for(int i=0;i<count;i++){
                using(var client=VendorSession.Open(server.Id,5000)){
                    client.WriteByte(VendorLink.Pause);
                    var buffer=Encoding.ASCII.GetBytes(new VendorChange(new Fake()).Signature);
                    client.Write(buffer,0,buffer.Length);
                    VendorLink.Expect(client,VendorLink.Ok);
                    if(mode=="lost")break;
                    client.WriteByte(VendorLink.Finish);
                    VendorLink.Expect(client,VendorLink.Ok);
                }
            }
            if(mode=="close"){
                foreach(byte op in new[]{VendorLink.Check,VendorLink.Close})
                    using(var client=VendorSession.Open(server.Id,5000)){
                        client.WriteByte(op);VendorLink.Expect(client,VendorLink.Ok);
                    }
            }
            Check(server.WaitForExit(5000)&&server.ExitCode==0);
        }
    }
    public static int Main(string[] args) {
        if(args.Length==2){
            var store=new Fake();
            int code;
            try {code=VendorGuard.Run(Int32.Parse(args[1]),args[0]!="once",()=>store);}
            catch(IOException){code=args[0]=="lost"?0:1;}
            int expected=args[0]=="limit"?12:args[0]=="close"?8:4;
            return code==0&&store.writes==expected&&store.Items.All(t=>t.Enabled)?0:2;
        }
        State();
        foreach(string mode in new[]{"once","close","limit","lost"})Transport(mode);
        Console.WriteLine("verified "+checks);
        return 0;
    }
}
