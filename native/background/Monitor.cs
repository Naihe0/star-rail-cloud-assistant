using System;
using System.Diagnostics;
using System.Linq;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;

namespace RailBackground {
// No device labels, window titles, keyboard input or screen coordinates leave this process.
internal static class Monitor {
    [ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")] class Enumerator {}
    [ComImport, Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface Endpoints {
        void EnumAudioEndpoints();
        void GetDefaultAudioEndpoint(int flow, int role, out Endpoint endpoint);
    }
    [ComImport, Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface Endpoint {
        void Activate();
        void OpenPropertyStore();
        void GetId([MarshalAs(UnmanagedType.LPWStr)] out string value);
    }
    static string Digest(string s) {
        using(var sha=SHA256.Create())
            return BitConverter.ToString(sha.ComputeHash(Encoding.UTF8.GetBytes(s))).Replace("-","").Substring(0,16);
    }
    static string[] Audio() {
        var devices=(Endpoints)new Enumerator();
        try {
            return Enumerable.Range(0,6).Select(i=>{
                Endpoint endpoint;
                try { devices.GetDefaultAudioEndpoint(i/3,i%3,out endpoint); }
                catch(COMException e) { if((uint)e.ErrorCode==0x80070490u) return "absent"; throw; }
                try { string id; endpoint.GetId(out id); return Digest(id); }
                finally { Marshal.ReleaseComObject(endpoint); }
            }).ToArray();
        } finally { Marshal.ReleaseComObject(devices); }
    }
    static string Processes(string name) {
        return Digest(string.Join(",",Process.GetProcessesByName(name)
            .Where(p=>p.SessionId==Process.GetCurrentProcess().SessionId)
            .Select(p=>p.Id+"-"+p.StartTime.ToFileTimeUtc()).OrderBy(s=>s)));
    }
    public static object State() {
        return new {audio=Audio(),steam=Processes("steam"),
            gameCount=Process.GetProcessesByName("StarRail").Length,
            childHosts=Process.GetProcessesByName("RailHost").Length};
    }
}
}
