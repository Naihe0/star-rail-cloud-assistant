// The only source is a local stdin pipe containing compressed game frames.
// ShowWithoutActivation keeps the main desktop's current application focused.
using System;
using System.Collections.Generic;
using System.Drawing;
using System.IO;
using System.Threading;
using System.Windows.Forms;
using System.Web.Script.Serialization;

namespace RailWatch {
internal sealed class RouteView : Form {
    class Frame {
        public long at {get;set;}
        public int elapsed {get;set;}
        public double x {get;set;}
        public double y {get;set;}
        public int meters {get;set;}
        public string key {get;set;}
        public int dx {get;set;}
        public int hold {get;set;}
        public string jpeg {get;set;}
    }
    static readonly JavaScriptSerializer json=new JavaScriptSerializer {MaxJsonLength=2100000};
    readonly System.Windows.Forms.Timer timer=new System.Windows.Forms.Timer {Interval=80};
    Frame pending;
    long displayed;
    Bitmap current;
    protected override bool ShowWithoutActivation { get {return true;} }
    internal RouteView() {
        Text="星穹铁道  ·  实时寻路观察  /  只读";
        BackColor=Color.FromArgb(15,20,30);
        ClientSize=new Size(800,496);
        MinimumSize=new Size(448,309);
        DoubleBuffered=true;
        ResizeRedraw=true;
        timer.Tick+=(s,e)=>{
            Frame next=Interlocked.Exchange(ref pending,null);
            if(next!=null) {
                if(current!=null) current.Dispose();
                current=Render(next);
                displayed=next.at;
                Invalidate();
            } else if(current!=null && Now()-displayed>2200) {
                current.Dispose();current=null;Invalidate();
            }
        };
        Shown+=(s,e)=>{
            timer.Start();
            new Thread(Read) {IsBackground=true}.Start();
        };
        FormClosed+=(s,e)=>{timer.Dispose();if(current!=null)current.Dispose();};
    }
    static long Now(){return DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();}
    void Read() {
        try {
            string line;
            while((line=Console.ReadLine())!=null) {
                var frame=json.Deserialize<Frame>(line);
                if(Now()-frame.at<=1500) Interlocked.Exchange(ref pending,frame);
            }
        } catch { /* close the preview only */ }
        try { BeginInvoke(new Action(Close)); } catch(InvalidOperationException) {}
    }
    static Bitmap Render(Frame f) {
        using(var ms=new MemoryStream(Convert.FromBase64String(f.jpeg)))
        using(var image=Image.FromStream(ms,false,true)) {
            if(image.Width!=1280 || image.Height!=720) throw new InvalidDataException();
            var bitmap=new Bitmap(960,594);
            using(var g=Graphics.FromImage(bitmap))
            using(var label=new Font("Microsoft YaHei UI",11,FontStyle.Regular))
            using(var value=new Font("Consolas",14,FontStyle.Bold))
            using(var ring=new Pen(Color.FromArgb(96,235,233),2))
            using(var strip=new SolidBrush(Color.FromArgb(18,26,41)))
            using(var accent=new SolidBrush(ring.Color))
            using(var dim=new SolidBrush(Color.FromArgb(181,196,219))) {
                g.DrawImage(image,0,0,960,540);
                g.FillRectangle(strip,0,517,126,23);
                if(f.x>0 && f.y>0) g.DrawEllipse(ring,(int)(960*f.x)-15,(int)(540*f.y)-15,30,30);
                g.FillRectangle(strip,0,540,960,54);
                g.DrawString("只读观察",label,accent,18,557);
                g.DrawString("目标",label,dim,130,557);
                g.DrawString(f.meters>0?f.meters+" m":"--",value,Brushes.White,177,556);
                g.DrawString("上次移动",label,dim,282,557);
                g.DrawString(f.key.Length==0?"--":f.key+" / "+f.hold+" ms",value,Brushes.White,364,556);
                g.DrawString("转向",label,dim,566,557);
                g.DrawString(f.dx==0?"--":f.dx.ToString("+0;-0"),value,Brushes.White,614,556);
                g.DrawString("本段",label,dim,754,557);
                g.DrawString((f.elapsed/1000.0).ToString("0.0")+" s",value,Brushes.White,808,556);
            }
            return bitmap;
        }
    }
    protected override void OnPaint(PaintEventArgs e) {
        base.OnPaint(e);
        if(current==null) {
            TextRenderer.DrawText(e.Graphics,"等待新的游戏画面",Font,ClientRectangle,Color.LightGray,
                TextFormatFlags.HorizontalCenter|TextFormatFlags.VerticalCenter);
            return;
        }
        double s=Math.Min(ClientSize.Width/960.0,ClientSize.Height/594.0);
        int w=(int)(960*s),h=(int)(594*s);
        e.Graphics.DrawImage(current,(ClientSize.Width-w)/2,(ClientSize.Height-h)/2,w,h);
    }
    [STAThread]
    static void Main(string[] args) {
        if(args.Length==1 && args[0]=="--check") {
            var times=new List<long>();
            string line;
            while((line=Console.ReadLine())!=null) {
                Frame f=json.Deserialize<Frame>(line);
                using(var bmp=Render(f)) times.Add(Now()-f.at);
            }
            times.Sort();
            int n=times.Count;
            Console.WriteLine(json.Serialize(new {rendered=n,p50=n>0?times[(n-1)/2]:0,
                p95=n>0?times[(int)Math.Ceiling(n*.95)-1]:0}));
            return;
        }
        if(args.Length!=0) return;
        Application.EnableVisualStyles();
        Application.Run(new RouteView());
    }
}
}
