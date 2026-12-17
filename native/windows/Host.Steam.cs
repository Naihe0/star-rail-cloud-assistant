using Microsoft.Win32;
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Diagnostics.Eventing.Reader;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Xml;

namespace RailLocal {
internal static class SteamShellEvidence {
    const string Channel = "Microsoft-Windows-Shell-Core/Operational";
    const string Run = @"Software\Microsoft\Windows\CurrentVersion\Run";
    public static void CheckLog() {
        using (var config = new EventLogConfiguration(Channel))
            if (!config.IsEnabled) throw new InvalidOperationException("shell-startup-log-disabled");
        using (var reader = new EventLogReader(new EventLogQuery(Channel, PathType.LogName) { ReverseDirection = true }))
        using (var entry = reader.ReadEvent())
            if (entry == null) throw new InvalidOperationException("shell-startup-log-empty");
    }
    // Windows emits two Run enumerations before its delayed RunOnce pass.
    // Require balanced start/end events on the same Explorer thread. Read
    // the XML payload so localized event messages cannot affect this check.
    public static long Completed(Process explorer, Func<string,bool> pausedCommand=null) {
        string since = XmlConvert.ToString(explorer.StartTime.ToUniversalTime(), XmlDateTimeSerializationMode.Utc);
        string filter = "*[System[Execution[@ProcessID=" + explorer.Id +
            "] and TimeCreated[@SystemTime >= '" + since + "'] and (EventID=9648 or EventID=9649 or EventID=9705 or EventID=9706 or EventID=9707 or EventID=9708)]]";
        var passes = new Dictionary<int, StartupPass>();
        var envelope = new StartupEnvelope();
        long complete = 0;
        using (var reader = new EventLogReader(new EventLogQuery(Channel, PathType.LogName, filter))) {
            EventRecord entry;
            while ((entry = reader.ReadEvent()) != null) using (entry) {
                var data = entry.Properties;
                if(entry.ThreadId.HasValue) envelope.Read(entry.Id,entry.ThreadId.Value,
                    data.Count==1 ? data[0].Value as string : null,entry.RecordId ?? 0);
                if(entry.Id==9648 || entry.Id==9649) continue;
                if (entry.Id == 9707 || entry.Id == 9708) {
                    int index = entry.Id == 9708 ? 1 : 0;
                    if (data.Count > index && pausedCommand != null && pausedCommand(data[index].Value as string))
                        throw new InvalidOperationException("child-shell-started-paused-app");
                    if (data.Count > index && Regex.IsMatch(data[index].Value as string ?? "", @"\bsteam\.exe\b", RegexOptions.IgnoreCase))
                        throw new InvalidOperationException("child-shell-started-steam");
                    continue;
                }
                if (data.Count != 1 || !entry.ThreadId.HasValue) continue;
                int thread = entry.ThreadId.Value;
                StartupPass pass;
                if (!passes.TryGetValue(thread, out pass)) passes[thread] = pass = new StartupPass();
                if (pass.Read(entry.Id, data[0].Value as string)) complete = entry.RecordId ?? 0;
            }
        }
        if(complete==0 && envelope.Completed>0) return envelope.Completed;
        return complete == 0 && passes.Values.Any(pass=>pass.UnpairedOnce) ? -1 : complete;
    }
    // Some clean logins skip both Run keys. Require the whole Shell startup
    // envelope and a paired RunOnce inside it, with no Run or app activity.
    internal sealed class StartupEnvelope {
        int state, shell, once;
        long end;
        public long Completed { get {return state==6 ? end : 0;} }
        public void Read(int id,int thread,string name,long record) {
            if(state<0)return;
            if(id==9707 || id==9708 || record<=0 || thread<=0){state=-1;return;}
            if(id==9648 || id==9649) {
                if(name!="DesktopStartupApps" && name!="Finalize") return;
                if(state==0 && id==9648 && name=="DesktopStartupApps"){shell=thread;state++;return;}
                if(thread==shell && ((state==3 && id==9649 && name=="DesktopStartupApps") ||
                    (state==4 && id==9648 && name=="Finalize") ||
                    (state==5 && id==9649 && name=="Finalize"))){end=record;state++;return;}
            } else if(name==Run+"Once") {
                if(state==1 && id==9705){once=thread;state++;return;}
                if(state==2 && id==9706 && thread==once){state++;return;}
            }
            state=-1;
        }
    }
    internal sealed class StartupPass {
        string open;
        int runs;
        public bool UnpairedOnce { get; private set; }
        public bool Read(int id, string key) {
            if (key != Run && key != Run + "Once") return false;
            if (id == 9705) {
                if (open != null) runs = 0;
                open = key;
                return false;
            }
            if (open != key) {
                open = null;
                runs = 0;
                return false;
            }
            open = null;
            if (key == Run) { runs++; return false; }
            if (runs==0) UnpairedOnce=true;
            return runs == 2;
        }
    }
}

// Only the current user's Steam startup approval can be changed. The actual
// launch command is read-only and is never included in the recovery record.
internal interface ISteamStartup {
    string Command();
    byte[] Approval();
    void WriteApproval(byte[] value);
}

internal sealed class WindowsSteamStartup : ISteamStartup {
    const string Run = @"Software\Microsoft\Windows\CurrentVersion\Run";
    const string ApprovalKey = @"Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run";
    const string Value = "Steam";
    public string Command() {
        using (var key = Registry.CurrentUser.OpenSubKey(Run)) {
            if (key == null) return null;
            object data = key.GetValue(Value, null, RegistryValueOptions.DoNotExpandEnvironmentNames);
            if (data == null) return null;
            if (key.GetValueKind(Value) != RegistryValueKind.String)
                throw new InvalidOperationException("unsupported-steam-command");
            return (string)data;
        }
    }
    public byte[] Approval() {
        using (var key = Registry.CurrentUser.OpenSubKey(ApprovalKey)) {
            byte[] current = key == null ? null : key.GetValue(Value) as byte[];
            if (current == null)
                throw new InvalidOperationException("unrecognized-steam-startup-state");
            return current;
        }
    }
    public void WriteApproval(byte[] value) {
        using (var key = Registry.CurrentUser.OpenSubKey(ApprovalKey, true)) {
            if (key == null) throw new InvalidOperationException("missing-steam-startup-key");
            key.SetValue(Value, value, RegistryValueKind.Binary);
            key.Flush();
        }
    }
}

// Support the verified enabled state only. A changed value is never replaced
// on recovery. No keys, launch entries, policies, services or tasks are added.
internal sealed class SteamStartupPause {
    static readonly byte[] Enabled = {2,0,0,0,0,0,0,0,0,0,0,0};
    readonly ISteamStartup app;
    readonly string journal;
    readonly Action<string> log;
    byte[] pending;
    public bool Active { get { return pending != null; } }
    internal bool VerifyPaused() {
        return Active && File.Exists(journal) && File.ReadAllBytes(journal).SequenceEqual(pending)
            && pending.Take(12).SequenceEqual(app.Approval())
            && pending.Skip(12).SequenceEqual(Fingerprint(app.Command()??""));
    }

    public SteamStartupPause(ISteamStartup app, string dir, Action<string> log) {
        this.app = app;
        this.log = log;
        journal = Path.Combine(dir, "steam-startup.pending");
    }
    static byte[] Fingerprint(string command) {
        using (var sha = SHA256.Create()) return sha.ComputeHash(Encoding.Unicode.GetBytes(command));
    }
    static byte[] Paused(long stamp) {
        var value = new byte[12];
        value[0] = 3;
        BitConverter.GetBytes(stamp).CopyTo(value, 4);
        return value;
    }
    public void Begin(bool optedIn, bool running) {
        if (Active) throw new InvalidOperationException("steam-startup-busy");
        if (File.Exists(journal)) RestorePending();
        string command = app.Command();
        if (String.IsNullOrWhiteSpace(command) || (!optedIn && !running)) return;
        byte[] value = app.Approval();
        if (value != null && value.Length == 12 && BitConverter.ToUInt32(value, 0) == 3) {
            log("steam-startup already-off");
            return;
        }
        if (!optedIn) throw new InvalidOperationException("steam-active-review-pauseSteamStartup");
        if (value == null || !Enabled.SequenceEqual(value) ||
            !Regex.IsMatch(command, "^\\s*\"[A-Za-z]:\\\\[^\"\\r\\n]+\\\\steam\\.exe\"\\s+-silent\\s*$",
                           RegexOptions.IgnoreCase | RegexOptions.CultureInvariant))
            throw new InvalidOperationException("unrecognized-steam-startup");
        byte[] marker = Paused(DateTime.UtcNow.ToFileTimeUtc());
        // A durable timestamp and command digest allow exact-match recovery
        // after a crash, without persisting or executing a command line.
        var record = marker.Concat(Fingerprint(command)).ToArray();
        using (var f = new FileStream(journal, FileMode.CreateNew, FileAccess.Write, FileShare.None)) {
            f.Write(record, 0, record.Length);
            f.Flush(true);
        }
        pending = record;
        if (command != app.Command() || !Enabled.SequenceEqual(app.Approval()))
            throw new InvalidOperationException("steam-changed-before-pause");
        app.WriteApproval(marker);
        if (!marker.SequenceEqual(app.Approval()) || command != app.Command())
            throw new InvalidOperationException("steam-pause-unconfirmed");
        log("steam-startup temporarily-paused");
    }
    public void RestorePending() {
        if (!Active && !File.Exists(journal)) return;
        if (!Active && new FileInfo(journal).Length != 44)
            throw new InvalidOperationException("steam-startup-invalid-journal");
        byte[] data = pending ?? File.ReadAllBytes(journal);
        if (data.Length != 44 || BitConverter.ToUInt32(data,0) != 3 ||
            BitConverter.ToInt64(data,4) <= 0)
            throw new InvalidOperationException("steam-startup-invalid-journal");
        byte[] current = app.Approval();
        if (current == null) throw new InvalidOperationException("steam-startup-missing");
        string command = app.Command();
        if (data.Take(12).SequenceEqual(current)) {
            if (command == null || !data.Skip(12).SequenceEqual(Fingerprint(command)))
                throw new InvalidOperationException("steam-startup-command-changed");
            app.WriteApproval((byte[])Enabled.Clone());
            if (!Enabled.SequenceEqual(app.Approval()))
                throw new InvalidOperationException("steam-restore-unconfirmed");
            log("steam-startup restored-verified");
        } else {
            log(Enabled.SequenceEqual(current) ? "steam-startup already-restored" : "steam-startup preserved-user-change");
        }
        pending = null;
        if (File.Exists(journal) && new FileInfo(journal).Length == 44 && data.SequenceEqual(File.ReadAllBytes(journal)))
            File.Delete(journal);
    }
}
}
