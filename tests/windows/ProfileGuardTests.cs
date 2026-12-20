using System;
using System.IO;
using RailLocal;

// Run in a private empty directory. No process launch, login, or registry access.
static class TestProfileGuard {
    static void Check(bool ok, string label) {
        if (!ok) throw new Exception(label);
    }
    public static void Main() {
        string root = AppDomain.CurrentDomain.BaseDirectory;
        string dir = Path.Combine(root, "StarRailNative");
        string marker = Path.Combine(dir, ProfileGuard.FileName);
        Check(!ProfileGuard.IsProtected(root), "missing directory");
        Check(ProfileGuard.IsProtected(""), "missing home");
        Check(ProfileGuard.IsProtected("relative"), "relative home");
        Check(ProfileGuard.IsProtected(root+"\0"), "invalid home");
        foreach (string arg in new[]{"connect","connect-pause-steam","connect-all-user","reconnect"})
            Check(ProfileGuard.OpensSession(arg), arg);
        foreach (string arg in new[]{"probe","check","reconnect-check","restore-steam","restore-apps"})
            Check(!ProfileGuard.OpensSession(arg), arg);
        Directory.CreateDirectory(dir);
        try {
            Check(!ProfileGuard.IsProtected(root), "no marker");
            File.WriteAllBytes(marker,new byte[0]);
            Check(ProfileGuard.IsProtected(root), "partial write");
            File.WriteAllText(marker,"unknown-format");
            Check(ProfileGuard.IsProtected(root), "malformed marker");
            File.Delete(marker);
            Directory.CreateDirectory(marker);
            Check(ProfileGuard.IsProtected(root), "unexpected directory");
        } finally {
            if (File.Exists(marker)) File.Delete(marker);
            if (Directory.Exists(marker)) Directory.Delete(marker);
            Directory.Delete(dir);
        }
        Console.WriteLine("verified");
    }
}
