// Optional in-place installation. Change only the existing blanket Everyone
// grants on this known layout. Never replace an unfamiliar DACL or silently
// overwrite a subsequent change by another installer.
using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Security.AccessControl;
using System.Security.Principal;
using System.Runtime.InteropServices;
namespace RailLocal {
internal static class GameFolders {
    static string[] Roots { get {return GameTrust.Roots;} }
    static readonly string Backup=Path.Combine(RailInstall.Home,"folders.before");
    static readonly string After=Path.Combine(RailInstall.Home,"folders.after");
    static readonly string TextFile=Path.Combine(RailInstall.GameFolder,"steam_appid.txt");
    static readonly SecurityIdentifier Admins=new SecurityIdentifier("S-1-5-32-544");
    static readonly SecurityIdentifier World=new SecurityIdentifier("S-1-1-0");
    static readonly Type Sid=typeof(SecurityIdentifier);
    const AccessControlSections Access=AccessControlSections.Access;
    static string Owner(FileSystemSecurity security) {return security.GetOwner(Sid).Value;}
    static string[] Snapshot() {
        var result=Roots.Select(path=>Directory.GetAccessControl(path).GetSecurityDescriptorSddlForm(Access)).ToList();
        result.Add(File.Exists(TextFile)?Owner(File.GetAccessControl(TextFile)):"none");
        return result.ToArray();
    }
    internal static bool NeedsChange() {
        bool change=false;
        foreach(var path in Roots) {
            GameTrust.Plain(path);
            var acl=Directory.GetAccessControl(path);
            RailInstall.Check(GameTrust.Trusted(Owner(acl)),"unrecognized-directory-owner");
            var grants=acl.GetAccessRules(true,true,Sid).Cast<FileSystemAccessRule>().Where(GameTrust.Writable).ToArray();
            if(grants.Length==0)continue;
            RailInstall.Check(grants.Length==1 && grants[0].IdentityReference==World &&
                grants[0].FileSystemRights==FileSystemRights.FullControl && grants[0].InheritanceFlags==InheritanceFlags.None,
                "cannot-limit-custom-folder");
            change=true;
        }
        foreach(var item in GameTrust.Walk(new DirectoryInfo(RailInstall.GameFolder))) {
            var acl=File.GetAccessControl(item.FullName);
            string owner=Owner(acl);
            RailInstall.Check(GameTrust.Trusted(owner) ||
                (RailInstall.Same(item.FullName,TextFile) && owner==RailInstall.Current),"unrecognized-file-owner");
            if(!GameTrust.Trusted(owner))change=true;
            if(acl.AreAccessRulesProtected || acl.GetAccessRules(true,false,Sid).Count!=0)
                GameTrust.RequireProtected(item);
        }
        return change;
    }
    internal static RawSecurityDescriptor Limited(DirectorySecurity security,bool tree,SecurityIdentifier subject) {
        var rules=security.GetAccessRules(true,true,Sid).Cast<FileSystemAccessRule>().ToArray();
        if(!tree && !rules.Any(GameTrust.Writable))return null;
        // Keep the inherited entries in their original order. Reordering
        // them would also rewrite the DACL of unrelated sibling titles.
        var raw=new RawSecurityDescriptor(security.GetSecurityDescriptorBinaryForm(),0);
        bool protect=rules.Any(r=>r.IsInherited && r.IdentityReference==subject);
        if(protect)raw.SetFlags(raw.ControlFlags | ControlFlags.DiscretionaryAclProtected);
        for(int i=raw.DiscretionaryAcl.Count-1;i>=0;i--) {
            var ace=raw.DiscretionaryAcl[i] as CommonAce;
            RailInstall.Check(ace!=null && !ace.IsCallback,"unsupported-access-rule");
            if(protect)ace.AceFlags&=~AceFlags.Inherited;
            if(ace.SecurityIdentifier==subject && ace.AceQualifier==AceQualifier.AccessAllowed &&
                (tree || (ace.AceFlags & AceFlags.InheritOnly)==0))raw.DiscretionaryAcl.RemoveAce(i);
        }
        return raw;
    }
    [DllImport("advapi32.dll",CharSet=CharSet.Unicode)]
    static extern uint SetNamedSecurityInfoW(string path,int type,uint flags,IntPtr owner,IntPtr group,byte[] acl,IntPtr audit);
    internal static void WriteLimited(string path,RawSecurityDescriptor changed) {
        if(changed==null)return;
        var acl=changed.DiscretionaryAcl;
        var data=new byte[acl.BinaryLength];
        acl.GetBinaryForm(data,0);
        uint flags=(changed.ControlFlags & ControlFlags.DiscretionaryAclProtected)!=0?0x80000004u:4u;
        uint code=SetNamedSecurityInfoW(path,1,flags,IntPtr.Zero,IntPtr.Zero,data,IntPtr.Zero);
        if(code!=0)throw new System.ComponentModel.Win32Exception((int)code);
    }
    static void SetOwner(SecurityIdentifier owner) {
        GameTrust.Plain(TextFile);
        using(var file=File.OpenRead(TextFile)) {
            GameTrust.Single(file);
            var security=File.GetAccessControl(TextFile);
            security.SetOwner(owner);
            File.SetAccessControl(TextFile,security);
        }
    }
    internal static void Apply(bool allowed) {
        if(!NeedsChange())return;
        RailInstall.Check(allowed,"original-folder-choice-required");
        var before=Snapshot();
        File.WriteAllLines(Backup,before);
        // NTFS resolves CREATOR OWNER when it propagates the parent ACL.
        // Set the new owner first so the previous user's inherited full
        // control cannot survive in a file that now belongs to Administrators.
        if(before[3]==RailInstall.Current)SetOwner(Admins);
        // Only block replacement on ancestors. Preserve the inherit-only
        // entries for other games and for the launcher itself.
        for(int i=0;i<3;i++) {
            GameTrust.Plain(Roots[i]);
            var security=Limited(Directory.GetAccessControl(Roots[i]),i==2,World);
            WriteLimited(Roots[i],security);
            GameTrust.RequireProtected(new DirectoryInfo(Roots[i]));
        }
        File.WriteAllLines(After,Snapshot());
    }
    internal static void CanRestore() {
        if(!File.Exists(Backup))return;
        foreach(var path in Roots)GameTrust.Plain(path);
        if(File.Exists(TextFile)) GameTrust.Plain(TextFile);
        if(File.Exists(After))
            RailInstall.Check(Snapshot().SequenceEqual(File.ReadAllLines(After)),"folder-permissions-changed");
    }
    internal static void Restore() {
        if(!File.Exists(Backup))return;
        CanRestore();
        var original=File.ReadAllLines(Backup);
        RailInstall.Check(original.Length==4,"incomplete-permission-receipt");
        if(original[3]==RailInstall.Current && Owner(File.GetAccessControl(TextFile))==Admins.Value)
            SetOwner(new SecurityIdentifier(RailInstall.Current));
        // A not-yet-completed restore can be retried without overwriting a
        // newer user's settings. Always compare the final DACL with the backup.
        for(int i=0;i<3;i++) {
            var security=Directory.GetAccessControl(Roots[i]);
            if(security.GetSecurityDescriptorSddlForm(Access)==original[i])continue;
            security.SetSecurityDescriptorSddlForm(original[i],Access);
            Directory.SetAccessControl(Roots[i],security);
        }
        RailInstall.Check(Snapshot().SequenceEqual(original),"restoration-needs-review");
    }
}
}
