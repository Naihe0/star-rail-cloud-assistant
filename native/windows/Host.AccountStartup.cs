using Microsoft.Win32;
using Microsoft.Win32.SafeHandles;
using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;

namespace RailLocal {
// Only current-user sign-in approvals. Never run, remove, move or edit the
// startup command/shortcut itself. No machine, RunOnce, policy or task writes.
internal enum StartupSource : byte { Run=1, Folder=2, Package=3 }
internal sealed class SignInEntry {
    internal StartupSource Source;
    internal string Name, Package;
    internal byte[] Identity, Content, State;
    internal long Revision;
    internal string Exe;
    internal static byte[] Hash(byte[] data) {
        using(var sha=SHA256.Create()) return sha.ComputeHash(data);
    }
    internal static byte[] Digest(string s) { return Hash(Encoding.Unicode.GetBytes(s)); }
    internal static bool Same(byte[] a,byte[] b) { return a==null ? b==null : b!=null && a.SequenceEqual(b); }
    internal string Key { get { return Convert.ToBase64String(Identity); } }
    internal SignInEntry(StartupSource source,string name,string family,byte[] hash,byte[] state,long revision,string exe) {
        Source=source; Name=name; Package=family; State=state; Content=hash; Revision=revision; Exe=exe;
        Identity=Digest(((byte)source).ToString()+"\0"+family+"\0"+name);
    }
    internal int Kind {
        get {
            if(Source==StartupSource.Package) {
                if(State==null || State.Length!=4) return -1;
                int value=BitConverter.ToInt32(State,0);
                if(value==2) return 1;
                if(value==0 || value==1) return 0;
                return (value==3 || value==4) ? 2 : -1;
            }
            if(State==null) return 1;
            if(State.Length!=12) return -1;
            int flag=BitConverter.ToInt32(State,0);
            if(flag==3 || flag==7) return 0;
            if((flag==2 || flag==6) && State.Skip(4).All(b=>b==0)) return 1;
            return -1;
        }
    }
    internal bool Matches(SignInEntry e) {
        return e!=null && Source==e.Source && Same(Identity,e.Identity) &&
            Same(Content,e.Content) && Same(State,e.State) && Revision==e.Revision;
    }
}
internal interface ISignInStore {
    List<SignInEntry> Inspect();
    SignInEntry Change(SignInEntry expected,byte[] next);
}

internal sealed class CurrentUserSignIn : ISignInStore {
    const string Root=@"Software\Microsoft\Windows\CurrentVersion\";
    const string Approved=Root+@"Explorer\StartupApproved\";
    const string Packages=@"Software\Classes\Local Settings\Software\Microsoft\Windows\CurrentVersion\AppModel\SystemAppData";
    const RegistryValueOptions Raw=RegistryValueOptions.DoNotExpandEnvironmentNames;
    readonly RegistryKey user;
    readonly string startupFolder;
    internal CurrentUserSignIn() : this(Registry.CurrentUser,
        Environment.GetFolderPath(Environment.SpecialFolder.Startup,Environment.SpecialFolderOption.DoNotVerify)) {}
    // The tests inject an app-private hive and a temporary folder.
    internal CurrentUserSignIn(RegistryKey hive,string folder) {
        if(hive==null) throw new ArgumentNullException("hive");
        user=hive; startupFolder=folder;
    }
    static readonly Regex Family=new Regex(@"\A[a-z0-9.-]{3,50}_[a-z0-9]{13}\z",RegexOptions.IgnoreCase|RegexOptions.CultureInvariant);
    static string Approval(StartupSource source) {
        if(source==StartupSource.Run) return Approved+"Run";
        if(source==StartupSource.Folder) return Approved+"StartupFolder";
        throw new InvalidOperationException("unexpected-signin-source");
    }
    // State=0 is not a unique marker. Also bind it to the package task's
    // observed last write, so a later change to the same value is respected.
    [DllImport("advapi32.dll",CharSet=CharSet.Unicode,EntryPoint="RegQueryInfoKeyW",ExactSpelling=true)]
    static extern int QueryInfo(SafeRegistryHandle key,IntPtr a,IntPtr b,IntPtr c,IntPtr d,IntPtr e,IntPtr f,
        IntPtr g,IntPtr h,IntPtr i,IntPtr j,out long lastWrite);
    static long Revision(RegistryKey key) {
        long stamp;
        var z=IntPtr.Zero;
        if(QueryInfo(key.Handle,z,z,z,z,z,z,z,z,z,z,out stamp)!=0 || stamp<=0)
            throw new InvalidOperationException("startup-task-stamp-unavailable");
        return stamp;
    }
    static string TaskKey(string family,string name) {
        if(String.IsNullOrWhiteSpace(family) || !Family.IsMatch(family) || String.IsNullOrWhiteSpace(name) ||
            name.Length>255 || name.IndexOfAny(new[]{'\\','/','\0'})>=0 || name=="." || name=="..")
            throw new InvalidOperationException("invalid-startup-task");
        return Packages+"\\"+family+"\\"+name;
    }
    static SignInEntry TaskEntry(RegistryKey key,string family,string name) {
        if(key==null) return null;
        long stamp=Revision(key);
        object flag=key.GetValue("State",null,Raw);
        if(flag==null) return null;
        if(!(flag is int) || key.GetValueKind("State")!=RegistryValueKind.DWord ||
            key.GetValue("UserEnabledStartupOnce",null,Raw)==null || stamp!=Revision(key))
            throw new InvalidOperationException("unrecognized-startup-task-state");
        return new SignInEntry(StartupSource.Package,name,family,SignInEntry.Digest(family+"\0"+name),
            BitConverter.GetBytes((int)flag),stamp,null);
    }
    static byte[] ReadApproval(RegistryKey key,string name) {
        if(key==null) throw new InvalidOperationException("approval-container-missing");
        object value=key.GetValue(name,null,Raw);
        if(value==null) return null;
        if(!(value is byte[]) || key.GetValueKind(name)!=RegistryValueKind.Binary)
            throw new InvalidOperationException("invalid-startup-approval");
        return (byte[])value;
    }
    string StartupDirectory() {
        var path=startupFolder;
        if(String.IsNullOrWhiteSpace(path) || !Path.IsPathRooted(path) || path.StartsWith(@"\\"))
            throw new InvalidOperationException("unverified-startup-folder");
        return path;
    }
    static string CommandExe(string line) {
        if(String.IsNullOrEmpty(line)) return null;
        var m=Regex.Match(line,@"^\s*""?(?:[a-z]:\\[^""\r\n]*\\)?([^""/\\\r\n]+?\.exe)""?(?=\s|$)",
            RegexOptions.IgnoreCase|RegexOptions.CultureInvariant,TimeSpan.FromMilliseconds(100));
        return m.Success ? m.Groups[1].Value : null;
    }
    SignInEntry Classic(RegistryKey approvals,StartupSource source,string name) {
        if(String.IsNullOrWhiteSpace(name)) throw new InvalidOperationException("unnamed-signin-item");
        byte[] hash;
        string executable;
        if(source==StartupSource.Run) {
            using(var run=user.OpenSubKey(Root+"Run")) {
                var cmd=run==null ? null : run.GetValue(name,null,Raw) as string;
                if(String.IsNullOrWhiteSpace(cmd) || cmd.Length>32767) throw new InvalidOperationException("invalid-signin-command");
                var kind=run.GetValueKind(name);
                if(kind!=RegistryValueKind.String && kind!=RegistryValueKind.ExpandString)
                    throw new InvalidOperationException("invalid-signin-command");
                hash=SignInEntry.Digest(kind.ToString()+"\0"+cmd);
                executable=CommandExe(cmd);
            }
        } else {
            if(source!=StartupSource.Folder || Path.GetFileName(name)!=name || name.IndexOf(':')!=-1)
                throw new InvalidOperationException("unexpected-startup-file");
            var path=Path.Combine(StartupDirectory(),name);
            var attr=File.GetAttributes(path);
            if((attr & (FileAttributes.ReparsePoint|FileAttributes.Directory))!=0)
                throw new InvalidOperationException("unsupported-startup-file");
            using(var sha=SHA256.Create())
            using(var file=File.Open(path,FileMode.Open,FileAccess.Read,FileShare.Read))
                hash=sha.ComputeHash(file);
            executable=name.EndsWith(".exe",StringComparison.OrdinalIgnoreCase) ? name : null;
        }
        return new SignInEntry(source,name,null,hash,ReadApproval(approvals,name),0,executable);
    }
    static void InspectOne(List<SignInEntry> list,StartupSource source,string name,string family,Func<SignInEntry> inspect) {
        // A broken/new unrelated item prevents a new login, but must not
        // prevent the other entries from being restored after an interruption.
        try {
            var item=inspect();
            if(item!=null) list.Add(item);
            return;
        } catch(InvalidOperationException){} catch(IOException){} catch(UnauthorizedAccessException){}
          catch(System.Security.SecurityException){} catch(ArgumentException){} catch(RegexMatchTimeoutException){}
        list.Add(new SignInEntry(source,name,family,null,new byte[0],0,null));
    }
    public List<SignInEntry> Inspect() {
        var list=new List<SignInEntry>();
        using(var run=user.OpenSubKey(Root+"Run"))
        using(var approval=user.OpenSubKey(Approval(StartupSource.Run))) {
            if(run!=null) foreach(var name in run.GetValueNames())
                InspectOne(list,StartupSource.Run,name,null,()=>Classic(approval,StartupSource.Run,name));
        }
        string path=StartupDirectory();
        FileAttributes? attributes;
        try { attributes=File.GetAttributes(path); }
        catch(DirectoryNotFoundException) { attributes=null; }
        catch(FileNotFoundException) { attributes=null; }
        // Directory.Exists also returns false on access errors. An inaccessible
        // startup folder is not evidence that the user has no startup files.
        if(attributes.HasValue) {
            if((attributes.Value & (FileAttributes.Directory|FileAttributes.ReparsePoint))!=FileAttributes.Directory)
                throw new InvalidOperationException("unverified-startup-folder");
            using(var approval=user.OpenSubKey(Approval(StartupSource.Folder))) {
                foreach(var file in Directory.GetFiles(path)) {
                    string name=Path.GetFileName(file);
                    if(name.Equals("desktop.ini",StringComparison.OrdinalIgnoreCase) ||
                        name.Equals("Thumbs.db",StringComparison.OrdinalIgnoreCase)) continue;
                    InspectOne(list,StartupSource.Folder,name,null,()=>Classic(approval,StartupSource.Folder,name));
                }
            }
        }
        using(var packages=user.OpenSubKey(Packages)) {
            if(packages!=null) foreach(var family in packages.GetSubKeyNames()) {
                if(!Family.IsMatch(family)) continue;
                using(var parent=packages.OpenSubKey(family)) {
                    if(parent==null) throw new InvalidOperationException("package-inventory-changed");
                    foreach(var name in parent.GetSubKeyNames()) {
                        InspectOne(list,StartupSource.Package,name,family,()=>{
                            using(var task=user.OpenSubKey(TaskKey(family,name))) return TaskEntry(task,family,name);
                        });
                    }
                }
            }
        }
        return list;
    }
    public SignInEntry Change(SignInEntry expected,byte[] next) {
        SignInEntry after;
        if(expected.Source==StartupSource.Package) {
            if(next==null || !(SignInEntry.Same(next,BitConverter.GetBytes(0)) || SignInEntry.Same(next,BitConverter.GetBytes(2))))
                throw new InvalidOperationException("invalid-task-transition");
            using(var key=user.OpenSubKey(TaskKey(expected.Package,expected.Name),true)) {
                if(!expected.Matches(TaskEntry(key,expected.Package,expected.Name)))
                    throw new InvalidOperationException("startup-task-changed");
                key.SetValue("State",BitConverter.ToInt32(next,0),RegistryValueKind.DWord);
                key.Flush();
                after=TaskEntry(key,expected.Package,expected.Name);
            }
        } else {
            using(var key=user.OpenSubKey(Approval(expected.Source),true)) {
                if(!expected.Matches(Classic(key,expected.Source,expected.Name)))
                    throw new InvalidOperationException("startup-approval-changed");
                if(next==null) key.DeleteValue(expected.Name,true);
                else key.SetValue(expected.Name,next,RegistryValueKind.Binary);
                key.Flush();
                after=Classic(key,expected.Source,expected.Name);
            }
        }
        if(after==null || !SignInEntry.Same(next,after.State) || !SignInEntry.Same(expected.Content,after.Content))
            throw new InvalidOperationException("sign-in-write-not-verified");
        return after;
    }
}
public sealed class AccountStartupSummary {
    public int Run, StartupFolder, StartupTask, Disabled, Managed, Unknown;
    public bool ReadOnly { get {return true;} }
    public int WouldPause {get {return Run+StartupFolder+StartupTask;}}
    public static AccountStartupSummary Preview() {return Count(new CurrentUserSignIn().Inspect());}
    internal static AccountStartupSummary Count(IEnumerable<SignInEntry> entries) {
        var r=new AccountStartupSummary();
        foreach(var row in entries) {
            if(row.Kind==0) r.Disabled++;
            else if(row.Kind==2) r.Managed++;
            else if(row.Kind!=1) r.Unknown++;
            else if(row.Source==StartupSource.Run) r.Run++;
            else if(row.Source==StartupSource.Folder) r.StartupFolder++;
            else if(row.Source==StartupSource.Package) r.StartupTask++;
            else r.Unknown++;
        }
        return r;
    }
}

// A write-ahead journal per login. Persist only fingerprints, approval
// bytes and receipt stamps, never an executable, shortcut or package name.
internal sealed class AccountStartupPause {
    internal const string FileName="account-startup.pending";
    const int Limit=1024;
    const int Magic=0x31505341;
    sealed class Receipt {
        internal StartupSource Source;
        internal byte[] Id, Content, Before, Marker;
        internal long Stamp;
        internal string Key { get {return Convert.ToBase64String(Id);} }
        internal bool Owns(SignInEntry current) {
            return Source==current.Source && SignInEntry.Same(Content,current.Content) &&
                SignInEntry.Same(current.State,Marker) &&
                (Source!=StartupSource.Package || (Stamp>0 && Stamp==current.Revision));
        }
    }
    readonly ISignInStore store;
    readonly Action<string> note;
    readonly string journal;
    readonly HashSet<string> executables=new HashSet<string>(StringComparer.OrdinalIgnoreCase);
    List<Receipt> records;
    byte[] written;
    internal int Count {get;private set;}
    internal bool Active {get{return records!=null;}}
    internal bool Pending {get{return File.Exists(journal);}}
    internal bool Restored {get;private set;}
    internal AccountStartupPause(ISignInStore storage,string directory,Action<string> log) {
        store=storage; note=log; journal=Path.Combine(directory,FileName);
    }
    static byte[] StampMarker() {
        var marker=new byte[12];
        marker[0]=3;
        BitConverter.GetBytes(DateTime.UtcNow.ToFileTimeUtc()).CopyTo(marker,4);
        return marker;
    }
    internal bool WasLaunched(string command) {
        if(String.IsNullOrEmpty(command) || command.Length>32767) return false;
        var m=Regex.Match(command,@"^\s*""?(?:[a-z]:\\[^""\r\n]*\\)?([^""\\/\r\n]+?\.exe)""?(?=\s|$)",
            RegexOptions.IgnoreCase|RegexOptions.CultureInvariant,TimeSpan.FromMilliseconds(100));
        return m.Success && executables.Contains(m.Groups[1].Value);
    }
    static byte[] Pack(List<Receipt> list) {
        using(var bytes=new MemoryStream())
        using(var w=new BinaryWriter(bytes)) {
            w.Write(Magic); w.Write(list.Count);
            foreach(var it in list) {
                w.Write((byte)it.Source); w.Write(it.Id); w.Write(it.Content);
                w.Write((byte)(it.Before==null ? 0 : it.Before.Length));
                if(it.Before!=null) w.Write(it.Before);
                w.Write(it.Marker); w.Write(it.Stamp);
            }
            w.Flush();
            var data=bytes.ToArray();
            return data.Concat(SignInEntry.Hash(data)).ToArray();
        }
    }
    static List<Receipt> Unpack(byte[] raw) {
        if(raw.Length<40 || raw.Length>Limit*100+40) throw new InvalidOperationException("invalid-signin-journal");
        var payload=raw.Take(raw.Length-32).ToArray();
        if(!SignInEntry.Hash(payload).SequenceEqual(raw.Skip(payload.Length)))
            throw new InvalidOperationException("invalid-signin-checksum");
        using(var stream=new MemoryStream(payload))
        using(var reader=new BinaryReader(stream)) {
            if(reader.ReadInt32()!=Magic) throw new InvalidOperationException("invalid-signin-format");
            int n=reader.ReadInt32();
            if(n<0 || n>Limit) throw new InvalidOperationException("invalid-signin-count");
            var list=new List<Receipt>();
            var seen=new HashSet<string>();
            for(int i=0;i<n;i++) {
                var r=new Receipt {Source=(StartupSource)reader.ReadByte(),Id=reader.ReadBytes(32),Content=reader.ReadBytes(32)};
                int size=reader.ReadByte();
                if(size!=0) r.Before=reader.ReadBytes(size);
                bool package=r.Source==StartupSource.Package;
                r.Marker=reader.ReadBytes(package?4:12);
                r.Stamp=reader.ReadInt64();
                if(!seen.Add(r.Key) || r.Id.Length!=32 || r.Content.Length!=32 ||
                   !Enum.IsDefined(typeof(StartupSource),r.Source) ||
                   (package ? (!SignInEntry.Same(r.Before,BitConverter.GetBytes(2)) ||
                                !SignInEntry.Same(r.Marker,BitConverter.GetBytes(0)) || r.Stamp<0)
                            : ((size!=0 && (size!=12 || (r.Before[0]!=2 && r.Before[0]!=6) || r.Before.Skip(1).Any(b=>b!=0))) ||
                               BitConverter.ToInt32(r.Marker,0)!=3 || BitConverter.ToInt64(r.Marker,4)<=0 || r.Stamp!=0)))
                    throw new InvalidOperationException("invalid-signin-receipt");
                list.Add(r);
            }
            if(stream.Position!=payload.Length) throw new InvalidOperationException("trailing-signin-journal");
            return list;
        }
    }
    byte[] ReadJournal() {
        var info=new FileInfo(journal);
        if(!info.Exists || info.Length>Limit*100+40 || (info.Attributes&FileAttributes.ReparsePoint)!=0)
            throw new InvalidOperationException("invalid-signin-journal");
        return File.ReadAllBytes(journal);
    }
    static void Durable(string path,byte[] data) {
        using(var stream=new FileStream(path,FileMode.CreateNew,FileAccess.Write,FileShare.None)) {
            stream.Write(data,0,data.Length);
            stream.Flush(true);
        }
    }
    void UpdateStamp() {
        if(!SignInEntry.Same(written,ReadJournal())) throw new InvalidOperationException("signin-journal-changed");
        var update=Pack(records);
        string tmp=journal+"."+Guid.NewGuid().ToString("N")+".tmp";
        Durable(tmp,update);
        try { File.Replace(tmp,journal,null); written=update; }
        finally { if(File.Exists(tmp)) File.Delete(tmp); }
    }
    internal void Begin() {
        if(Active || Pending) throw new InvalidOperationException("signin-recovery-required");
        Restored=false;
        var seen=store.Inspect();
        if(seen.Count>Limit || seen.Select(e=>e.Key).Distinct().Count()!=seen.Count || seen.Any(e=>e.Kind<0))
            throw new InvalidOperationException("ambiguous-startup-inventory");
        var entries=seen.Where(e=>e.Kind==1).ToList();
        var planned=entries.Select(e=>new Receipt{Source=e.Source,Id=e.Identity,Content=e.Content,
            Before=e.State,Marker=e.Source==StartupSource.Package ? BitConverter.GetBytes(0) : StampMarker()}).ToList();
        var bytes=Pack(planned);
        Durable(journal,bytes);
        written=bytes;
        records=planned;
        Count=entries.Count;
        try {
            for(int i=0;i<entries.Count;i++) {
                var e=entries[i];
                var r=records[i];
                var after=store.Change(e,r.Marker);
                if(e.Source==StartupSource.Package) {
                    r.Stamp=after.Revision;
                    UpdateStamp();
                }
                if(!r.Owns(after)) throw new InvalidOperationException("unverified-signin-pause");
                if(!String.IsNullOrEmpty(e.Exe)) executables.Add(e.Exe);
            }
            if(!VerifyPaused()) throw new InvalidOperationException("startup-inventory-changed");
            note("account-startup paused-verified count="+Count);
        } catch { RestorePending(); throw; }
    }
    internal bool VerifyPaused() {
        if(!Active || !Pending || !SignInEntry.Same(written,ReadJournal())) return false;
        var items=store.Inspect();
        if(items.Any(e=>e.Kind==1 || e.Kind<0)) return false;
        var byKey=items.ToDictionary(e=>e.Key);
        return records.All(r=>byKey.ContainsKey(r.Key) && r.Owns(byKey[r.Key]));
    }
    internal void RestorePending() {
        if(!Active && !Pending) return;
        var disk=ReadJournal();
        if(Active && !SignInEntry.Same(written,disk)) throw new InvalidOperationException("signin-journal-changed");
        var plan=Active ? records : Unpack(disk);
        int unresolved=0, restored=0, preserved=0;
        var byKey=store.Inspect().ToDictionary(e=>e.Key);
        foreach(var r in plan) {
            try {
                SignInEntry current;
                if(!byKey.TryGetValue(r.Key,out current) || current.Kind<0) {unresolved++;continue;}
                if(!SignInEntry.Same(current.State,r.Marker)) {
                    if(!SignInEntry.Same(current.State,r.Before) || !SignInEntry.Same(current.Content,r.Content)) preserved++;
                    continue;
                }
                // A task stamp of zero means a crash before the readback.
                // A different nonzero stamp is a subsequent user/app edit.
                if(!r.Owns(current)) {
                    if(r.Source==StartupSource.Package && r.Stamp!=0 && r.Stamp!=current.Revision) preserved++;
                    else unresolved++;
                    continue;
                }
                var result=store.Change(current,r.Before);
                if(!SignInEntry.Same(result.State,r.Before) || !SignInEntry.Same(result.Content,r.Content)) unresolved++;
                else restored++;
            } catch(InvalidOperationException){unresolved++;}
              catch(IOException){unresolved++;}
              catch(UnauthorizedAccessException){unresolved++;}
              catch(System.Security.SecurityException){unresolved++;}
        }
        // Verify the whole live inventory after the last write, not only
        // individual readbacks. Never overwrite a newer choice on a prior row.
        bool stable=false;
        if(unresolved==0 && preserved==0 && Active) {
            var final=store.Inspect().ToDictionary(e=>e.Key);
            stable=final.Count<=Limit && !final.Values.Any(e=>e.Kind<0) &&
                final.Values.Count(e=>e.Kind==1)==plan.Count;
            foreach(var r in plan) {
                SignInEntry now;
                if(!final.TryGetValue(r.Key,out now) || now.Kind<0 || r.Owns(now)) {unresolved++;continue;}
                if(!SignInEntry.Same(now.State,r.Before) || !SignInEntry.Same(now.Content,r.Content))
                    stable=false;
            }
        } else if(!Active) stable=true;
        note("account-startup restored-verified="+restored+" preserved-user-change="+preserved+
            " unresolved="+unresolved+" stable="+stable);
        if(unresolved!=0) throw new InvalidOperationException("account-startup-recovery-incomplete");
        if(!SignInEntry.Same(disk,ReadJournal())) throw new InvalidOperationException("signin-journal-changed");
        File.Delete(journal);
        Restored=preserved==0 && stable;
        records=null; written=null; executables.Clear();
    }
}
}
