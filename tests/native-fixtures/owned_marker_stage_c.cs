// HELD Stage C fixed marker role executable source; NOT FOR EXECUTION.
// Compile only with signed fixed System/WinForms/Drawing references and
// the exact FixedOwnedTargetA and FixedOwnedDecoyB source after review.
// Two literal roles, same fixed executable. No generic external target,
// window enumeration, capture, cursor, key, foreground or input adapter.
using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Win32.SafeHandles;

namespace Manus.OwnedMarkerDiagnostic
{
    internal static class FixedMarkerStageC
    {
        private const string ImageName = "owned-marker-stage-c.exe";
        private const string ArgA = "--owned-marker-a";
        private const string ArgB = "--owned-marker-b-decoy";
        private const uint Commit = 0x3143534d;
        private const int CommandBytes = 128, ReceiptBytes = 192;
        private const int RoleDeadlineMs = 45000, JoinMs = 2000;
        private const int BrokenPipe = 109;
        private static readonly IntPtr Pmv2 = new IntPtr(-4);
        private static readonly byte[] CommandMagic = Encoding.ASCII.GetBytes("MNSC1CMD");
        private static readonly byte[] ReceiptMagic = Encoding.ASCII.GetBytes("MNSC1MKR");

        [StructLayout(LayoutKind.Sequential)]
        private struct Ft { internal uint Low, High; }
        [StructLayout(LayoutKind.Sequential)]
        private struct Rc { internal int L,T,R,B; }
        private sealed class OriginalSelf
        {
            internal readonly uint Pid, Tid;
            internal readonly ulong Birth;
            internal OriginalSelf(uint pid,uint tid,ulong birth) { Pid=pid;Tid=tid;Birth=birth; }
        }
        private static class N
        {
            [DllImport("kernel32.dll",SetLastError=true)] internal static extern IntPtr GetStdHandle(int index);
            [DllImport("kernel32.dll",SetLastError=true)] internal static extern uint GetFileType(SafeFileHandle h);
            [DllImport("kernel32.dll",SetLastError=true)] internal static extern bool ReadFile(SafeFileHandle h,[Out] byte[] b,uint n,out uint read,IntPtr ov);
            [DllImport("kernel32.dll",SetLastError=true)] internal static extern bool WriteFile(SafeFileHandle h,[In] byte[] b,uint n,out uint written,IntPtr ov);
            [DllImport("kernel32.dll")] internal static extern IntPtr GetCurrentProcess();
            [DllImport("kernel32.dll")] internal static extern uint GetCurrentProcessId();
            [DllImport("kernel32.dll")] internal static extern uint GetCurrentThreadId();
            [DllImport("kernel32.dll",SetLastError=true)] internal static extern bool GetProcessTimes(IntPtr p,out Ft c,out Ft e,out Ft k,out Ft u);
            [DllImport("kernel32.dll",EntryPoint="GetModuleFileNameW",ExactSpelling=true,CharSet=CharSet.Unicode,SetLastError=true)]
            internal static extern uint GetModuleFileName(IntPtr h,StringBuilder b,uint n);
            [DllImport("kernel32.dll",SetLastError=true)] internal static extern bool ProcessIdToSessionId(uint pid,out uint session);
            [DllImport("user32.dll",SetLastError=true)] internal static extern bool SetProcessDpiAwarenessContext(IntPtr context);
            [DllImport("user32.dll")] internal static extern IntPtr GetThreadDpiAwarenessContext();
            [DllImport("user32.dll")] internal static extern IntPtr GetDpiAwarenessContextForProcess(IntPtr ownProcess);
            [DllImport("user32.dll")] internal static extern IntPtr GetWindowDpiAwarenessContext(IntPtr own);
            [DllImport("user32.dll")] internal static extern bool AreDpiAwarenessContextsEqual(IntPtr a,IntPtr b);
            [DllImport("user32.dll",SetLastError=true)] internal static extern uint GetWindowThreadProcessId(IntPtr own,out uint pid);
            [DllImport("user32.dll",SetLastError=true)] internal static extern bool GetWindowRect(IntPtr own,out Rc r);
            [DllImport("user32.dll",SetLastError=true)] internal static extern bool GetClientRect(IntPtr own,out Rc r);
            [DllImport("user32.dll")] internal static extern uint GetDpiForWindow(IntPtr own);
            [DllImport("user32.dll")] internal static extern bool IsWindowVisible(IntPtr own);
            [DllImport("user32.dll")] internal static extern bool IsWindowEnabled(IntPtr own);
            [DllImport("user32.dll")] internal static extern IntPtr GetAncestor(IntPtr own,uint flags);
        }
        private static void Need(bool ok) { if (!ok) throw new InvalidOperationException("fixed-marker-refused"); }
        private static bool Valid(IntPtr h) { return h.ToInt64()>0; }
        private static bool Valid(SafeFileHandle h) { return h!=null && !h.IsInvalid && !h.IsClosed && N.GetFileType(h)==3; }
        private static bool Equal(byte[] b,int at,byte[] expected)
        {
            int diff=0;for (int i=0;i<expected.Length;++i) diff|=b[at+i]^expected[i];return diff==0;
        }
        private static bool Zeros(byte[] b,int at,int count)
        {
            int bits=0;for (int i=0;i<count;++i)bits|=b[at+i];return bits==0;
        }
        private static byte[] Slice(byte[] b,int at,int count)
        {
            byte[] x=new byte[count];Buffer.BlockCopy(b,at,x,0,count);return x;
        }
        private static uint U32(byte[] b,int at)
        {
            uint v=0;for(int i=0;i<4;++i)v|=(uint)b[at+i]<<(8*i);return v;
        }
        private static ulong U64(byte[] b,int at)
        {
            ulong v=0;for(int i=0;i<8;++i)v|=(ulong)b[at+i]<<(8*i);return v;
        }
        private static void Put32(byte[] b,int at,uint v) { for(int i=0;i<4;++i)b[at+i]=(byte)(v>>(8*i)); }
        private static void Put64(byte[] b,int at,ulong v) { for(int i=0;i<8;++i)b[at+i]=(byte)(v>>(8*i)); }
        private static void RectBytes(byte[] b,int at,Rc r)
        {
            Put32(b,at,unchecked((uint)r.L));Put32(b,at+4,unchecked((uint)r.T));
            Put32(b,at+8,unchecked((uint)r.R));Put32(b,at+12,unchecked((uint)r.B));
        }
        private static bool SameRect(Rc r,Rectangle b)
        {
            return r.L==b.Left&&r.T==b.Top&&r.R==b.Right&&r.B==b.Bottom;
        }
        private static OriginalSelf Identity()
        {
            Ft c,e,k,u;Need(N.GetProcessTimes(N.GetCurrentProcess(),out c,out e,out k,out u));
            uint pid=N.GetCurrentProcessId(),tid=N.GetCurrentThreadId();ulong birth=((ulong)c.High<<32)|c.Low;
            Need(pid!=0&&tid!=0&&birth!=0);return new OriginalSelf(pid,tid,birth);
        }
        private static FileStream HoldOwnImage()
        {
            var sb=new StringBuilder(32768);uint n=N.GetModuleFileName(IntPtr.Zero,sb,(uint)sb.Capacity);
            Need(n>0&&n<sb.Capacity&&n==sb.Length);
            string p=sb.ToString();
            Need(Path.IsPathRooted(p)&&String.Equals(Path.GetFullPath(p),p,StringComparison.OrdinalIgnoreCase)
                &&String.Equals(Path.GetFileName(p),ImageName,StringComparison.Ordinal)&&!p.Contains("\0")&&!p.Contains("\""));
            for(string at=p;at!=null;at=Path.GetDirectoryName(at))Need((File.GetAttributes(at)&FileAttributes.ReparsePoint)==0);
            var f=new FileStream(p,FileMode.Open,FileAccess.Read,FileShare.Read);
            try{Need(f.Length>0&&f.Length<=16*1024*1024);return f;}catch{f.Dispose();throw;}
        }
        private static byte[] Stamp(FileStream file)
        {
            file.Position=0;using(var h=SHA256.Create()){byte[] s=h.ComputeHash(file);Need(!Zeros(s,0,32));return s;}
        }
        private static byte[] ReadCommand(SafeFileHandle input)
        {
            byte[] result=new byte[CommandBytes],tmp=new byte[CommandBytes];int used=0;bool complete=false;
            try
            {
                while(used<result.Length)
                {
                    uint n,maximum=(uint)(result.Length-used);
                    Need(N.ReadFile(input,tmp,maximum,out n,IntPtr.Zero)&&n>0&&n<=maximum&&used+n<=result.Length);
                    Buffer.BlockCopy(tmp,0,result,used,(int)n);used+=(int)n;
                }
                complete=true;return result;
            }
            finally{Array.Clear(tmp,0,tmp.Length);if(!complete)Array.Clear(result,0,result.Length);}
        }
        private static void RequireTerminalEof(SafeFileHandle input)
        {
            byte[] extra=new byte[1];
            try{uint n;bool ok=N.ReadFile(input,extra,1,out n,IntPtr.Zero);Need(!ok&&Marshal.GetLastWin32Error()==BrokenPipe&&n==0);}
            finally{Array.Clear(extra,0,extra.Length);}
        }
        private static void WriteReceipt(SafeFileHandle output,byte[] b)
        {
            uint n;Need(b!=null&&b.Length==ReceiptBytes&&N.WriteFile(output,b,(uint)b.Length,out n,IntPtr.Zero)&&n==b.Length);
        }
        private static void CheckCommand(byte[] b,byte role,byte phase,OriginalSelf who,byte[] image,byte[] run,ulong hwnd)
        {
            Need(b.Length==CommandBytes&&Equal(b,0,CommandMagic)&&b[8]==1&&b[9]==0&&b[10]==role&&b[11]==phase
                &&Zeros(b,12,4)&&!Zeros(b,16,16)&&!Zeros(b,32,32)&&Equal(b,64,image)
                &&U32(b,96)==who.Pid&&U32(b,100)==who.Tid&&U64(b,104)==who.Birth
                &&U64(b,112)==hwnd&&U32(b,120)==Commit&&Zeros(b,124,4));
            if(run!=null)Need(Equal(b,16,run));else Need(phase==1&&hwnd==0);
        }
        private static void EstablishOwnPmv2()
        {
            if(!N.AreDpiAwarenessContextsEqual(N.GetThreadDpiAwarenessContext(),Pmv2))
                Need(N.SetProcessDpiAwarenessContext(Pmv2));
            Need(N.AreDpiAwarenessContextsEqual(N.GetThreadDpiAwarenessContext(),Pmv2)
                &&N.AreDpiAwarenessContextsEqual(N.GetDpiAwarenessContextForProcess(N.GetCurrentProcess()),Pmv2));
        }
        // Only one of these two fixed private forms can be made. Role cannot
        // change and no outside Form/HWND/title/placement/callback is accepted.
        private sealed class MarkerInstance
        {
            private readonly FixedOwnedTargetA a;
            private readonly FixedOwnedDecoyB b;
            internal MarkerInstance(byte role)
            {
                if(role==1)a=new FixedOwnedTargetA();else if(role==2)b=new FixedOwnedDecoyB();else Need(false);
            }
            internal Form Form { get { return a!=null?(Form)a:b; } }
            internal bool Take(out OwnPaintReceipt p){return a!=null?a.TryTakeOwnPaint(out p):b.TryTakeOwnPaint(out p);}
            internal bool Still(OwnPaintReceipt p){return a!=null?a.StillMatchesOwnPaint(p):b.StillMatchesOwnPaint(p);}
        }
        private sealed class Session
        {
            private readonly byte role;
            private readonly OriginalSelf original;
            private readonly byte[] image, run;
            private readonly byte[][] slots=new byte[5][];
            private readonly SafeFileHandle input,output;
            private readonly MarkerInstance marker;
            private readonly Stopwatch clock=Stopwatch.StartNew();
            private readonly ManualResetEvent response=new ManualResetEvent(false);
            private readonly Thread owner=Thread.CurrentThread;
            private System.Windows.Forms.Timer timer;
            private Thread reader;
            private OwnPaintReceipt paint;
            private byte[] initial;
            private ulong hwnd;
            private byte uiPhase;
            private int refused,readerFinished;

            internal Session(byte r,OriginalSelf who,byte[] build,byte[] first,SafeFileHandle i,SafeFileHandle o)
            {
                role=r;original=who;image=build;initial=first;run=Slice(first,16,16);
                input=i;output=o;marker=new MarkerInstance(role);slots[0]=Slice(first,32,32);
            }
            private bool Live()
            {
                return Volatile.Read(ref refused)==0&&clock.ElapsedMilliseconds<RoleDeadlineMs;
            }
            private void Refuse()
            {
                Interlocked.Exchange(ref refused,1);
                // Only close our own made Form. No global target or message.
                if(Object.ReferenceEquals(owner,Thread.CurrentThread))
                {
                    try{marker.Form.Close();}catch(Exception){}
                }
                else
                {
                    try{marker.Form.BeginInvoke(new MethodInvoker(delegate{Refuse();}));}catch(Exception){}
                }
            }
            private void RememberSlot(byte[] command,byte phase)
            {
                byte[] slot=Slice(command,32,32);
                for(int j=0;j<phase-1;++j)Need(slots[j]!=null&&!Equal(slot,0,slots[j]));
                slots[phase-1]=slot;
            }
            // Exact own actual window and same own in-process paint object.
            // Host separately proves its retained OS process/thread handles,
            // exact window identity, same input desktop and actual picker.
            private byte[] OwnReply(byte[] cmd,byte phase)
            {
                Need(Live()&&Object.ReferenceEquals(owner,Thread.CurrentThread)&&paint!=null
                    &&paint.ManagedUiThread==Thread.CurrentThread.ManagedThreadId&&marker.Still(paint));
                OriginalSelf actual=Identity();
                Need(actual.Pid==original.Pid&&actual.Tid==original.Tid&&actual.Birth==original.Birth);
                IntPtr own=paint.OwnWindow;uint pid=0,session=0;Rc outer=default(Rc),client=default(Rc);
                Need(Valid(own)&&marker.Form.IsHandleCreated&&marker.Form.Handle==own
                    &&N.GetWindowThreadProcessId(own,out pid)==original.Tid&&pid==original.Pid
                    &&N.GetAncestor(own,2)==own&&N.IsWindowVisible(own)&&N.IsWindowEnabled(own)
                    &&N.AreDpiAwarenessContextsEqual(N.GetThreadDpiAwarenessContext(),Pmv2)
                    &&N.AreDpiAwarenessContextsEqual(N.GetDpiAwarenessContextForProcess(N.GetCurrentProcess()),Pmv2)
                    &&N.AreDpiAwarenessContextsEqual(N.GetWindowDpiAwarenessContext(own),Pmv2)
                    &&N.GetWindowRect(own,out outer)&&N.GetClientRect(own,out client)
                    &&SameRect(outer,paint.OwnOuterBounds)&&SameRect(client,paint.OwnClientBounds)
                    &&client.L==0&&client.T==0&&client.R==640&&client.B==360
                    &&N.ProcessIdToSessionId(original.Pid,out session));
                uint dpi=N.GetDpiForWindow(own);Need(dpi>0&&session!=0);
                ulong current=(ulong)own.ToInt64();
                Need((phase==1&&hwnd==0)||(phase!=1&&hwnd==current));
                hwnd=current;
                Need(marker.Still(paint)&&Live());
                var b=new byte[ReceiptBytes];
                Buffer.BlockCopy(ReceiptMagic,0,b,0,8);b[8]=1;b[10]=role;b[11]=phase;b[12]=1;
                Buffer.BlockCopy(run,0,b,16,16);Buffer.BlockCopy(cmd,32,b,32,32);Buffer.BlockCopy(image,0,b,64,32);
                Put32(b,96,original.Pid);Put32(b,100,original.Tid);Put64(b,104,original.Birth);Put64(b,112,hwnd);
                RectBytes(b,120,outer);RectBytes(b,136,client);Put32(b,152,dpi);Put32(b,156,session);Put32(b,188,Commit);
                return b;
            }
            private void OwnerReply(byte[] cmd,byte phase)
            {
                try
                {
                    Need(Live()&&Object.ReferenceEquals(owner,Thread.CurrentThread)&&uiPhase+1==phase);
                    byte[] reply=OwnReply(cmd,phase);
                    try{WriteReceipt(output,reply);}finally{Array.Clear(reply,0,reply.Length);}
                    Need(Live());uiPhase=phase;
                    if(phase==5)marker.Form.Close();
                }
                catch(Exception){Refuse();}
                finally{Array.Clear(cmd,0,cmd.Length);response.Set();}
            }
            private void ReaderLoop()
            {
                try
                {
                    for(byte phase=2;phase<=5;++phase)
                    {
                        Need(Live());byte[] command=ReadCommand(input);bool transferred=false;
                        try
                        {
                            CheckCommand(command,role,phase,original,image,run,hwnd);
                            RememberSlot(command,phase);
                            Need(Live());response.Reset();
                            byte capturedPhase=phase;byte[] exact=command;
                            // Transfer this exact buffer once to the fixed own
                            // STA callback. On uncertain scheduling or timeout,
                            // never clear/mutate it concurrently with that callback.
                            transferred=true;
                            marker.Form.BeginInvoke(new MethodInvoker(delegate{OwnerReply(exact,capturedPhase);}));
                            int remaining=(int)Math.Max(0,RoleDeadlineMs-clock.ElapsedMilliseconds);
                            Need(remaining>0&&response.WaitOne(remaining)&&Live());
                        }
                        finally{if(!transferred)Array.Clear(command,0,command.Length);}
                    }
                    RequireTerminalEof(input);Need(Live());
                    Interlocked.Exchange(ref readerFinished,1);
                }
                catch(Exception){Refuse();}
            }
            private void FirstPaint(object sender,EventArgs e)
            {
                try
                {
                    Need(Live()&&Object.ReferenceEquals(owner,Thread.CurrentThread)&&uiPhase==0);
                    OwnPaintReceipt observed;
                    if(!marker.Take(out observed))return;
                    Need(observed!=null&&marker.Still(observed));paint=observed;
                    timer.Stop();
                    byte[] reply=OwnReply(initial,1);
                    try{WriteReceipt(output,reply);}finally{Array.Clear(reply,0,reply.Length);}
                    Array.Clear(initial,0,initial.Length);initial=null;Need(Live());uiPhase=1;
                    reader=new Thread(ReaderLoop){IsBackground=true};reader.Start();
                }
                catch(Exception){Refuse();}
            }
            internal bool Run()
            {
                Need(Object.ReferenceEquals(owner,Thread.CurrentThread)&&Live());
                timer=new System.Windows.Forms.Timer(){Interval=25};
                timer.Tick+=FirstPaint;timer.Start();
                try{Application.Run(marker.Form);}
                finally{timer.Stop();timer.Dispose();}
                bool joined=reader!=null&&reader.Join(JoinMs);
                // Do not dispose an event or read pipe under an outstanding
                // synchronous reader. Failure is nonzero; external original
                // job owns final cleanup if this process cannot terminate.
                if(joined){response.Dispose();marker.Form.Dispose();}
                return joined&&Volatile.Read(ref refused)==0&&Volatile.Read(ref readerFinished)==1&&uiPhase==5&&Live();
            }
        }
        [STAThread]
        private static int Main(string[] args)
        {
            // No exception text, input echo, stdout labels, raw IDs or path.
            // Separate private pipe receipts only; genuine exit checked by host.
            SafeFileHandle input=null,output=null;bool clean=false;
            try
            {
                Need(args!=null&&args.Length==1&&IntPtr.Size==8
                    &&Marshal.SizeOf(typeof(Ft))==8&&Marshal.SizeOf(typeof(Rc))==16
                    &&Marshal.OffsetOf(typeof(Ft),"Low").ToInt32()==0&&Marshal.OffsetOf(typeof(Ft),"High").ToInt32()==4
                    &&Marshal.OffsetOf(typeof(Rc),"L").ToInt32()==0&&Marshal.OffsetOf(typeof(Rc),"T").ToInt32()==4
                    &&Marshal.OffsetOf(typeof(Rc),"R").ToInt32()==8&&Marshal.OffsetOf(typeof(Rc),"B").ToInt32()==12);
                byte role=String.Equals(args[0],ArgA,StringComparison.Ordinal)?(byte)1:
                    String.Equals(args[0],ArgB,StringComparison.Ordinal)?(byte)2:(byte)0;
                Need(role==1||role==2);
                IntPtr si=N.GetStdHandle(-10),so=N.GetStdHandle(-11),se=N.GetStdHandle(-12);
                Need(Valid(si)&&Valid(so)&&Valid(se)&&si!=so&&si!=se&&so!=se);
                input=new SafeFileHandle(si,true);output=new SafeFileHandle(so,true);
                Need(Valid(input)&&Valid(output));
                using(var f=HoldOwnImage())
                {
                    byte[] build=Stamp(f);OriginalSelf original=Identity();
                    byte[] first=ReadCommand(input);CheckCommand(first,role,1,original,build,null,0);
                    EstablishOwnPmv2();
                    var session=new Session(role,original,build,first,input,output);
                    clean=session.Run()&&Equal(Stamp(f),0,build);
                }
                if(clean){input.Dispose();output.Dispose();}
                return clean?0:7;
            }
            catch(Exception){return 7;}
            // No release under a possible still-blocked owned reader on
            // refusal: exiting process and independent job own teardown.
        }
    }
}
