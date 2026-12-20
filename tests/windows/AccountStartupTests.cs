using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Text;
using Microsoft.Win32;
using Microsoft.Win32.SafeHandles;

namespace RailLocal {
// Only a temporary file-backed private registry, fake commands and an inert
// text file with a .lnk suffix. No real account, task or executable is touched.
internal static class AccountStartupTests {
    [DllImport("advapi32.dll",CharSet=CharSet.Unicode,ExactSpelling=true)]
    static extern int RegLoadAppKeyW(string file,out SafeRegistryHandle h,int access,int flags,int reserved);
    const string Root=@"Software\Microsoft\Windows\CurrentVersion\";
    const string Run=Root+"Run";
    const string Approvals=Root+@"Explorer\StartupApproved\";
    const string Package=@"Software\Classes\Local Settings\Software\Microsoft\Windows\CurrentVersion\AppModel\SystemAppData\Sample.Fictional_0123456789abc\";
    static readonly byte[] enabled={2,0,0,0,0,0,0,0,0,0,0,0};
    static readonly byte[] disabled={3,0,0,0,15,7,1,1,1,1,0,0};
    const string command="\"C:\\Trial\\Example New.exe\" --private-argument";
    static string dir,journal,folder;
    static RegistryKey hive;
    static CurrentUserSignIn store;
    static int checks;
    static void Require(bool ok,string name) {if(!ok)throw new Exception(name); checks++;}
    static void Block(Action work,string name) {
        try{work();}catch(InvalidOperationException){checks++;return;}
        throw new Exception("allowed "+name);
    }
    static void Put(string path,string name,object value) {
        using(var k=hive.CreateSubKey(path)) {
            if(value==null)k.DeleteValue(name,false);
            else k.SetValue(name,value);
            k.Flush();
        }
    }
    static object Get(string path,string name) {using(var k=hive.OpenSubKey(path))return k.GetValue(name);}
    static void Task(string id,int state) {
        Put(Package+id,"UserEnabledStartupOnce",1);
        Put(Package+id,"State",state);
    }
    static int State(string key){return (int)Get(Package+key,"State");}
    static byte[] Approval(string name){return (byte[])Get(Approvals+"Run",name);}
    static AccountStartupPause Open(ISignInStore s=null) {
        return new AccountStartupPause(s??store,dir,text=>{if(text.Contains("Example")||text.Contains("Fictional"))throw new Exception("private log");});
    }
    class FailOnce:ISignInStore {
        int calls;
        public List<SignInEntry> Inspect(){return store.Inspect();}
        public SignInEntry Change(SignInEntry item,byte[] next){
            if(++calls==3)throw new InvalidOperationException("write-denied");
            return store.Change(item,next);
        }
    }
    class ChangeDuringRestore:ISignInStore {
        bool injected;
        public List<SignInEntry> Inspect(){return store.Inspect();}
        public SignInEntry Change(SignInEntry item,byte[] next){
            var result=store.Change(item,next);
            // The user's classic item changed after it was read back, while
            // this later package was being restored.
            if(!injected && item.Source==StartupSource.Package && BitConverter.ToInt32(next,0)==2) {
                injected=true;
                Put(Approvals+"Run","NewApp",disabled);
            }
            return result;
        }
    }
    static void Intact() {
        Require(Approval("Future")==null,"absent approval restored");
        Require(Approval("NewApp").SequenceEqual(enabled),"original bytes restored");
        Require(Approval("Disabled").SequenceEqual(disabled),"disabled untouched");
        Require(((byte[])Get(Approvals+"StartupFolder","Future.lnk")).SequenceEqual(enabled),"shortcut approval restored");
        Require(State("Active")==2 && State("Inactive")==0 && State("UserOff")==1 && State("Policy")==4,"task states restored");
        Require((string)Get(Run,"Future")==command,"command untouched");
        Require(File.ReadAllText(Path.Combine(folder,"Future.lnk"))=="inert","shortcut untouched");
        Require(!File.Exists(journal),"no pending");
    }
    static void Cases(){
        var empty=Open(); empty.Begin();
        Require(empty.Count==0 && empty.VerifyPaused(),"empty account");
        empty.RestorePending(); Require(empty.Restored,"empty restore");
        Put(Run,"Future",command); Put(Run,"NewApp","\"C:\\Trial\\Custom.exe\"");
        Put(Run,"Disabled","\"C:\\Trial\\Inert.exe\"");
        Put(Approvals+"Run","NewApp",enabled); Put(Approvals+"Run","Disabled",disabled);
        Put(Root+"RunOnce","Install","example-setup");
        Put(Root+@"Policies\Explorer\Run","Admin","example-policy");
        File.WriteAllText(Path.Combine(folder,"Future.lnk"),"inert");
        File.WriteAllText(Path.Combine(folder,"desktop.ini"),"ignored");
        Put(Approvals+"StartupFolder","Future.lnk",enabled);
        Task("Active",2);Task("Inactive",0);Task("UserOff",1);Task("Policy",4);
        var peek=AccountStartupSummary.Count(store.Inspect());
        Require(peek.Run==2 && peek.StartupFolder==1 && peek.StartupTask==1 && peek.WouldPause==4 &&
            peek.Disabled==3 && peek.Managed==1 && peek.Unknown==0 && peek.ReadOnly,"dynamic counts");
        Intact();
        var g=Open(); g.Begin();
        Require(g.Count==4 && g.VerifyPaused() && File.Exists(journal),"complete pause");
        Require(Approval("Future")[0]==3 && Approval("NewApp")[0]==3,"run pause");
        Require(((byte[])Get(Approvals+"StartupFolder","Future.lnk"))[0]==3,"folder pause");
        Require(State("Active")==0 && State("UserOff")==1 && State("Policy")==4,"package pause");
        Require((string)Get(Root+"RunOnce","Install")=="example-setup" && (string)Get(Root+@"Policies\Explorer\Run","Admin")=="example-policy","special items unchanged");
        Require(g.WasLaunched(command) && g.WasLaunched("Example New.exe\" foo") && !g.WasLaunched("unrelated.exe --arg Custom.exe"),"detect launched target");
        var raw=File.ReadAllBytes(journal);
        foreach(var text in new[]{"Future","Fictional","private-argument","Custom.exe","Trial"})
            Require(!Encoding.UTF8.GetString(raw).Contains(text) && !Encoding.Unicode.GetString(raw).Contains(text),"private receipt");
        Block(()=>Open().Begin(),"second pause");
        g.RestorePending(); g.RestorePending(); Require(g.Restored,"complete restore"); Intact();

        Put(Run,"InstalledLater","C:\\Example\\New.exe");
        g=Open();g.Begin(); Require(g.Count==5 && Approval("InstalledLater")[0]==3,"new app included");
        var restart=Open();restart.RestorePending();Require(restart.Restored,"restart recovery");
        Require(Approval("InstalledLater")==null,"new app original"); Intact();
        Block(()=>Open(new FailOnce()).Begin(),"partial failure");
        Intact();

        g=Open();g.Begin(); Put(Run,"NewWhileStarting","example.exe");
        Require(!g.VerifyPaused(),"new live entry detected");g.RestorePending();
        Require(!g.Restored && Approval("NewWhileStarting")==null,"changed inventory blocks game"); Intact();
        g=Open(new ChangeDuringRestore());g.Begin();g.RestorePending();
        Require(!g.Restored && !g.Pending && Approval("NewApp").SequenceEqual(disabled),"late user edit blocks receipt");
        Put(Approvals+"Run","NewApp",enabled);Intact();
        g=Open();g.Begin(); Put(Approvals+"Run","NewApp",disabled);Put(Package+"Active","State",1);
        Require(!g.VerifyPaused(),"user choice detected");
        g.RestorePending();Require(!g.Restored && Approval("NewApp").SequenceEqual(disabled) && State("Active")==1 && !g.Pending,"user changes survive");
        Put(Approvals+"Run","NewApp",enabled);Put(Package+"Active","State",2);
        g=Open();g.Begin();Put(Run,"Future","replacement.exe");
        Require(!g.VerifyPaused(),"different command detected");
        Block(()=>Open().RestorePending(),"command changed");
        Require(Approval("Future")[0]==3 && State("Active")==2 && File.Exists(journal),"isolated conflict");
        Put(Run,"Future",command);Open().RestorePending();Intact();

        g=Open();g.Begin();raw=File.ReadAllBytes(journal);
        var bad=(byte[])raw.Clone();bad[8]^=5;File.WriteAllBytes(journal,bad);
        Require(!g.VerifyPaused(),"tamper detected");
        Block(()=>Open().RestorePending(),"tampered");
        Require(State("Active")==0 && Approval("NewApp")[0]==3,"no restore without proof");
        File.WriteAllBytes(journal,raw);Open().RestorePending();Intact();
        Put(Approvals+"Run","Future",new byte[]{5,1,1,0});
        Require(AccountStartupSummary.Count(store.Inspect()).Unknown==1,"strange approval");
        Block(()=>Open().Begin(),"ambiguous state");
        Put(Approvals+"Run","Future",null);
        Intact();
        g=Open();g.Begin();Put(Run,"Foreign",123);
        Require(!g.VerifyPaused(),"malformed item noticed");
        Open().RestorePending();Intact();Put(Run,"Foreign",null);
        g=Open();g.Begin();System.Threading.Thread.Sleep(20);
        Put(Package+"Active","State",1);Put(Package+"Active","State",0);
        Require(!g.VerifyPaused(),"package same-state later edit");
        g.RestorePending();Require(!g.Restored && State("Active")==0,"newer decision retained");
        Put(Package+"Active","State",2);Intact();
    }
    static void Main(){
        dir=AppDomain.CurrentDomain.BaseDirectory;
        journal=Path.Combine(dir,AccountStartupPause.FileName);
        folder=Path.Combine(dir,"Startup");
        Directory.CreateDirectory(folder);
        SafeRegistryHandle h;
        int status=RegLoadAppKeyW(Path.Combine(dir,"fixture.dat"),out h,0xf003f,1,0);
        if(status!=0)throw new Win32Exception(status);
        using(h)using(hive=RegistryKey.FromHandle(h)){
            store=new CurrentUserSignIn(hive,folder);
            Cases();
        }
        Console.WriteLine("verified "+checks);
    }
}
}
