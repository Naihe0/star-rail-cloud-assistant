using Microsoft.Win32;
using System;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;

namespace RailLocal {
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
