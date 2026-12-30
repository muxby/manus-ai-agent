// HELD source-only fixed marker gate partial. No Rust resume, picker, capture or input.
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
namespace Manus.OwnedMarkerDiagnostic
{
    internal static partial class FixedNativeStartupChecker
    {
        [StructLayout(LayoutKind.Sequential)]
        private struct NativeRect
        {
            internal int L,T,R,B;
            internal bool Same(NativeRect x){return L==x.L&&T==x.T&&R==x.R&&B==x.B;}
        }
        [StructLayout(LayoutKind.Sequential)]
        private struct NativeMonitor
        {
            internal uint Size;
            internal NativeRect Monitor,Work;
            internal uint Flags;
        }
        private static partial class Native
        {
            [DllImport("kernel32.dll",EntryPoint="ResumeThread",SetLastError=true)]
            internal static extern uint ResumeMarkerPrimary(IntPtr thread);
            [DllImport("kernel32.dll",EntryPoint="ReadFile",SetLastError=true)]
            internal static extern bool ReadRolePipe(IntPtr handle,[Out] byte[] buffer,uint bytes,out uint read,IntPtr ov);
            [DllImport("kernel32.dll",EntryPoint="WriteFile",SetLastError=true)]
            internal static extern bool WriteRolePipe(IntPtr handle,[In] byte[] buffer,uint bytes,out uint written,IntPtr ov);
            [DllImport("kernel32.dll",EntryPoint="PeekNamedPipe",SetLastError=true)]
            internal static extern bool PeekRolePipe(IntPtr handle,IntPtr buffer,uint bytes,IntPtr read,out uint available,IntPtr left);
            [DllImport("user32.dll",SetLastError=true)]
            internal static extern uint GetWindowThreadProcessId(IntPtr window,out uint pid);
            [DllImport("user32.dll")]
            internal static extern IntPtr GetAncestor(IntPtr window,uint flags);
            [DllImport("user32.dll")]
            internal static extern IntPtr GetWindow(IntPtr window,uint command);
            [DllImport("user32.dll")]
            internal static extern bool IsWindowVisible(IntPtr window);
            [DllImport("user32.dll")]
            internal static extern bool IsWindowEnabled(IntPtr window);
            [DllImport("user32.dll")]
            internal static extern bool IsIconic(IntPtr window);
            [DllImport("user32.dll")]
            internal static extern IntPtr GetWindowDpiAwarenessContext(IntPtr window);
            [DllImport("user32.dll")]
            internal static extern uint GetDpiForWindow(IntPtr window);
            [DllImport("user32.dll",EntryPoint="GetWindowTextW",CharSet=CharSet.Unicode,ExactSpelling=true,SetLastError=true)]
            internal static extern int GetWindowText(IntPtr window,StringBuilder text,int capacity);
            [DllImport("user32.dll",EntryPoint="GetClassNameW",CharSet=CharSet.Unicode,ExactSpelling=true,SetLastError=true)]
            internal static extern int GetClassName(IntPtr window,StringBuilder text,int capacity);
            [DllImport("user32.dll",SetLastError=true)]
            internal static extern bool GetWindowRect(IntPtr window,out NativeRect bounds);
            [DllImport("user32.dll",SetLastError=true)]
            internal static extern bool GetClientRect(IntPtr window,out NativeRect bounds);
            [DllImport("user32.dll")]
            internal static extern IntPtr MonitorFromWindow(IntPtr window,uint flags);
            [DllImport("user32.dll",EntryPoint="GetMonitorInfoW",ExactSpelling=true,SetLastError=true)]
            internal static extern bool GetMonitorInfo(IntPtr monitor,ref NativeMonitor value);
            [DefaultDllImportSearchPaths(DllImportSearchPath.System32)]
            [DllImport("dwmapi.dll",EntryPoint="DwmGetWindowAttribute",ExactSpelling=true)]
            internal static extern int DwmGetWindowAttribute(IntPtr window,uint attribute,out uint value,uint bytes);
        }
        private static void ValidateMarkerLayouts()
        {
            Layout(typeof(NativeRect),16,new string[]{"L","T","R","B"},new int[]{0,4,8,12});
            Layout(typeof(NativeMonitor),40,new string[]{"Size","Monitor","Work","Flags"},new int[]{0,4,20,36});
        }
        private static bool ValidRect(NativeRect x)
        {
            long w=(long)x.R-x.L,h=(long)x.B-x.T;
            return w>0&&w<=8192&&h>0&&h<=8192;
        }
        private static bool Contains(NativeRect a,NativeRect b)
        {
            return ValidRect(a)&&ValidRect(b)&&a.L<=b.L&&a.T<=b.T&&b.R<=a.R&&b.B<=a.B;
        }
        private static bool Disjoint(NativeRect a,NativeRect b)
        {
            return ValidRect(a)&&ValidRect(b)&&(a.R<=b.L||b.R<=a.L||a.B<=b.T||b.B<=a.T);
        }
        private static NativeRect RectAt(byte[] b,int at)
        {
            return new NativeRect{L=BitConverter.ToInt32(b,at),T=BitConverter.ToInt32(b,at+4),
                R=BitConverter.ToInt32(b,at+8),B=BitConverter.ToInt32(b,at+12)};
        }
        private static bool ZeroRange(byte[] b,int start,int count)
        {
            int v=0;for(int i=0;i<count;i++)v|=b[start+i];return v==0;
        }
        private static byte[] Hash32(byte[] raw)
        {
            using(var h=SHA256.Create()){Need(h!=null);byte[] d=h.ComputeHash(raw);Need(Seal(d,32));return d;}
        }
        private static byte[] MarkerSlot(byte[] run,byte[] nonce,byte role)
        {
            Need(Seal(run,16)&&Seal(nonce,32)&&(role==1||role==2));
            byte[] domain=Encoding.ASCII.GetBytes("MNSC9-MARKER-SLOT\0");
            byte[] raw=new byte[domain.Length+49];
            Buffer.BlockCopy(domain,0,raw,0,domain.Length);
            Buffer.BlockCopy(run,0,raw,domain.Length,16);
            Buffer.BlockCopy(nonce,0,raw,domain.Length+16,32);
            raw[raw.Length-1]=role;
            try{return Hash32(raw);}finally{Array.Clear(raw,0,raw.Length);}
        }
        private static byte[] MarkerCommand(byte role,byte[] run,byte[] slot,byte[] image,Own original)
        {
            Need((role==1||role==2)&&Seal(run,16)&&Seal(slot,32)&&Seal(image,32)&&original.Valid);
            byte[] b=new byte[128];
            Buffer.BlockCopy(Encoding.ASCII.GetBytes("MNSC1CMD"),0,b,0,8);
            Put16(b,8,1);b[10]=role;b[11]=1;
            Buffer.BlockCopy(run,0,b,16,16);Buffer.BlockCopy(slot,0,b,32,32);Buffer.BlockCopy(image,0,b,64,32);
            Put32(b,96,original.Pid);Put32(b,100,original.Tid);Put64(b,104,original.Created);
            Put32(b,120,0x3143534D);return b;
        }
        private sealed class PaintWitness
        {
            internal readonly byte Role;
            internal readonly IntPtr Window;
            internal readonly NativeRect Outer,Client;
            internal readonly uint Dpi;
            internal readonly byte[] Hash;
            internal IntPtr Monitor;
            internal NativeRect MonitorRect;
            internal string ClassName;
            internal PaintWitness(byte role,IntPtr window,NativeRect outer,NativeRect client,uint dpi,byte[] hash)
            { Role=role;Window=window;Outer=outer;Client=client;Dpi=dpi;Hash=hash; }
        }
        private static PaintWitness ParsePaint(byte role,byte[] raw,byte[] run,byte[] slot,byte[] image,
            Own original,uint session)
        {
            Need(raw!=null&&raw.Length==192&&(role==1||role==2)&&original.Valid&&session!=0
                &&Equal(Slice(raw,0,8),Encoding.ASCII.GetBytes("MNSC1MKR"))
                &&raw[8]==1&&raw[9]==0&&raw[10]==role&&raw[11]==1&&raw[12]==1&&ZeroRange(raw,13,3)
                &&Seal(run,16)&&Equal(Slice(raw,16,16),run)&&Seal(slot,32)&&Equal(Slice(raw,32,32),slot)
                &&Seal(image,32)&&Equal(Slice(raw,64,32),image)
                &&BitConverter.ToUInt32(raw,96)==original.Pid&&BitConverter.ToUInt32(raw,100)==original.Tid
                &&Read64(raw,104)==original.Created&&BitConverter.ToUInt32(raw,156)==session
                &&ZeroRange(raw,160,28)&&BitConverter.ToUInt32(raw,188)==0x3143534D);
            ulong hwnd=Read64(raw,112);Need(hwnd>0&&hwnd<=(ulong)Int64.MaxValue);
            NativeRect outer=RectAt(raw,120),client=RectAt(raw,136);uint dpi=BitConverter.ToUInt32(raw,152);
            long width=(long)outer.R-outer.L,height=(long)outer.B-outer.T;
            Need(ValidRect(outer)&&width>=640&&width<=960&&height>=360&&height<=640
                &&outer.L==24&&outer.T==(role==1?24:560)
                &&client.L==0&&client.T==0&&client.R==640&&client.B==360&&dpi>=48&&dpi<=768);
            return new PaintWitness(role,new IntPtr((long)hwnd),outer,client,dpi,Hash32(raw));
        }
        private static void MatchKnownDesktop(Own role,uint session,Action live)
        {
            live();Own own=OwnIdentity();uint peer;
            Need(OwnSession(own)==session&&Native.ProcessIdToSessionId(role.Pid,out peer)&&peer==session);
            IntPtr station=Native.GetProcessWindowStation();
            Need(NativeHandle(station)&&ObjectName(station)=="WinSta0");
            UserObjectFlags flags;uint n;
            Need(Native.GetUserObjectFlags(station,1,out flags,12,out n)&&n==12&&(flags.Flags&1)!=0);
            live();IntPtr input=Native.OpenInputDesktop(0,false,1);Need(NativeHandle(input));
            try
            {
                Need(ObjectName(input)=="Default"&&ObjectName(Native.GetThreadDesktop(role.Tid))=="Default"
                    &&ObjectName(Native.GetThreadDesktop(own.Tid))=="Default"
                    &&own.Same(OwnIdentity())&&OwnSession(own)==session
                    &&Native.GetProcessWindowStation()==station);live();
            }
            finally{Need(Native.CloseDesktop(input));}
            live();
        }
        private sealed class FixedRole
        {
            internal readonly string Image,Arguments;
            internal IntPtr Process,Thread,InputHost,OutputHost,ErrorHost;
            internal Own Stamp;
            internal bool Attempted,MarkerResumeAttempted,Painted;
            internal FixedRole(string image,string arguments)
            { Image=image;Arguments=arguments; }
        }
        private sealed class SuspendedRoles
        {
            private readonly FixedPaths paths;
            private readonly IntPtr job;
            private readonly uint session;
            private readonly Own checker;
            private readonly FixedRole[] roles;
            private readonly List<IntPtr> book=new List<IntPtr>();
            private readonly byte[] environment;
            internal SuspendedRoles(FixedPaths fixedPaths,IntPtr fixedJob,uint sameSession,Own own)
            {
                Need(NativeHandle(fixedJob) && own.Valid && sameSession!=0);
                paths=fixedPaths;job=fixedJob;session=sameSession;checker=own;
                roles=new FixedRole[]{
                    new FixedRole(paths.MarkerImage,"--owned-marker-a"),
                    new FixedRole(paths.MarkerImage,"--owned-marker-b-decoy"),
                    new FixedRole(paths.RustImage,"--ignored --exact owned_gui_caller::fixed_host_owned_window_capture --test-threads=1")};
                var windows=new StringBuilder(32768);
                uint n=Native.GetWindowsDirectory(windows,(uint)windows.Capacity);
                Need(n>0 && n<(uint)windows.Capacity && n==(uint)windows.Length);
                string root=Physical(windows.ToString(),false);
                // Exact prior four env values, case-insensitively sorted.
                environment=Encoding.Unicode.GetBytes("SystemRoot="+root+"\0TEMP="+paths.OwnedRoot
                    +"\0TMP="+paths.OwnedRoot+"\0WINDIR="+root+"\0\0");
                Need(environment.Length>0 && environment.Length<=65536);
            }
            private IntPtr Adopt(IntPtr handle)
            {
                Need(NativeHandle(handle) && handle!=job && !book.Contains(handle)
                    && handle!=Native.GetStdHandle(-10) && handle!=Native.GetStdHandle(-11)
                    && handle!=Native.GetStdHandle(-12));
                book.Add(handle);return handle;
            }
            private void Release(IntPtr handle)
            {
                Need(book.Remove(handle));Need(Native.CloseHandle(handle));
            }
            private IntPtr Pipe(bool childReads,out IntPtr host,Action live)
            {
                var sec=new Security{Length=24,Inherit=1};
                IntPtr rd,wr;
                live();
                bool ok=Native.CreatePipe(out rd,out wr,ref sec,4096);
                if(ok)
                {
                    if(NativeHandle(rd))Adopt(rd);
                    if(NativeHandle(wr) && wr!=rd)Adopt(wr);
                }
                Need(ok && NativeHandle(rd) && NativeHandle(wr) && rd!=wr);
                IntPtr child=childReads?rd:wr;host=childReads?wr:rd;
                uint a,b;
                live();Need(Native.SetRawHandleInformation(host,1,0)
                    && Native.GetRawHandleInformation(host,out a) && (a&1)==0
                    && Native.GetRawHandleInformation(child,out b) && (b&1)==1
                    && Native.GetRawFileType(host)==FileTypePipe && Native.GetRawFileType(child)==FileTypePipe);
                live();return child;
            }
            private Own RoleIdentity(FixedRole role)
            {
                IntPtr p=role.Process,t=role.Thread;
                Need(NativeHandle(p) && NativeHandle(t) && p!=t && book.Contains(p) && book.Contains(t));
                uint pid=Native.GetProcessId(p),tid=Native.GetThreadId(t),sid,pf,tf;
                FileTime born,exited,kernel,user;bool member;
                Need(pid!=0 && tid!=0 && Native.GetProcessIdOfThread(t)==pid);
                Need(Native.GetProcessTimes(p,out born,out exited,out kernel,out user));
                Need(Native.ProcessIdToSessionId(pid,out sid) && sid==session
                    && Native.GetRawHandleInformation(p,out pf) && (pf&1)==0
                    && Native.GetRawHandleInformation(t,out tf) && (tf&1)==0
                    && Native.IsProcessInJob(p,job,out member) && member
                    && Native.WaitForSingleObject(p,0)==WaitTimeout && Native.WaitForSingleObject(t,0)==WaitTimeout);
                var result=new Own(pid,tid,Birth(born));Need(result.Valid);
                var path=new StringBuilder(32768);uint n=(uint)path.Capacity;
                Need(Native.QueryFullProcessImageName(p,0,path,ref n) && n>0 && n<(uint)path.Capacity
                    && n==(uint)path.Length && EqualPath(path.ToString(),role.Image));
                Need(Native.WaitForSingleObject(p,0)==WaitTimeout && Native.WaitForSingleObject(t,0)==WaitTimeout);
                return result;
            }
            private void LiveRole(FixedRole role,Action live)
            {
                live();Need(role.Attempted && role.Stamp.Valid && role.Stamp.Same(RoleIdentity(role)));live();
            }
            internal void Launch(int index,HeldFile image,Action live)
            {
                Need(index>=0 && index<3);
                for(int i=0;i<3;i++)Need(roles[i].Attempted==(i<index));
                FixedRole role=roles[index];
                live();image.VerifyPath(role.Image);live();
                IntPtr[] ends=new IntPtr[]{Pipe(true,out role.InputHost,live),Pipe(false,out role.OutputHost,live),
                    Pipe(false,out role.ErrorHost,live)};
                Need(ends[0]!=ends[1] && ends[0]!=ends[2] && ends[1]!=ends[2]);
                UIntPtr size=UIntPtr.Zero;
                live();
                Need(!Native.InitializeProcThreadAttributeList(IntPtr.Zero,2,0,ref size)
                    && Marshal.GetLastWin32Error()==122 && size.ToUInt64()>0 && size.ToUInt64()<=65536);
                int capacity=(int)size.ToUInt64();
                IntPtr attributes=IntPtr.Zero,jobs=IntPtr.Zero,handles=IntPtr.Zero;
                GCHandle env=default(GCHandle);bool initialized=false;
                try
                {
                    attributes=Marshal.AllocHGlobal(capacity);
                    Need(NativeHandle(attributes) && attributes.ToInt64()%8==0);
                    Marshal.Copy(new byte[capacity],0,attributes,capacity);
                    live();Need(Native.InitializeProcThreadAttributeList(attributes,2,0,ref size));initialized=true;
                    Need(size.ToUInt64()>0 && size.ToUInt64()<=(ulong)capacity);
                    jobs=Marshal.AllocHGlobal(8);handles=Marshal.AllocHGlobal(24);
                    Need(NativeHandle(jobs) && NativeHandle(handles) && jobs.ToInt64()%8==0 && handles.ToInt64()%8==0);
                    Marshal.WriteIntPtr(jobs,job);
                    for(int i=0;i<3;i++)Marshal.WriteIntPtr(handles,i*8,ends[i]);
                    live();
                    Need(Native.UpdateProcThreadAttribute(attributes,0,new UIntPtr(0x0002000Du),jobs,
                        new UIntPtr(8u),IntPtr.Zero,IntPtr.Zero)
                        && Native.UpdateProcThreadAttribute(attributes,0,new UIntPtr(0x00020002u),handles,
                        new UIntPtr(24u),IntPtr.Zero,IntPtr.Zero));
                    var startup=new StartupEx();
                    startup.Info.Size=112;startup.Info.Flags=0x100;
                    startup.Info.Stdin=ends[0];startup.Info.Stdout=ends[1];startup.Info.Stderr=ends[2];
                    startup.Attributes=attributes;
                    string cmd="\""+role.Image+"\" "+role.Arguments;
                    Need(cmd.Length>0 && cmd.Length<32767);
                    var command=new StringBuilder(cmd);
                    env=GCHandle.Alloc(environment,GCHandleType.Pinned);
                    Need(NativeHandle(env.AddrOfPinnedObject()));
                    ProcessInfo pi;
                    image.VerifyPath(role.Image);live();
                    // One literal suspended creation, never role resume/reopen.
                    role.Attempted=true;
                    bool ok=Native.CreateProcess(role.Image,command,IntPtr.Zero,IntPtr.Zero,true,
                        0x00000004|0x00080000|0x08000000|0x00000400,env.AddrOfPinnedObject(),
                        paths.OwnedRoot,ref startup,out pi);
                    if(ok)
                    {
                        if(NativeHandle(pi.Process))role.Process=Adopt(pi.Process);
                        if(NativeHandle(pi.Thread) && pi.Thread!=pi.Process)role.Thread=Adopt(pi.Thread);
                    }
                    Need(ok && NativeHandle(role.Process) && NativeHandle(role.Thread));live();
                    role.Stamp=RoleIdentity(role);
                    Need(role.Stamp.Pid==pi.Pid && role.Stamp.Tid==pi.Tid
                        && role.Stamp.Pid!=checker.Pid && role.Stamp.Tid!=checker.Tid);
                    for(int i=0;i<index;i++)
                        Need(role.Stamp.Pid!=roles[i].Stamp.Pid && role.Stamp.Tid!=roles[i].Stamp.Tid);
                }
                finally
                {
                    if(initialized)Native.DeleteProcThreadAttributeList(attributes);
                    if(env.IsAllocated)env.Free();
                    if(handles!=IntPtr.Zero)Marshal.FreeHGlobal(handles);
                    if(jobs!=IntPtr.Zero)Marshal.FreeHGlobal(jobs);
                    if(attributes!=IntPtr.Zero)Marshal.FreeHGlobal(attributes);
                }
                foreach(IntPtr end in ends)Release(end);
                LiveRole(role,live);ExactJobCounts(job,(uint)index+1,(uint)index+1);live();
            }
            internal Own[] Validate(Action live)
            {
                var stamps=new Own[3];
                for(int i=0;i<3;i++){LiveRole(roles[i],live);stamps[i]=roles[i].Stamp;}
                Need(DistinctRoles(checker,stamps) && OwnSession(checker)==session);
                return stamps;
            }
            private void OwnedPipe(IntPtr handle)
            {
                uint flags;
                Need(NativeHandle(handle)&&book.Contains(handle)&&Native.GetRawFileType(handle)==FileTypePipe
                    &&Native.GetRawHandleInformation(handle,out flags)&&(flags&HandleInherit)==0);
            }
            private uint Available(IntPtr handle,Action live)
            {
                OwnedPipe(handle);live();uint n;
                Need(Native.PeekRolePipe(handle,IntPtr.Zero,0,IntPtr.Zero,out n,IntPtr.Zero));live();return n;
            }
            private byte[] ReadPaint(FixedRole role,Action live)
            {
                byte[] result=new byte[192];int used=0;
                while(used<192)
                {
                    LiveRole(role,live);Need(Available(role.ErrorHost,live)==0);
                    uint n=Available(role.OutputHost,live);Need(n<=(uint)(192-used));
                    if(n==0){Thread.Sleep(1);continue;}
                    int maximum=(int)n;byte[] buf=new byte[maximum];uint read;
                    OwnedPipe(role.OutputHost);live();
                    Need(Native.ReadRolePipe(role.OutputHost,buf,(uint)maximum,out read,IntPtr.Zero)
                        &&read>0&&read<=(uint)maximum);
                    Buffer.BlockCopy(buf,0,result,used,(int)read);used+=(int)read;Array.Clear(buf,0,buf.Length);
                }
                LiveRole(role,live);Need(Available(role.OutputHost,live)==0&&Available(role.ErrorHost,live)==0);live();
                return result;
            }
            internal PaintWitness PaintMarker(int index,HeldFile markerImage,byte[] run,byte[] nonce,byte[] build,Action live,Action<MarkerFault> observe)
            {
                observe(index==0?MarkerFault.APreflight:MarkerFault.BPreflight);
                Need((index==0||index==1)&&!roles[index].MarkerResumeAttempted&&!roles[index].Painted
                    &&(index==0||roles[0].Painted)&&!roles[2].MarkerResumeAttempted);
                FixedRole role=roles[index];LiveRole(role,live);markerImage.VerifyPath(role.Image);live();
                byte tag=(byte)(index+1);byte[] markerSlot=MarkerSlot(run,nonce,tag);
                byte[] command=MarkerCommand(tag,run,markerSlot,build,role.Stamp);
                try
                {
                    observe(index==0?MarkerFault.AWrite:MarkerFault.BWrite);
                    OwnedPipe(role.InputHost);live();uint n;
                    Need(Native.WriteRolePipe(role.InputHost,command,128,out n,IntPtr.Zero)&&n==128);
                    observe(index==0?MarkerFault.AClose:MarkerFault.BClose);
                    live();Release(role.InputHost);role.InputHost=IntPtr.Zero;
                }
                finally{Array.Clear(command,0,command.Length);}
                observe(index==0?MarkerFault.AResume:MarkerFault.BResume);
                LiveRole(role,live);markerImage.VerifyPath(role.Image);live();
                // Sole marker-only phase1 attempt, original primary thread.
                role.MarkerResumeAttempted=true;
                Need(Native.ResumeMarkerPrimary(role.Thread)==1);live();LiveRole(role,live);
                observe(index==0?MarkerFault.ARead:MarkerFault.BRead);
                byte[] receipt=ReadPaint(role,live);
                try
                {
                    observe(index==0?MarkerFault.AParse:MarkerFault.BParse);
                    PaintWitness p=ParsePaint(tag,receipt,run,markerSlot,build,role.Stamp,session);
                    observe(index==0?MarkerFault.AAttest:MarkerFault.BAttest);
                    AttestWindow(role,p,false,live);role.Painted=true;return p;
                }
                finally{Array.Clear(receipt,0,receipt.Length);Array.Clear(markerSlot,0,markerSlot.Length);}
            }
            internal void ReattestFirst(PaintWitness a,Action live)
            {
                Need(a!=null&&a.Role==1&&roles[0].Painted&&!roles[1].MarkerResumeAttempted);
                AttestWindow(roles[0],a,true,live);
            }
            internal void ReattestBoth(PaintWitness a,PaintWitness b,Action live)
            {
                Need(a!=null&&b!=null&&a.Role==1&&b.Role==2&&roles[0].Painted&&roles[1].Painted&&!roles[2].MarkerResumeAttempted);
                AttestWindow(roles[0],a,true,live);AttestWindow(roles[1],b,true,live);
                Need(a.Window!=b.Window&&a.Monitor==b.Monitor&&a.MonitorRect.Same(b.MonitorRect)
                    &&Disjoint(a.Outer,b.Outer)&&!Equal(a.Hash,b.Hash));
                live();
            }
            private void AttestWindow(FixedRole role,PaintWitness p,bool again,Action live)
            {
                LiveRole(role,live);uint pid;
                // Candidate HWND only; establish actual retained original P/T
                // before reading any other property. Never enumerate/open or act.
                Need(p!=null&&Native.GetWindowThreadProcessId(p.Window,out pid)==role.Stamp.Tid&&pid==role.Stamp.Pid);
                MatchKnownDesktop(role.Stamp,session,live);
                VerifyDpi();var pmv2=new IntPtr(-4);
                Need(Native.GetAncestor(p.Window,2)==p.Window&&Native.GetWindow(p.Window,4)==IntPtr.Zero
                    &&Native.IsWindowVisible(p.Window)&&Native.IsWindowEnabled(p.Window)&&!Native.IsIconic(p.Window)
                    &&Native.AreDpiAwarenessContextsEqual(Native.GetWindowDpiAwarenessContext(p.Window),pmv2)
                    &&Native.AreDpiAwarenessContextsEqual(Native.GetDpiAwarenessContextForProcess(role.Process),pmv2));
                uint cloaked;Need(Native.DwmGetWindowAttribute(p.Window,14,out cloaked,4)==0&&cloaked==0);
                string title=p.Role==1?"MANUS INSPECTION FIXTURE TARGET A":"MANUS INSPECTION FIXTURE DECOY B";
                var tb=new StringBuilder(128);var cn=new StringBuilder(128);
                Need(Native.GetWindowText(p.Window,tb,128)==title.Length&&tb.ToString()==title);
                int count=Native.GetClassName(p.Window,cn,128);string cls=cn.ToString();
                Need(count>0&&count<127&&count==cls.Length&&cls.StartsWith("WindowsForms10.Window.",StringComparison.Ordinal));
                foreach(char c in cls)Need((c>='A'&&c<='Z')||(c>='a'&&c<='z')||(c>='0'&&c<='9')
                    ||c=='.'||c=='_'||c=='#'||c=='-');
                NativeRect outer,client;
                Need(Native.GetWindowRect(p.Window,out outer)&&outer.Same(p.Outer)
                    &&Native.GetClientRect(p.Window,out client)&&client.Same(p.Client));
                Need(Native.GetDpiForWindow(p.Window)==p.Dpi);
                IntPtr monitor=Native.MonitorFromWindow(p.Window,0);
                Need(NativeHandle(monitor));var info=new NativeMonitor{Size=40};
                Need(Native.GetMonitorInfo(monitor,ref info)&&Contains(info.Monitor,outer));
                if(again)Need(p.ClassName==cls&&p.Monitor==monitor&&p.MonitorRect.Same(info.Monitor));
                else{p.ClassName=cls;p.Monitor=monitor;p.MonitorRect=info.Monitor;}
                LiveRole(role,live);
                Need(Native.GetWindowThreadProcessId(p.Window,out pid)==role.Stamp.Tid&&pid==role.Stamp.Pid);live();
            }
            internal void RefusalCleanup(ulong cleanupAt,ulong frequency)
            {
                // Best-effort retained original waits; no inner cleanup claim.
                foreach(FixedRole role in roles)
                {
                    foreach(IntPtr h in new IntPtr[]{role.Process,role.Thread})
                    {
                        if(!NativeHandle(h) || !book.Contains(h))continue;
                        uint remain=0;
                        try
                        {
                            ulong now=QpcNow(frequency);
                            if(now<cleanupAt)remain=(uint)Math.Min(2000UL,(cleanupAt-now)/1000000UL);
                        }
                        catch(Exception) { }
                        try { Native.WaitForSingleObject(h,remain); } catch(Exception) { }
                    }
                }
                for(int i=book.Count-1;i>=0;i--)
                {
                    try { Native.CloseHandle(book[i]); } catch(Exception) { }
                }
                book.Clear();
            }
        }
        private static void MarkerMembership(FixedPaths paths,HeldFile marker,HeldFile rust,byte[] markerSha,
            Channel channel,byte[] run,byte[] slot,byte[] image,byte[] checker,byte[] bundle,
            byte[] source,ulong at,ulong frequency,Action guard)
        {
            IntPtr job=IntPtr.Zero;InnerJobWatch watch=null;SuspendedRoles roles=null;
            Own[] stamps=null;Action live=null;MarkerFault fault=0;
            Action<MarkerFault> observe=delegate(MarkerFault next){fault=next;};
            try
            {
                guard();job=Native.CreateJobObject(IntPtr.Zero,null);
                Need(NativeHandle(job));guard();
                uint flags;
                Need(Native.GetRawHandleInformation(job,out flags) && (flags&HandleInherit)==0);
                var limits=new JobExtended();
                limits.Basic.Flags=InnerFlags;limits.Basic.ActiveLimit=3;
                guard();Need(Native.SetInformationJobObject(job,9,ref limits,144));
                JobExtended observed;uint returned;
                Need(Native.QueryJobLimits(job,9,out observed,144,out returned) && returned==144
                    && observed.Basic.Flags==InnerFlags && observed.Basic.ActiveLimit==3);
                ExactJobCounts(job,0,0);guard();
                watch=new InnerJobWatch(job,at,frequency);guard();watch.Start();guard();
                watch.AwaitReady(guard);
                live=delegate{guard();Need(watch.Clear);};
                live();roles=new SuspendedRoles(paths,job,channel.Session,channel.Stamp);live();
                roles.Launch(0,marker,live);roles.Launch(1,marker,live);roles.Launch(2,rust,live);
                stamps=roles.Validate(live);
                ExactJobCounts(job,3,3);live();ExactRoleSet(job,stamps);live();
                Own[] again=roles.Validate(live);
                for(int i=0;i<3;i++)Need(stamps[i].Same(again[i]));
                marker.Verify();rust.Verify();VerifyDpi();live();
                // Same-run parent independently checks all suspended originals.
                byte[] nonce=channel.ReadyAndAck(run,slot,image,checker,bundle,source,at,stamps,live,observe);
                observe(MarkerFault.GrantedRoles);Own[] granted=roles.Validate(live);
                for(int i=0;i<3;i++)Need(stamps[i].Same(granted[i]));
                ExactJobCounts(job,3,3);live();ExactRoleSet(job,granted);live();
                Need(!Equal(MarkerSlot(run,nonce,1),MarkerSlot(run,nonce,2)));live();
                PaintWitness a=roles.PaintMarker(0,marker,run,nonce,markerSha,live,observe);
                observe(MarkerFault.AReattest);
                roles.Validate(live);ExactJobCounts(job,3,3);live();roles.ReattestFirst(a,live);
                PaintWitness b=roles.PaintMarker(1,marker,run,nonce,markerSha,live,observe);
                observe(MarkerFault.FinalReattest);roles.ReattestBoth(a,b,live);
                observe(MarkerFault.FinalRoles);Own[] final=roles.Validate(live);
                for(int i=0;i<3;i++)Need(stamps[i].Same(final[i]));
                ExactJobCounts(job,3,3);live();ExactRoleSet(job,final);live();
                observe(MarkerFault.FinalVerify);marker.Verify();rust.Verify();live();
                channel.PaintAndRefuse(run,slot,image,checker,bundle,source,at,stamps,nonce,a.Hash,b.Hash,live);
                Need(false);
            }
            catch(Exception)
            {
                if(live!=null&&stamps!=null&&(uint)fault!=0)
                    try { channel.RefusalFault(fault,run,slot,image,checker,bundle,source,at,stamps,live); }
                    catch(Exception) { }
                throw;
            }
            finally
            {
                // Mandatory best effort; outer kill may interrupt inner cleanup.
                ulong cleanupAt=0;
                try { cleanupAt=checked(QpcNow(frequency)+CleanupNs); } catch(Exception) { }
                bool joined=true;
                if(watch!=null)
                {
                    bool signaled;
                    try { joined=watch.SignalAndJoin(cleanupAt,out signaled);if(!signaled)cleanupAt=0; }
                    catch(Exception) { joined=false;cleanupAt=0; }
                }
                // Reterminate same job after joined watcher and returned launch.
                if(joined && NativeHandle(job))
                    try { Native.TerminateJobObject(job,InnerCleanup); } catch(Exception) { }
                if(roles!=null)roles.RefusalCleanup(cleanupAt,frequency);
                if(joined && NativeHandle(job))
                    try { Native.CloseHandle(job); } catch(Exception) { }
                if(joined && watch!=null)
                    try { watch.Dispose(); } catch(Exception) { }
                // All outcomes refuse.
                Need(false);
            }
        }
    }
}
