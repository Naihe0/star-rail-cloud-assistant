using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using Microsoft.Win32;
using Microsoft.Win32.SafeHandles;

namespace RailLocal {
// Explorer keeps these empty keys across child logoffs. An ID alone is
// never proof of ownership. A stamp of zero denotes absence.
internal struct MarkerState {
    internal long Logon, Run, Startup;
}

internal interface ISessionMarkers {
    Dictionary<int,int> Existing();
    MarkerState Read(int child);
    void Remove(int child, bool startup, long logon, long stamp, Func<int,bool> loggedOff);
}

internal sealed class ExplorerMarkers : ISessionMarkers {
    internal const string Root=@"Software\Microsoft\Windows\CurrentVersion\Explorer\SessionInfo";
    const string Run="RunStuffHasBeenRun", Startup="StartupHasBeenRun";
    readonly RegistryKey hive;
    internal ExplorerMarkers() : this(Registry.CurrentUser) {}
    internal ExplorerMarkers(RegistryKey root) {
        if (root==null) throw new ArgumentNullException("root");
        hive=root;
    }
    [DllImport("advapi32.dll", ExactSpelling=true)]
    static extern int RegQueryInfoKeyW(SafeRegistryHandle key, IntPtr cls, IntPtr length, IntPtr reserved,
        out int children, IntPtr maxName, IntPtr maxClass, out int values, IntPtr maxValue,
        IntPtr maxData, IntPtr security, out long written);

    static string PathFor(int id) {
        if (id<1) throw new InvalidOperationException("invalid-session-number");
        return Root+@"\"+id.ToString(CultureInfo.InvariantCulture);
    }
    public Dictionary<int,int> Existing() {
        var masks=new Dictionary<int,int>();
        using (var root=hive.OpenSubKey(Root,false)) {
            if (root==null) return masks;
            foreach (string name in root.GetSubKeyNames()) {
                int id;
                if (!int.TryParse(name,NumberStyles.None,CultureInfo.InvariantCulture,out id) || id<1) continue;
                using (var key=root.OpenSubKey(name,false)) {
                    if (key==null) continue;
                    var names=key.GetSubKeyNames();
                    masks[id]=(names.Contains(Run,StringComparer.OrdinalIgnoreCase) ? 1 : 0) |
                        (names.Contains(Startup,StringComparer.OrdinalIgnoreCase) ? 2 : 0);
                }
            }
        }
        return masks;
    }
    static long Stamp(RegistryKey session, string name) {
        using (var key=session.OpenSubKey(name,false)) {
            if (key==null) return 0;
            int children,values;
            long written;
            IntPtr z=IntPtr.Zero;
            int rc=RegQueryInfoKeyW(key.Handle,z,z,z,out children,z,z,out values,z,z,z,out written);
            if (rc!=0) throw new Win32Exception(rc);
            if (children!=0 || values!=0 || written<=0) throw new InvalidOperationException("unexpected-marker-shape");
            return written;
        }
    }
    static long Logon(RegistryKey session) {
        object value=session.GetValue("LastLogonTime",null,RegistryValueOptions.DoNotExpandEnvironmentNames);
        if (value==null) return 0;
        var data=value as byte[];
        if (data!=null && data.Length==8) return BitConverter.ToInt64(data,0);
        if (value is long) return (long)value;
        throw new InvalidOperationException("unexpected-session-logon-format");
    }
    public MarkerState Read(int child) {
        using (var key=hive.OpenSubKey(PathFor(child),false)) {
            if (key==null) return new MarkerState();
            return new MarkerState {Logon=Logon(key),Run=Stamp(key,Run),Startup=Stamp(key,Startup)};
        }
    }
    public void Remove(int child,bool startup,long logon,long stamp,Func<int,bool> loggedOff) {
        string name=startup ? Startup : Run;
        using (var session=hive.OpenSubKey(PathFor(child),true)) {
            if (session==null) return;
            // Keep the parent key open; never delete a tree, a value or the
            // session key. Recheck after waiting and before each single write.
            if (!loggedOff(child) || logon<=0 || Logon(session)!=logon || stamp<=0 || Stamp(session,name)!=stamp)
                throw new InvalidOperationException("session-marker-changed");
            session.DeleteSubKey(name,true);
        }
    }
}

internal sealed class SessionMarkers {
    internal const string FileName="session-markers.pending";
    readonly string path;
    readonly ISessionMarkers store;
    readonly Func<int,bool> loggedOff;
    readonly Action<string> note;
    Dictionary<int,int> existing;
    int parent, child, excluded;
    long epoch;
    MarkerState owned;
    byte[] checkpoint;
    internal bool Bound { get { return child>0; } }
    internal bool Pending { get { return File.Exists(path); } }
    internal bool WaitingForShell {
        get { return owned.Logon==0 || ((excluded&1)==0 && owned.Run==0) || ((excluded&2)==0 && owned.Startup==0); }
    }

    internal SessionMarkers(string dir,ISessionMarkers registry,Func<int,bool> gone,Action<string> log) {
        path=Path.Combine(dir,FileName); store=registry; loggedOff=gone; note=log;
    }
    internal void BeforeConnect() {
        if (Pending || Bound) throw new InvalidOperationException("session-markers-pending");
        existing=store.Existing();
    }
    // Only called for a WTS-verified pair. A reconnect must continue the
    // original receipt. It cannot adopt arbitrary markers found on disk.
    internal void Bind(int console,int session,long birth) {
        if (console<=0 || session<=0 || console==session || birth<=0)
            throw new InvalidOperationException("invalid-marker-owner");
        if (!Bound && Pending) Load();
        if (Bound) {
            if (parent!=console || child!=session || epoch!=birth)
                throw new InvalidOperationException("marker-binding-mismatch");
            return;
        }
        if (existing==null) throw new InvalidOperationException("missing-marker-baseline");
        parent=console; child=session; epoch=birth;
        existing.TryGetValue(child,out excluded);
    }
    // The first sample may precede Explorer. Refresh after the shell pass
    // and just before requesting logoff. Never adopt a changed marker.
    internal void Capture(long? observedAt=null) {
        if (!Bound) throw new InvalidOperationException("invalid-marker-epoch");
        var state=store.Read(child);
        long now=observedAt ?? DateTime.UtcNow.ToFileTimeUtc();
        if (now<epoch) throw new InvalidOperationException("invalid-marker-epoch");
        if (state.Logon<epoch && owned.Logon==0) return;
        if (state.Logon>now || (owned.Logon!=0 && state.Logon!=owned.Logon))
            throw new InvalidOperationException("marker-logon-changed");
        var next=new MarkerState { Logon=state.Logon,
            Run=Claim(1,owned.Run,state.Run,now),Startup=Claim(2,owned.Startup,state.Startup,now) };
        if (next.Logon==owned.Logon && next.Run==owned.Run && next.Startup==owned.Startup && Pending) return;
        Save(next);
        owned=next;
        note("session-markers-tracked child="+child+" count="+Count(owned)+" excluded="+excluded);
    }
    long Claim(int mask,long original,long current,long now) {
        if ((excluded & mask)!=0) return 0;
        if (original!=0 && current!=original) throw new InvalidOperationException("session-marker-replaced");
        if (current!=0 && (current<epoch || current>now)) throw new InvalidOperationException("marker-outside-login");
        return current;
    }
    static int Count(MarkerState s) {return (s.Run==0 ? 0 : 1)+(s.Startup==0 ? 0 : 1);}

    // A disconnected login keeps its receipt for reconnect. No command
    // accepts a registry path or a cleanup target from the caller.
    // During an asynchronous End, WTS can return access denied briefly
    // before the session disappears. Let the host's existing deadline bound
    // retries. Never treat this result as evidence of logoff or retry a
    // registry error, ownership mismatch or an explicit recovery operation.
    sealed class QueryDeferred : Exception {}
    bool reportedDelay;
    bool CheckDuringLogoff(int id) {
        try { return loggedOff(id); }
        catch (Win32Exception error) {
            if (error.NativeErrorCode!=5) throw;
            throw new QueryDeferred();
        }
    }
    internal bool Complete(int console,bool ending=false) {
        if (!ending) return CompleteChecked(console,loggedOff);
        try { return CompleteChecked(console,CheckDuringLogoff); }
        catch (QueryDeferred) {
            if (!reportedDelay) note("session-logoff-query-deferred child="+child+" win32=5");
            reportedDelay=true;
            return false;
        }
    }
    bool CompleteChecked(int console,Func<int,bool> confirmGone) {
        if (!Bound && Pending) Load();
        if (!Bound) return true;
        if (console<=0 || console==child || !confirmGone(child)) return false;
        CheckReceipt();
        var current=store.Read(child);
        if (Count(current)>0 && (current.Logon!=owned.Logon || owned.Logon<epoch))
            throw new InvalidOperationException("session-marker-login-reused");
        Verify(current);
        if (owned.Startup>0 && current.Startup>0) store.Remove(child,true,owned.Logon,owned.Startup,confirmGone);
        if (owned.Run>0 && current.Run>0) store.Remove(child,false,owned.Logon,owned.Run,confirmGone);
        var after=store.Read(child);
        if (!confirmGone(child) || (after.Logon!=0 && after.Logon!=owned.Logon) ||
            ((excluded&1)==0 && after.Run!=0) || ((excluded&2)==0 && after.Startup!=0))
            throw new InvalidOperationException("session-marker-verification-failed");
        CheckReceipt();
        if (checkpoint!=null) File.Delete(path);
        note("session-markers-verified child="+child+" epoch="+epoch+" owned="+Count(owned)+" preserved="+Count(after));
        parent=child=excluded=0;
        epoch=0;
        owned=new MarkerState();
        existing=null;
        checkpoint=null;
        return true;
    }
    void Verify(MarkerState current) {
        if (((excluded&1)==0 && current.Run!=0 && current.Run!=owned.Run) ||
            ((excluded&2)==0 && current.Startup!=0 && current.Startup!=owned.Startup))
            throw new InvalidOperationException("session-marker-mismatch");
    }

    // Persist only numeric identity and stamps, protected for this Windows
    // user. A crash between the two deletions is safe to retry.
    static readonly byte[] Context=System.Text.Encoding.ASCII.GetBytes("RailLocal.SessionMarkers.v1");
    byte[] ReadReceipt() {
        var info=new FileInfo(path);
        if ((info.Attributes & FileAttributes.ReparsePoint)!=0 || info.Length>16384)
            throw new InvalidOperationException("invalid-session-marker-receipt");
        return File.ReadAllBytes(path);
    }
    void CheckReceipt() {
        if (checkpoint==null ? Pending : (!Pending || !checkpoint.SequenceEqual(ReadReceipt())))
            throw new InvalidOperationException("session-marker-receipt-changed");
    }
    void Save(MarkerState next) {
        string temp=path+"."+Guid.NewGuid().ToString("N")+".tmp";
        try {
            byte[] bytes;
            using (var buffer=new MemoryStream())
            using (var writer=new BinaryWriter(buffer)) {
                writer.Write(parent); writer.Write(child); writer.Write(excluded); writer.Write(epoch);
                writer.Write(next.Logon); writer.Write(next.Run); writer.Write(next.Startup);
                writer.Flush();
                bytes=ProtectedData.Protect(buffer.ToArray(),Context,DataProtectionScope.CurrentUser);
                using (var file=new FileStream(temp,FileMode.CreateNew,FileAccess.Write,FileShare.None)) {
                    file.Write(bytes,0,bytes.Length); file.Flush(true);
                }
            }
            CheckReceipt();
            if (checkpoint!=null) File.Replace(temp,path,null);
            else File.Move(temp,path);
            checkpoint=bytes;
        } finally { if (File.Exists(temp)) File.Delete(temp); }
    }
    void Load() {
        var protectedBytes=ReadReceipt();
        byte[] bytes=ProtectedData.Unprotect(protectedBytes,Context,DataProtectionScope.CurrentUser);
        using (var reader=new BinaryReader(new MemoryStream(bytes))) {
            int p=reader.ReadInt32(), c=reader.ReadInt32(), mask=reader.ReadInt32();
            long birth=reader.ReadInt64();
            var state=new MarkerState {Logon=reader.ReadInt64(),Run=reader.ReadInt64(),Startup=reader.ReadInt64()};
            if (reader.BaseStream.Position!=bytes.Length || p<=0 || c<=0 || p==c || birth<=0 || state.Logon<birth ||
                mask<0 || mask>3 || (state.Run!=0 && (state.Run<birth || (mask&1)!=0)) ||
                (state.Startup!=0 && (state.Startup<birth || (mask&2)!=0)))
                throw new InvalidOperationException("invalid-session-marker-receipt");
            parent=p; child=c; excluded=mask; epoch=birth; owned=state; checkpoint=protectedBytes;
        }
    }
}
}
