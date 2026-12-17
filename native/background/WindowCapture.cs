using System;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;
using System.Runtime.InteropServices.WindowsRuntime;
using System.Threading;
using Windows.Graphics.Capture;
using Windows.Graphics.DirectX;
using Windows.Graphics.DirectX.Direct3D11;
using Windows.Graphics.Imaging;

namespace RailBackground {
// A capture item is created only for the previously bound HWND. Never copy the desktop.
internal static class WindowCapture {
    [ComImport, Guid("3628E81B-3CAC-4C60-B7F4-23CE0E0C3356"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface ItemFactory {
        IntPtr CreateForWindow(IntPtr hwnd,ref Guid id);
    }
    [ComImport, Guid("5B0D3235-4DBA-4D44-865E-8F1D0E4FD04D"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface Bytes {
        void GetBuffer(out IntPtr start,out uint length);
    }
    [DllImport("d3d11.dll", PreserveSig=false)]
    static extern void D3D11CreateDevice(IntPtr adapter,int driverType,IntPtr software,uint flags,
        IntPtr levels,uint count,uint sdk,out IntPtr device,out uint level,out IntPtr context);
    [DllImport("d3d11.dll", PreserveSig=false)]
    static extern void CreateDirect3D11DeviceFromDXGIDevice(IntPtr dxgi,out IntPtr device);
    [DllImport("dwmapi.dll")]
    static extern int DwmGetWindowAttribute(IntPtr hwnd,int attribute,out Rectangle r,int length);

    static GraphicsCaptureItem Item(IntPtr hwnd) {
        var factory=(ItemFactory)WindowsRuntimeMarshal.GetActivationFactory(typeof(GraphicsCaptureItem));
        var iid=new Guid("79C3F95B-31F7-4EC2-A464-632EF5D30760");
        var raw=factory.CreateForWindow(hwnd,ref iid);
        try { return (GraphicsCaptureItem)Marshal.GetObjectForIUnknown(raw); }
        finally { Marshal.Release(raw); }
    }
    static IDirect3DDevice Device() {
        IntPtr d,ctx; uint level;
        D3D11CreateDevice(IntPtr.Zero,1,IntPtr.Zero,32,IntPtr.Zero,0,7,out d,out level,out ctx);
        try {
            var iid=new Guid("54EC77FA-1377-44E6-8C32-88FD5F44C84C");
            IntPtr dxgi;
            Marshal.ThrowExceptionForHR(Marshal.QueryInterface(d,ref iid,out dxgi));
            try {
                IntPtr raw; CreateDirect3D11DeviceFromDXGIDevice(dxgi,out raw);
                try { return (IDirect3DDevice)Marshal.GetObjectForIUnknown(raw); }
                finally { Marshal.Release(raw); }
            } finally { Marshal.Release(dxgi); }
        } finally { Marshal.Release(d); Marshal.Release(ctx); }
    }
    static void ReadClient(Direct3D11CaptureFrame frame,IntPtr hwnd,Rectangle client,Action<Bitmap,long> accept) {
        int w=frame.ContentSize.Width,h=frame.ContentSize.Height;
        Rectangle rect;
        if(w==client.Width && h==client.Height) rect=new Rectangle(Point.Empty,client.Size);
        else {
            Rectangle edges;
            if(DwmGetWindowAttribute(hwnd,9,out edges,16)!=0 || edges.Width-edges.X!=w || edges.Height-edges.Y!=h)
                throw new InvalidOperationException("ambiguous-client-offset");
            rect=new Rectangle(client.X-edges.X,client.Y-edges.Y,client.Width,client.Height);
        }
        if(!new Rectangle(0,0,w,h).Contains(rect)) throw new InvalidOperationException("client-outside-frame");
        var op=SoftwareBitmap.CreateCopyFromSurfaceAsync(frame.Surface);
        var sw=Stopwatch.StartNew();
        while(op.Status==Windows.Foundation.AsyncStatus.Started) {
            if(sw.ElapsedMilliseconds>1500) { op.Cancel(); throw new InvalidOperationException("copy-timeout"); }
            Thread.Sleep(2);
        }
        using(var source=op.GetResults()) {
            if(source.PixelWidth!=w || source.PixelHeight!=h || source.BitmapPixelFormat!=BitmapPixelFormat.Bgra8)
                throw new InvalidOperationException("capture-size-changed");
            // Read the client rectangle in place. The temporary bitmap and
            // all JPEG work must finish while the WGC frame is still locked.
            using(var pixels=source.LockBuffer(BitmapBufferAccessMode.Read))
            using(var reference=pixels.CreateReference()) {
                var plane=pixels.GetPlaneDescription(0);
                IntPtr bytes; uint length;
                ((Bytes)reference).GetBuffer(out bytes,out length);
                int stride=plane.Stride;
                long offset=plane.StartIndex+(long)rect.Top*stride+4L*rect.Left;
                long end=offset+(long)(rect.Height-1)*stride+4L*rect.Width;
                if(bytes==IntPtr.Zero || plane.Width!=w || plane.Height!=h || plane.StartIndex<0 ||
                    stride<4L*w || (stride&3)!=0 || offset<0 || end>length || end>int.MaxValue)
                    throw new InvalidOperationException("invalid-frame-layout");
                using(var view=new Bitmap(rect.Width,rect.Height,stride,PixelFormat.Format32bppRgb,
                    IntPtr.Add(bytes,(int)offset))) accept(view,frame.SystemRelativeTime.Ticks);
            }
        }
    }
    public static void Collect(IntPtr hwnd,Rectangle client,int count,Action<Bitmap,long> accept) {
        if(!GraphicsCaptureSession.IsSupported()) throw new InvalidOperationException("wgc-unavailable");
        var item=Item(hwnd);
        if(item.Size.Width<=0 || item.Size.Height<=0 || item.Size.Width>7800 || item.Size.Height>4450)
            throw new InvalidOperationException("unexpected-frame-size");
        using(var device=Device())
        using(var pool=Direct3D11CaptureFramePool.CreateFreeThreaded(device,DirectXPixelFormat.B8G8R8A8UIntNormalized,2,item.Size))
        using(var session=pool.CreateCaptureSession(item)) {
            session.IsCursorCaptureEnabled=false;
            session.StartCapture();
            var timeout=Stopwatch.StartNew();
            long prior=-1;
            for(int i=0;i<count;) {
                if(timeout.ElapsedMilliseconds>=1800) throw new InvalidOperationException("window-frame-timeout");
                using(var f=pool.TryGetNextFrame()) {
                    if(f!=null && f.SystemRelativeTime.Ticks>prior) {
                        prior=f.SystemRelativeTime.Ticks;
                        ReadClient(f,hwnd,client,accept);
                        i++;
                        timeout.Restart();
                        continue;
                    }
                }
                Thread.Sleep(3);
            }
        }
    }
}
}
