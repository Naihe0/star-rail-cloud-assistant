using Microsoft.Win32;
using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;

namespace RailLocal {
public static class StartupPreview {
    // This entry point only reads the current user's Run and approval keys.
    public static int Count(string apps) {
        return new UserStartupPause(new WindowsUserStartup(), ".", delegate(string _) {}).Preview(apps);
    }
}
// The launch commands are always read-only. Only explicitly selected desktop
// apps can have their per-user startup approval paused during one sign-in.
internal interface IUserStartup {
    string[] Names();
    string Command(string name);
    byte[] Read(string name);
    void Replace(string name, byte[] expected, byte[] replacement);
}
internal sealed class WindowsUserStartup : IUserStartup {
    const string Run = @"Software\Microsoft\Windows\CurrentVersion\Run";
    const string Approval = @"Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run";
    public string[] Names() {
        using (var key = Registry.CurrentUser.OpenSubKey(Run))
            return key == null ? new string[0] : key.GetValueNames();
    }
    public string Command(string name) {
        using (var key = Registry.CurrentUser.OpenSubKey(Run)) {
            if (key == null) return null;
            object value = key.GetValue(name, null, RegistryValueOptions.DoNotExpandEnvironmentNames);
            return value != null && key.GetValueKind(name)==RegistryValueKind.String ? value as string : null;
        }
    }
    static byte[] Bytes(RegistryKey key, string name) {
        if (key == null) throw new InvalidOperationException("missing-user-startup-approval-key");
        object data = key.GetValue(name, null, RegistryValueOptions.DoNotExpandEnvironmentNames);
        if (data == null) return null;
        if (key.GetValueKind(name)!=RegistryValueKind.Binary || !(data is byte[]))
            throw new InvalidOperationException("unknown-user-startup-approval");
        return (byte[])data;
    }
    public byte[] Read(string name) {
        using (var key = Registry.CurrentUser.OpenSubKey(Approval)) return Bytes(key,name);
    }
    public void Replace(string name, byte[] expected, byte[] replacement) {
        using (var key = Registry.CurrentUser.OpenSubKey(Approval,true)) {
            if (!UserStartupPause.Equal(Bytes(key,name),expected))
                throw new InvalidOperationException("user-startup-approval-changed");
            if (replacement == null) key.DeleteValue(name,true);
            else key.SetValue(name,replacement,RegistryValueKind.Binary);
            key.Flush();
        }
    }
}

internal sealed class UserStartupPause {
    // No command, path, browser profile name or executable from the registry
    // is ever used as a command-line argument, log line or recovery filename.
    static readonly Dictionary<string,string[]> Apps = new Dictionary<string,string[]>(StringComparer.OrdinalIgnoreCase) {
        {"Chrome", new[]{@"GoogleChromeAutoLaunch_[a-f0-9]{16,64}","chrome.exe"}},
        {"Edge", new[]{@"MicrosoftEdgeAutoLaunch_[a-f0-9]{16,64}","msedge.exe"}},
        {"QQ", new[]{"QQNT","QQ.exe"}},
        {"Discord", new[]{"Discord","Update.exe"}},
        {"OneDrive", new[]{"OneDrive","OneDrive.exe"}},
        {"GoogleDrive", new[]{"GoogleDriveFS","GoogleDriveFS.exe"}},
        {"WallpaperEngine", new[]{"WallpaperEngine","wallpaper32.exe"}},
        {"Gemini", new[]{"Gemini","GeminiAppLauncher.exe"}},
        {"LGHUB", new[]{"LGHUB","lghub_system_tray.exe"}}
    };
    const RegexOptions Opt=RegexOptions.IgnoreCase|RegexOptions.CultureInvariant;
    static readonly byte[] Enabled = {2,0,0,0,0,0,0,0,0,0,0,0};
    const string FileName = "user-startup.pending";
    readonly IUserStartup store;
    readonly string journal;
    readonly Action<string> log;
    readonly HashSet<string> executables = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
    byte[] pending;
    internal bool Active { get { return pending!=null; } }
    internal bool Pending { get { return File.Exists(journal); } }
    internal UserStartupPause(IUserStartup registry,string dir,Action<string> note) {
        store=registry; journal=Path.Combine(dir,FileName); log=note;
    }
    internal static bool Equal(byte[] a,byte[] b) { return a==null ? b==null : b!=null && a.SequenceEqual(b); }
    static byte[] Digest(string s) {
        using (var sha=SHA256.Create()) return sha.ComputeHash(Encoding.Unicode.GetBytes(s));
    }
    internal static string[] SelectApps(string value) {
        string[] apps=(value??"").Split(',');
        if (apps.Length>Apps.Count || apps.Any(a=>!Apps.ContainsKey(a)) ||
            apps.Distinct(StringComparer.OrdinalIgnoreCase).Count()!=apps.Length)
            throw new InvalidOperationException("unknown-or-duplicate-user-startup-app");
        return apps;
    }
    static bool Matches(string name,string app) {
        return Regex.IsMatch(name,@"\A"+Apps[app][0]+@"\z",Opt);
    }
    static bool Recognized(string command,string app) {
        if (String.IsNullOrEmpty(command) || command.Length>4096 || command.IndexOfAny(new[]{'\r','\n','\0'})>=0)
            return false;
        string exe=Regex.Escape(Apps[app][1]);
        return Regex.IsMatch(command, "^\\s*\"[A-Za-z]:\\\\[^\"\\r\\n]+\\\\"+exe+"\"(?:\\s|$)",Opt)
            && (!app.Equals("Discord",StringComparison.OrdinalIgnoreCase) ||
                command.IndexOf("Discord.exe",StringComparison.OrdinalIgnoreCase)>=0);
    }
    internal bool WasLaunched(string command) {
        if (executables.Count==0 || String.IsNullOrEmpty(command)) return false;
        // Events 9707/9708 can omit the executable directory and opening
        // quote, leaving e.g. chrome.exe" --argument. Only inspect the
        // leading executable, never an arbitrary substring in its arguments.
        var first=Regex.Match(command,@"\A\s*""?(?:[a-z]:\\[^""\r\n]*\\)?([^""\\/\s]+\.exe)""?(?=\s|\z)",Opt);
        return first.Success && executables.Contains(first.Groups[1].Value);
    }
    sealed class Entry {
        internal string name, executable;
        internal byte[] original, marker, hash;
    }
    List<Entry> Plan(string list) {
        var found=new List<Entry>();
        var names=store.Names();
        foreach (var app in SelectApps(list)) {
            foreach (var name in names.Where(n=>Matches(n,app))) {
                string command=store.Command(name);
                if (!Recognized(command,app)) throw new InvalidOperationException("unrecognized-startup-"+app);
                byte[] current=store.Read(name);
                if (current!=null && current.Length==12 && BitConverter.ToUInt32(current,0)==3) continue;
                if (current!=null && !Equal(current,Enabled)) throw new InvalidOperationException("unsupported-startup-state-"+app);
                var paused=new byte[12];
                paused[0]=3;
                BitConverter.GetBytes(DateTime.UtcNow.ToFileTimeUtc()).CopyTo(paused,4);
                found.Add(new Entry { name=name, executable=Apps[app][1], original=current, marker=paused, hash=Digest(command) });
            }
        }
        if (found.Count>64) throw new InvalidOperationException("too-many-app-startup-entries");
        return found;
    }
    internal int Preview(string list) { return Plan(list).Count; }
    internal bool VerifyPaused(int expected) {
        if (!Active || !Pending || pending.Length!=expected*Size+32 ||
            !Equal(pending,File.ReadAllBytes(journal))) return false;
        var names=store.Names();
        for (int i=0;i<expected*Size;i+=Size) {
            byte[] id=pending.Skip(i).Take(32).ToArray();
            string name=names.SingleOrDefault(k=>Equal(id,Digest(k)));
            if (name==null || !Equal(store.Read(name),pending.Skip(i+65).Take(12).ToArray()) ||
                !Equal(Digest(store.Command(name)??""),pending.Skip(i+32).Take(32).ToArray())) return false;
        }
        return true;
    }

    // Write every intended change before the first registry write. An entry
    // stores a hash of the value name, a command hash, an original-state flag
    // (absent or canonical enabled), and our timestamped disabled marker.
    const int Size=32+32+1+12;
    static byte[] Pack(List<Entry> entries) {
        byte[] data=entries.SelectMany(r=>Digest(r.name).Concat(r.hash)
            .Concat(new[]{(byte)(r.original==null?0:1)}).Concat(r.marker)).ToArray();
        using (var sha=SHA256.Create()) return data.Concat(sha.ComputeHash(data)).ToArray();
    }
    static void Check(byte[] data) {
        int bytes=data.Length-32;
        if (bytes<Size || bytes%Size!=0 || bytes>64*Size)
            throw new InvalidOperationException("invalid-user-startup-journal");
        using (var sha=SHA256.Create())
            if (!sha.ComputeHash(data,0,bytes).SequenceEqual(data.Skip(bytes)))
                throw new InvalidOperationException("invalid-user-startup-checksum");
        for (int i=0;i<bytes;i+=Size)
            if (data[i+64]>1 || BitConverter.ToInt32(data,i+65)!=3 || BitConverter.ToInt64(data,i+69)<=0)
                throw new InvalidOperationException("invalid-user-startup-marker");
    }
    internal void Begin(string list) {
        if (Active || Pending) throw new InvalidOperationException("user-startup-recovery-required");
        var entries=Plan(list);
        if (entries.Count==0) return;
        var data=Pack(entries);
        using(var stream=new FileStream(journal,FileMode.CreateNew,FileAccess.Write,FileShare.None)) {
            stream.Write(data,0,data.Length);
            stream.Flush(true);
        }
        pending=data;
        try {
            foreach (var r in entries) {
                string cmd=store.Command(r.name);
                if (cmd==null || !Equal(r.hash,Digest(cmd))) throw new InvalidOperationException("startup-command-changed");
                store.Replace(r.name,r.original,r.marker);
                if (!Equal(r.marker,store.Read(r.name)) || cmd!=store.Command(r.name))
                    throw new InvalidOperationException("startup-pause-not-confirmed");
                executables.Add(r.executable);
            }
            log("user-startup paused-verified count="+entries.Count);
        } catch {
            RestorePending();
            throw;
        }
    }
    internal void RestorePending() {
        if (!Active && !Pending) return;
        if (!Active) {
            var info=new FileInfo(journal);
            if (info.Length>64*Size+32 || (info.Attributes & FileAttributes.ReparsePoint)!=0)
                throw new InvalidOperationException("invalid-user-startup-file");
        }
        byte[] data=pending ?? File.ReadAllBytes(journal);
        Check(data);
        var names=store.Names();
        int unresolved=0, restored=0, preserved=0;
        for (int i=0;i<data.Length-32;i+=Size) {
            try {
                var id=data.Skip(i).Take(32).ToArray();
                string name=names.SingleOrDefault(k=>Apps.Keys.Any(app=>Matches(k,app)) && Equal(id,Digest(k)));
                if (name==null) { unresolved++; continue; }
                var marker=data.Skip(i+65).Take(12).ToArray();
                byte[] original=data[i+64]==0 ? null : Enabled;
                byte[] current=store.Read(name);
                if (!Equal(current,marker)) {
                    if (!Equal(current,original)) preserved++;
                    continue;
                }
                string command=store.Command(name);
                if (!Apps.Keys.Any(app=>Matches(name,app) && Recognized(command,app)) ||
                    !Digest(command).SequenceEqual(data.Skip(i+32).Take(32))) { unresolved++; continue; }
                store.Replace(name,marker,original);
                if (!Equal(original,store.Read(name))) { unresolved++; continue; }
                restored++;
            } catch (InvalidOperationException) { unresolved++; }
              catch (UnauthorizedAccessException) { unresolved++; }
              catch (IOException) { unresolved++; }
              catch (System.Security.SecurityException) { unresolved++; }
        }
        log("user-startup restored-verified="+restored+" preserved-user-change="+preserved+" unresolved="+unresolved);
        if (unresolved>0) throw new InvalidOperationException("user-startup-recovery-incomplete");
        if (Pending) {
            var info=new FileInfo(journal);
            if (info.Length!=data.Length || (info.Attributes & FileAttributes.ReparsePoint)!=0 ||
                !Equal(data,File.ReadAllBytes(journal))) throw new InvalidOperationException("user-startup-journal-changed");
            File.Delete(journal);
        }
        pending=null;
        executables.Clear();
    }
}
}
