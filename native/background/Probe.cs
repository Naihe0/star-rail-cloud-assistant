using System;
using System.Web.Script.Serialization;

namespace RailBackground {
internal static partial class Probe {
    static readonly JavaScriptSerializer Json=new JavaScriptSerializer { MaxJsonLength=24000000 };
    [MTAThread]
    static int Main(string[] args) {
        try {
            object result;
            if(args.Length==1 && args[0]=="state") result=Monitor.State();
            else if(args.Length==3 && args[0]=="capture") result=Capture(Bind(int.Parse(args[1])),int.Parse(args[2]));
            else if(args.Length==2 && args[0]=="ping") result=Ping(Bind(int.Parse(args[1])));
            else if(args.Length==2 && args[0]=="fixture") result=SelfTest(int.Parse(args[1]));
            else throw new InvalidOperationException("unsupported-probe");
            Console.WriteLine(Json.Serialize(result));
            return 0;
        } catch(Exception e) {
            Console.WriteLine(Json.Serialize(new {error=e is InvalidOperationException?e.Message:e.GetType().Name,
                code=e.HResult.ToString("x8")}));
            return 1;
        }
    }
}
}
