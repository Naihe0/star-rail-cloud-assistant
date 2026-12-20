// Shared checks. This code never enables remote desktop or changes a Windows policy.
using System;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Security.Principal;
using System.ComponentModel;
using System.Management;
using System.Text.RegularExpressions;

namespace RailLocal {
// Per-Windows-profile opt-out. Lives outside "active" so a teardown, a
// fresh checkout or a rebuild cannot reset it. Never disable startup items
// as a workaround for a protected desktop.
internal static class ProfileGuard {
    internal const int BlockedExit = 4;
    internal const string FileName = "profile-protected.v1";
    internal static bool IsProtected(string home) {
        try {
            if (String.IsNullOrWhiteSpace(home) || !System.IO.Path.IsPathRooted(home)) return true;
            System.IO.File.GetAttributes(System.IO.Path.Combine(home, "StarRailNative", FileName));
            return true; // Includes an empty marker, a directory or a reparse point.
        } catch (System.IO.FileNotFoundException) { return false; }
          catch (System.IO.DirectoryNotFoundException) { return false; }
          catch (Exception) { return true; } // Inaccessible or indeterminate.
    }
    internal static bool Current {
        get { return IsProtected(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData)); }
    }
    internal static bool OpensSession(string operation) {
        return operation=="connect" || operation=="connect-pause-steam" || operation=="connect-all-user" || operation=="reconnect";
    }
    internal static void RequireUnprotected() {
        if (Current) throw new InvalidOperationException("protected-windows-profile");
    }
    // A trial is a single, separately selected, all-app startup measurement.
    // It cannot alter the marker or authorize a normal login or a reconnect.
    internal static void RequireTrialProfile() {
        string home=Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
        string path=System.IO.Path.Combine(home,"StarRailNative",FileName);
        if (!System.IO.Path.IsPathRooted(home) || !Current ||
            (System.IO.File.GetAttributes(path) & System.IO.FileAttributes.ReparsePoint)!=0 ||
            System.IO.File.ReadAllText(path)!="Deny new Windows child logons and Play for this profile.\r\n")
            throw new InvalidOperationException("unverified-trial-profile");
    }
    internal static string TrialPath(string dir,int host,long epoch) {
        return System.IO.Path.Combine(dir,"trial-"+host+"-"+epoch+".ready");
    }
}

internal static class Isolation {
    // The dispatcher and the isolated worker can log at the same instant.
    // A temporary sharing violation must not orphan an already started worker.
    internal static void AppendLog(string path, string line) {
        for (int retry=0;;retry++) {
            try {
                System.IO.File.AppendAllText(path,line);
                return;
            } catch (System.IO.IOException error) {
                int code=error.HResult & 0xffff;
                if ((code!=32 && code!=33) || retry>=20) throw;
                System.Threading.Thread.Sleep(10+retry);
            }
        }
    }
    [DllImport("wtsapi32.dll", SetLastError=true)]
    static extern bool WTSIsChildSessionsEnabled(out bool enabled);
    [DllImport("wtsapi32.dll", SetLastError=true)]
    static extern bool WTSGetChildSessionId(out int id);
    [DllImport("wtsapi32.dll", SetLastError=true, CharSet=CharSet.Unicode)]
    static extern bool WTSQuerySessionInformationW(IntPtr server, int session, int type, out IntPtr data, out int size);
    [DllImport("wtsapi32.dll")]
    static extern void WTSFreeMemory(IntPtr buf);
    [DllImport("kernel32.dll", EntryPoint="WTSGetActiveConsoleSessionId")]
    internal static extern int ConsoleId();
    [DllImport("user32.dll")]
    internal static extern bool SetProcessDPIAware();
    [DllImport("user32.dll")]
    internal static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")]
    internal static extern uint GetWindowThreadProcessId(IntPtr window, out int process);
    internal static readonly int Id = Process.GetCurrentProcess().SessionId;
    internal static readonly int Pid = Process.GetCurrentProcess().Id;
    internal static readonly string Sid = WindowsIdentity.GetCurrent().User.Value;
    internal static bool Enabled() {
        bool enabled;
        if (!WTSIsChildSessionsEnabled(out enabled)) throw new Win32Exception();
        return enabled;
    }
    internal static int Child() {
        int id;
        if (!WTSGetChildSessionId(out id)) {
            int e = Marshal.GetLastWin32Error();
            if (id == -1 && (e == 0 || e == 1168 || e == 7022 || e == 1)) return -1;
            throw new Win32Exception(e, "child-query-" + e);
        }
        return id;
    }
    static T Query<T>(int id, int type, Func<IntPtr,int,T> read) {
        IntPtr p; int size;
        if (!WTSQuerySessionInformationW(IntPtr.Zero, id, type, out p, out size)) throw new Win32Exception();
        try {
            if (p == IntPtr.Zero || size < 2) throw new InvalidOperationException("empty-session-info");
            return read(p,size);
        } finally { WTSFreeMemory(p); }
    }
    static string Field(int id,int type) {
        return Query<string>(id,type,(p,len)=>Marshal.PtrToStringUni(p));
    }
    internal static bool IsOurs(int id) {
        string user=Field(id,5), domain=Field(id,7);
        return user.Length>0 && domain.Length>0 &&
            new NTAccount(domain,user).Translate(typeof(SecurityIdentifier)).Value == Sid;
    }
    internal static bool Active(int id) {
        return ConnectionState(id)==0;
    }
    internal static bool Disconnected(int id) {
        return ConnectionState(id)==4;
    }
    // Disconnected is still a live login. Do not treat access denied, a stale
    // WTS child pointer, or an empty process list alone as proof of logoff.
    internal static bool LoggedOff(int child) {
        CheckParent();
        if (child<=0 || child==Id || child==ConsoleId())
            throw new InvalidOperationException("invalid-logoff-target");
        try { ConnectionState(child); return false; }
        catch (Win32Exception error) {
            if (error.NativeErrorCode!=2 && error.NativeErrorCode!=7022 && error.NativeErrorCode!=1168) throw;
        }
        var processes=Process.GetProcesses();
        try { return !Array.Exists(processes,p=>p.SessionId==child); }
        finally { foreach (var process in processes) process.Dispose(); }
    }
    static int ConnectionState(int id) {
        return Query<int>(id,8,(p,len)=>len>=4 ? Marshal.ReadInt32(p) : -1);
    }
    internal static Match LatestReady(string log) {
        return Regex.Match(log,@"^[^\r\n ]+ ready parent=(\d+) child=(\d+) epoch=(\d+) pid=(\d+)(?: game=(\d+) born=(\d+))?\r?$",
                           RegexOptions.Multiline | RegexOptions.RightToLeft);
    }
    // WMI exposes the start time even when the non-elevated host cannot open
    // a query handle to the signed, elevated game process.
    internal static long GameBirth(int pid,int session) {
        using(var query=new ManagementObjectSearcher("SELECT CreationDate,SessionId,Name FROM Win32_Process WHERE ProcessId="+pid))
        using(var result=query.Get()) {
            foreach(ManagementObject row in result) using(row) {
                if ((uint)row["SessionId"]==session && String.Equals((string)row["Name"],"StarRail.exe",StringComparison.OrdinalIgnoreCase))
                    return ManagementDateTimeConverter.ToDateTime((string)row["CreationDate"]).ToUniversalTime().ToFileTimeUtc();
            }
        }
        throw new InvalidOperationException("original-game-missing");
    }
    // The last two LARGE_INTEGERs of WTSINFOW are the logon and query times.
    internal static long Epoch(int id) {
        return Query<long>(id,24,(p,n)=>{
            if (n<48 || Marshal.ReadInt32(p,4)!=id) throw new InvalidOperationException("session-info-layout");
            long logon=Marshal.ReadInt64(p,n-16), now=Marshal.ReadInt64(p,n-8);
            if (logon<=0 || now<logon) throw new InvalidOperationException("session-time-invalid");
            return logon;
        });
    }
    internal static void CheckParent() {
        if (Id<1 || Id!=ConsoleId() || !Active(Id) || !IsOurs(Id))
            throw new InvalidOperationException("not-local-console");
        if (!Enabled()) throw new InvalidOperationException("child-sessions-disabled");
    }
    internal static void CheckPair(int parent,int child,long epoch) {
        if (child<1 || child==parent || parent<1 || ConsoleId()!=parent ||
            (Id!=child && Id!=parent) || !Active(parent) || !Active(child) ||
            Epoch(child)!=epoch || !IsOurs(child) || !IsOurs(parent))
            throw new InvalidOperationException("lost-isolation");
        if (Id==parent && Child()!=child) throw new InvalidOperationException("not-our-child");
    }
}
}
