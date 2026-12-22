// Exercises the actual access-control code with an unassigned synthetic SID
// on an empty, uniquely named test tree. No service, task or game is started.
using System;
using System.IO;
using System.Linq;
using System.Security.AccessControl;
using System.Security.Principal;
using RailLocal;
class DesktopServiceTests {
    const AccessControlSections Access=AccessControlSections.Access;
    static void Check(bool ok) {if(!ok)throw new Exception("fixture check failed");}
    static string Descriptor(string path) {
        FileSystemSecurity security=Directory.Exists(path)?(FileSystemSecurity)Directory.GetAccessControl(path):File.GetAccessControl(path);
        return security.GetSecurityDescriptorSddlForm(Access);
    }
    static void TestInterfaces() {
        foreach(string operation in new[]{"prepare-game","resume-worker","trial-play","play","inspect","replay","approved-launch","cmd.exe"}) {
            Check(!ServiceLaunch.Allowed(new[]{operation},true));
            Check(!ServiceLaunch.Allowed(new[]{operation},false));
            Check(!ServiceLaunch.Allowed(new[]{"child",operation,"1","2","3","4","5"},true));
        }
        Check(ServiceLaunch.Allowed(new[]{"prepared-test"},false));
        Check(!ServiceLaunch.Allowed(new[]{"prepared-test"},true));
        Check(ServiceLaunch.Allowed(new[]{"child","prepared-play","1","2","3","4","5"},true));
        Check(!ServiceLaunch.Allowed(new[]{"child","prepared-play","1","2","3","4","5"},false));
        Check(!ServiceLaunch.Allowed(new[]{"child","prepared-play","1","2","3","4","5","extra"},true));
    }
    static void TestFolders() {
        var top=Path.Combine(Path.GetTempPath(),"rail-test-"+Guid.NewGuid().ToString("N"));
        var route=new[]{top,Path.Combine(top,"games"),Path.Combine(top,"games","target")};
        var sibling=Path.Combine(top,"games","untouched");
        var outside=Path.Combine(top,"unrelated");
        var sample=Path.Combine(route[2],"sample.txt");
        var points=route.Concat(new[]{sibling,outside,sample}).ToArray();
        Check(!Directory.Exists(top));
        Directory.CreateDirectory(top);
        try {
            var initial=Directory.GetAccessControl(top);
            var id=new SecurityIdentifier("S-1-5-21-0-0-0-12345");
            string a=Descriptor(top);
            initial.SetSecurityDescriptorSddlForm(a.Insert(a.IndexOf("("),
                "(A;;FA;;;"+id.Value+")(A;OICIIO;GA;;;"+id.Value+")"),Access);
            Directory.SetAccessControl(top,initial);
            Directory.CreateDirectory(route[2]);
            Directory.CreateDirectory(sibling);
            Directory.CreateDirectory(outside);
            File.WriteAllText(sample,"test");
            var original=points.Select(Descriptor).ToArray();
            Check(original.All(s=>s.Contains(id.Value)));
            for(int interruptedAfter=1;interruptedAfter<=3;interruptedAfter++) {
                for(int i=0;i<interruptedAfter;i++) {
                    var limited=GameFolders.Limited(Directory.GetAccessControl(route[i]),i==2,id);
                    GameFolders.WriteLimited(route[i],limited);
                    var rules=Directory.GetAccessControl(route[i]).GetAccessRules(true,true,typeof(SecurityIdentifier));
                    Check(!rules.Cast<FileSystemAccessRule>().Any(r=>r.IdentityReference==id && GameTrust.Writable(r)));
                }
                Check(Descriptor(sibling)==original[3] && Descriptor(outside)==original[4]);
                if(interruptedAfter==3)Check(!Descriptor(sample).Contains(id.Value));
                for(int i=0;i<3;i++) {
                    if(Descriptor(route[i])==original[i])continue;
                    var acl=Directory.GetAccessControl(route[i]);
                    acl.SetSecurityDescriptorSddlForm(original[i],Access);
                    Directory.SetAccessControl(route[i],acl);
                }
                Check(points.Select(Descriptor).SequenceEqual(original));
            }
        } finally {
            if(File.Exists(sample))File.Delete(sample);
            foreach(var path in new[]{outside,sibling,route[2],route[1],top})
                if(Directory.Exists(path))Directory.Delete(path,false);
        }
    }
    static int Main() {
        TestInterfaces();TestFolders();
        Console.WriteLine("limited-actions,three-rollbacks,siblings-unchanged");
        return 0;
    }
}
