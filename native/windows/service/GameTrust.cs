// Explicitly supported layout only. The catalog contains executable files,
// not game data. Never trust an executable selected via a writable profile.
using System;
using System.IO;
using System.Linq;
using System.Collections.Generic;
using System.Security.AccessControl;
using System.Security.Principal;
using System.Security.Cryptography.X509Certificates;
using Microsoft.Win32.SafeHandles;
using System.Runtime.InteropServices;
namespace RailLocal {
internal static class GameTrust {
    internal static readonly string Catalog=Path.Combine(RailInstall.Home,"game-catalog.txt");
    internal static readonly string[] Roots={Path.GetDirectoryName(Path.GetDirectoryName(RailInstall.GameFolder)),
        Path.GetDirectoryName(RailInstall.GameFolder),RailInstall.GameFolder};
    internal static readonly string[] Images={".exe",".sys",".dll",".ocx",".drv",".cpl",".asi",".pyd",".node",".com",".scr"};
    const string TrustedInstaller="S-1-5-80-956008885-3418522649-1831038044-1853292631-2271478464";
    internal static bool Trusted(string sid) {
        return sid=="S-1-5-18" || sid=="S-1-5-32-544" || sid==TrustedInstaller;
    }
    internal static bool Writable(FileSystemAccessRule rule) {
        const FileSystemRights rights=FileSystemRights.Write | FileSystemRights.Delete |
            FileSystemRights.DeleteSubdirectoriesAndFiles | FileSystemRights.ChangePermissions |
            FileSystemRights.TakeOwnership | (FileSystemRights)0x50000000;
        return rule.AccessControlType==AccessControlType.Allow && (rule.FileSystemRights & rights)!=0 &&
            (rule.PropagationFlags & PropagationFlags.InheritOnly)==0 && !Trusted(rule.IdentityReference.Value);
    }
    internal static void Plain(string path) {
        RailInstall.Check((File.GetAttributes(path)&FileAttributes.ReparsePoint)==0,"linked-path");
    }
    internal static void RequireProtected(FileSystemInfo info) {
        Plain(info.FullName);
        var security=info is DirectoryInfo ? (FileSystemSecurity)((DirectoryInfo)info).GetAccessControl():
            ((FileInfo)info).GetAccessControl();
        string owner=security.GetOwner(typeof(SecurityIdentifier)).Value;
        RailInstall.Check(Trusted(owner),"unexpected-game-owner");
        var rules=security.GetAccessRules(true,true,typeof(SecurityIdentifier)).Cast<FileSystemAccessRule>().ToArray();
        RailInstall.Check(rules.Length>0 && !rules.Any(Writable),"writable-game-path");
    }
    internal static IEnumerable<FileSystemInfo> Walk(DirectoryInfo directory) {
        Plain(directory.FullName);
        foreach(var entry in directory.EnumerateFileSystemInfos()) {
            RailInstall.Check((entry.Attributes&FileAttributes.ReparsePoint)==0,"linked-game-entry");
            yield return entry;
            if(entry is DirectoryInfo)
                foreach(var nested in Walk((DirectoryInfo)entry))yield return nested;
        }
    }
    [StructLayout(LayoutKind.Sequential)]
    struct FileInfoNative {
        internal uint Attributes; internal System.Runtime.InteropServices.ComTypes.FILETIME Created,Accessed,Written;
        internal uint Serial,High,Low,Links,IndexHigh,IndexLow;
    }
    [DllImport("kernel32.dll",SetLastError=true)]
    static extern bool GetFileInformationByHandle(SafeFileHandle file,out FileInfoNative info);
    internal static void Single(FileStream file) {
        FileInfoNative info;
        RailInstall.Check(GetFileInformationByHandle(file.SafeFileHandle,out info) && info.Links==1,"linked-game-file");
    }
    internal static string[] Inventory(bool protect,bool inspectSignatures,bool inspectLinks) {
        RailInstall.Check(new DriveInfo(Path.GetPathRoot(RailInstall.Game)).DriveType==DriveType.Fixed &&
            new DriveInfo(Path.GetPathRoot(RailInstall.Game)).DriveFormat=="NTFS","local-ntfs-required");
        RequireProtected(new DirectoryInfo(RailInstall.Programs));
        foreach(var path in Roots) {
            Plain(path);
            if(protect)RequireProtected(new DirectoryInfo(path));
        }
        var rows=new List<string>();
        foreach(var entry in Walk(new DirectoryInfo(RailInstall.GameFolder))) {
            if(protect)RequireProtected(entry);
            if(!(entry is FileInfo))continue;
            bool binary=Images.Contains(entry.Extension,StringComparer.OrdinalIgnoreCase);
            if(!inspectLinks && !binary)continue;
            using(var file=File.OpenRead(entry.FullName)) {
                Single(file);
                if(!binary)continue;
                if(inspectSignatures)GameSignature.Check(entry.FullName);
                rows.Add(RailInstall.Hash(file)+" "+entry.FullName.Substring(RailInstall.GameFolder.Length+1));
            }
        }
        foreach(var required in new[]{"StarRail.exe","GameAssembly.dll","UnityPlayer.dll"})
            RailInstall.Check(rows.Any(s=>RailInstall.Same(s.Substring(65),required)),"incomplete-game-installation");
        return rows.OrderBy(s=>s,StringComparer.Ordinal).ToArray();
    }
    internal static void Verify(bool protect) {
        var before=File.ReadAllLines(Catalog);
        RailInstall.Check(before.SequenceEqual(Inventory(protect,false,false)),"game-update-requires-review");
    }
}
internal static class GameSignature {
    [StructLayout(LayoutKind.Sequential,CharSet=CharSet.Unicode)]
    struct Binary {
        internal int length;[MarshalAs(UnmanagedType.LPWStr)]internal string path;
        internal IntPtr handle,subject;
    }
    [StructLayout(LayoutKind.Sequential)]
    struct Trust {
        internal int length;internal IntPtr data,client;
        internal uint ui,revocation,choice;internal IntPtr file;
        internal uint state;internal IntPtr saved,url;internal uint flags,context;internal IntPtr signature;
    }
    [DllImport("wintrust.dll",ExactSpelling=true)]
    static extern int WinVerifyTrust(IntPtr window,ref Guid action,ref Trust trust);
    internal static void Check(string path) {
        var file=new Binary {length=Marshal.SizeOf(typeof(Binary)),path=path};
        var raw=Marshal.AllocHGlobal(file.length);
        Marshal.StructureToPtr(file,raw,false);
        try {
            var action=new Guid("00AAC56B-CD44-11D0-8CC2-00C04FC295EE");
            var trust=new Trust {length=Marshal.SizeOf(typeof(Trust)),ui=2,choice=1,file=raw,flags=0x1000};
            RailInstall.Check(WinVerifyTrust(new IntPtr(-1),ref action,ref trust)==0,"unsigned-game-component");
        } finally { Marshal.DestroyStructure(raw,typeof(Binary));Marshal.FreeHGlobal(raw); }
        using(var certificate=new X509Certificate2(X509Certificate.CreateFromSignedFile(path))) {
            var name=certificate.GetNameInfo(X509NameType.SimpleName,false);
            bool vendor=name=="miHoYo Co.,Ltd." || name=="miHoYo Co., Ltd." || name=="COGNOSPHERE PTE. LTD.";
            RailInstall.Check(vendor || (!RailInstall.Same(path,RailInstall.Game) &&
                new[]{"CRI Middleware Co., Ltd.","Microsoft Corporation","Microsoft Windows Hardware Compatibility Publisher",
                    "NVIDIA Corporation"}.Contains(name)),"unexpected-game-publisher");
        }
    }
}
}
