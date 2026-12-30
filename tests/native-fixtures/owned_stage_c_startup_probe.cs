// HELD source-only three-role suspended membership; no role resume, I/O or capture.
using System;
using System.IO;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Collections.Generic;
using Microsoft.Win32.SafeHandles;
namespace Manus.OwnedMarkerDiagnostic
{
    internal static class FixedNativeStartupChecker
    {
        private const int FrameBytes = 320;
        private const ulong OuterNs = 75000000000UL;
        private const ulong Billion = 1000000000UL;
        private const ulong MaxFrequency = 18446744073UL;
        private const uint Commit = 0x3843534D;
        private const ulong InnerNs = 45000000000UL;
        private const ulong CleanupNs = 2000000000UL;
        private const uint InnerFlags = 0x2008;
        private const uint InnerExpiry = 0xB401;
        private const uint InnerCleanup = 0xB402;
        private const uint ReparseOrDirectory = 0x410;
        private const uint HandleInherit = 1;
        private const uint FileTypeDisk = 1;
        private const uint FileTypePipe = 3;
        private const int BrokenPipe = 109;
        private const uint WaitTimeout=258;
        [StructLayout(LayoutKind.Sequential)]
        private struct FileTime
        {
            internal uint Low, High;
        }
        [StructLayout(LayoutKind.Sequential)]
        private struct NativeFileInfo
        {
            internal uint Attributes;
            internal FileTime Creation, Access, Write;
            internal uint Volume, SizeHigh, SizeLow, Links, IndexHigh, IndexLow;
        }
        [StructLayout(LayoutKind.Sequential)]
        private struct JobBasic
        {
            internal long ProcessTime, JobTime;
            internal uint Flags;
            internal UIntPtr MinSet, MaxSet;
            internal uint ActiveLimit;
            internal UIntPtr Affinity;
            internal uint Priority, Scheduling;
        }
        [StructLayout(LayoutKind.Sequential)]
        private struct JobIo
        {
            internal ulong ReadOps, WriteOps, OtherOps, ReadBytes, WriteBytes, OtherBytes;
        }
        [StructLayout(LayoutKind.Sequential)]
        private struct JobExtended
        {
            internal JobBasic Basic;
            internal JobIo Io;
            internal UIntPtr ProcessMemory, JobMemory, PeakProcess, PeakJob;
        }
        [StructLayout(LayoutKind.Sequential)]
        private struct JobAccounting
        {
            internal long TotalUser, TotalKernel, PeriodUser, PeriodKernel;
            internal uint Faults, Total, Active, Terminated;
        }
        [StructLayout(LayoutKind.Sequential)]
        private struct UserObjectFlags
        {
            internal int Inherit, Reserved;
            internal uint Flags;
        }
        [StructLayout(LayoutKind.Sequential)]
        private struct JobPidList3
        {
            internal uint Assigned, Listed;
            internal UIntPtr A, B, Rust;
        }
        [StructLayout(LayoutKind.Sequential)]
        private struct Security
        {
            internal uint Length;
            internal IntPtr Descriptor;
            internal int Inherit;
        }
        [StructLayout(LayoutKind.Sequential)]
        private struct Startup
        {
            internal uint Size;
            internal IntPtr Reserved, Desktop, Title;
            internal uint X,Y,Width,Height,XChars,YChars,Fill,Flags;
            internal ushort Show, ReservedBytes;
            internal IntPtr Reserved2, Stdin, Stdout, Stderr;
        }
        [StructLayout(LayoutKind.Sequential)]
        private struct StartupEx
        {
            internal Startup Info;
            internal IntPtr Attributes;
        }
        [StructLayout(LayoutKind.Sequential)]
        private struct ProcessInfo
        {
            internal IntPtr Process, Thread;
            internal uint Pid, Tid;
        }
        private static class Native
        {
            [DllImport("kernel32.dll")]
            internal static extern IntPtr GetCurrentProcess();
            [DllImport("kernel32.dll")]
            internal static extern uint GetCurrentProcessId();
            [DllImport("kernel32.dll")]
            internal static extern uint GetCurrentThreadId();
            [DllImport("kernel32.dll", EntryPoint="GetProcessTimes", SetLastError=true)]
            internal static extern bool GetProcessTimes(IntPtr process, out FileTime created,
                out FileTime exited, out FileTime kernel, out FileTime user);
            [DllImport("kernel32.dll", EntryPoint="IsProcessInJob", SetLastError=true)]
            internal static extern bool IsProcessInJob(IntPtr process, IntPtr job, out bool result);
            [DllImport("kernel32.dll", EntryPoint="GetModuleFileNameW", CharSet=CharSet.Unicode,
                ExactSpelling=true, SetLastError=true)]
            internal static extern uint GetModuleFileName(IntPtr module, StringBuilder path, uint size);
            [DllImport("kernel32.dll", SetLastError=true)]
            internal static extern IntPtr GetStdHandle(int index);
            [DllImport("kernel32.dll", SetLastError=true)]
            internal static extern uint GetFileType(SafeFileHandle file);
            [DllImport("kernel32.dll", SetLastError=true)]
            internal static extern bool GetHandleInformation(SafeFileHandle file, out uint flags);
            [DllImport("kernel32.dll", SetLastError=true)]
            internal static extern bool SetHandleInformation(SafeFileHandle file, uint mask, uint flags);
            [DllImport("kernel32.dll", SetLastError=true)]
            internal static extern bool GetFileInformationByHandle(SafeFileHandle file, out NativeFileInfo info);
            [DllImport("kernel32.dll", EntryPoint="GetFinalPathNameByHandleW", CharSet=CharSet.Unicode,
                ExactSpelling=true, SetLastError=true)]
            internal static extern uint GetFinalPathName(SafeFileHandle file, StringBuilder path,
                uint size, uint flags);
            [DllImport("kernel32.dll", SetLastError=true)]
            internal static extern bool QueryPerformanceCounter(out long counter);
            [DllImport("kernel32.dll", SetLastError=true)]
            internal static extern bool QueryPerformanceFrequency(out long frequency);
            [DllImport("kernel32.dll", SetLastError=true)]
            internal static extern bool ReadFile(SafeFileHandle file, [Out] byte[] buffer, uint count,
                out uint read, IntPtr overlapped);
            [DllImport("kernel32.dll", SetLastError=true)]
            internal static extern bool WriteFile(SafeFileHandle file, [In] byte[] buffer, uint count,
                out uint written, IntPtr overlapped);
            [DllImport("kernel32.dll", SetLastError=true)]
            internal static extern bool ProcessIdToSessionId(uint pid,out uint session);
            [DllImport("kernel32.dll", EntryPoint="CreateJobObjectW", CharSet=CharSet.Unicode,
                ExactSpelling=true, SetLastError=true)]
            internal static extern IntPtr CreateJobObject(IntPtr attributes,string name);
            [DllImport("kernel32.dll", EntryPoint="GetHandleInformation", SetLastError=true)]
            internal static extern bool GetRawHandleInformation(IntPtr job,out uint flags);
            [DllImport("kernel32.dll", SetLastError=true)]
            internal static extern bool SetInformationJobObject(IntPtr job,int kind,
                ref JobExtended value,uint bytes);
            [DllImport("kernel32.dll", EntryPoint="QueryInformationJobObject", SetLastError=true)]
            internal static extern bool QueryJobLimits(IntPtr job,int kind,out JobExtended value,
                uint bytes,out uint returned);
            [DllImport("kernel32.dll", EntryPoint="QueryInformationJobObject", SetLastError=true)]
            internal static extern bool QueryJobAccounting(IntPtr job,int kind,out JobAccounting value,
                uint bytes,out uint returned);
            [DllImport("kernel32.dll", EntryPoint="QueryInformationJobObject", SetLastError=true)]
            internal static extern bool QueryJobPids(IntPtr job,int kind,out JobPidList3 value,
                uint bytes,out uint returned);
            [DllImport("kernel32.dll", SetLastError=true)]
            internal static extern bool TerminateJobObject(IntPtr job,uint code);
            [DllImport("kernel32.dll", SetLastError=true)]
            internal static extern bool CloseHandle(IntPtr handle);
            [DllImport("kernel32.dll", SetLastError=true)]
            internal static extern bool CreatePipe(out IntPtr read,out IntPtr write,ref Security security,uint bytes);
            [DllImport("kernel32.dll", EntryPoint="SetHandleInformation", SetLastError=true)]
            internal static extern bool SetRawHandleInformation(IntPtr handle,uint mask,uint flags);
            [DllImport("kernel32.dll", EntryPoint="GetFileType", SetLastError=true)]
            internal static extern uint GetRawFileType(IntPtr handle);
            [DllImport("kernel32.dll", SetLastError=true)]
            internal static extern bool InitializeProcThreadAttributeList(IntPtr list,uint count,uint flags,ref UIntPtr size);
            [DllImport("kernel32.dll", SetLastError=true)]
            internal static extern bool UpdateProcThreadAttribute(IntPtr list,uint flags,UIntPtr attribute,
                IntPtr value,UIntPtr size,IntPtr previous,IntPtr returned);
            [DllImport("kernel32.dll")]
            internal static extern void DeleteProcThreadAttributeList(IntPtr list);
            [DllImport("kernel32.dll", EntryPoint="CreateProcessW", CharSet=CharSet.Unicode,
                ExactSpelling=true, SetLastError=true)]
            internal static extern bool CreateProcess(string image,StringBuilder command,IntPtr processSecurity,
                IntPtr threadSecurity,bool inherit,uint flags,IntPtr environment,string directory,
                ref StartupEx startup,out ProcessInfo info);
            [DllImport("kernel32.dll", SetLastError=true)]
            internal static extern uint WaitForSingleObject(IntPtr handle,uint milliseconds);
            [DllImport("kernel32.dll", SetLastError=true)]
            internal static extern uint GetProcessId(IntPtr process);
            [DllImport("kernel32.dll", SetLastError=true)]
            internal static extern uint GetThreadId(IntPtr thread);
            [DllImport("kernel32.dll", SetLastError=true)]
            internal static extern uint GetProcessIdOfThread(IntPtr thread);
            [DllImport("kernel32.dll", EntryPoint="QueryFullProcessImageNameW", CharSet=CharSet.Unicode,
                ExactSpelling=true, SetLastError=true)]
            internal static extern bool QueryFullProcessImageName(IntPtr process,uint flags,StringBuilder path,ref uint size);
            [DllImport("kernel32.dll", EntryPoint="GetWindowsDirectoryW", CharSet=CharSet.Unicode,
                ExactSpelling=true, SetLastError=true)]
            internal static extern uint GetWindowsDirectory(StringBuilder path,uint size);
            [DllImport("user32.dll", SetLastError=true)]
            internal static extern bool SetProcessDpiAwarenessContext(IntPtr awareness);
            [DllImport("user32.dll")]
            internal static extern IntPtr GetThreadDpiAwarenessContext();
            [DllImport("user32.dll")]
            internal static extern IntPtr GetDpiAwarenessContextForProcess(IntPtr process);
            [DllImport("user32.dll")]
            internal static extern bool AreDpiAwarenessContextsEqual(IntPtr a,IntPtr b);
            [DllImport("user32.dll", SetLastError=true)]
            internal static extern IntPtr GetProcessWindowStation();
            [DllImport("user32.dll", SetLastError=true)]
            internal static extern IntPtr GetThreadDesktop(uint tid);
            [DllImport("user32.dll", SetLastError=true)]
            internal static extern IntPtr OpenInputDesktop(uint flags,bool inherit,uint access);
            [DllImport("user32.dll", SetLastError=true)]
            internal static extern bool CloseDesktop(IntPtr desktop);
            [DllImport("user32.dll", EntryPoint="GetUserObjectInformationW", CharSet=CharSet.Unicode,
                ExactSpelling=true, SetLastError=true)]
            internal static extern bool GetUserObjectName(IntPtr handle,int index,
                StringBuilder value,uint bytes,out uint returned);
            [DllImport("user32.dll", EntryPoint="GetUserObjectInformationW", CharSet=CharSet.Unicode,
                ExactSpelling=true, SetLastError=true)]
            internal static extern bool GetUserObjectFlags(IntPtr handle,int index,
                out UserObjectFlags value,uint bytes,out uint returned);
        }
        private static void Need(bool value)
        {
            if (!value) throw new InvalidOperationException("owned-startup-refused");
        }
        private static bool Valid(SafeFileHandle handle)
        {
            return handle != null && !handle.IsInvalid && !handle.IsClosed;
        }
        private static ulong Pair(uint high, uint low)
        {
            return ((ulong)high << 32) | low;
        }
        private static ulong Birth(FileTime value)
        {
            return Pair(value.High, value.Low);
        }
        private static void ValidateLayouts()
        {
            Need(IntPtr.Size == 8 && Environment.Is64BitProcess && BitConverter.IsLittleEndian
                && Marshal.SizeOf(typeof(FileTime)) == 8
                && Marshal.OffsetOf(typeof(FileTime), "Low").ToInt32() == 0
                && Marshal.OffsetOf(typeof(FileTime), "High").ToInt32() == 4
                && Marshal.SizeOf(typeof(NativeFileInfo)) == 52
                && Marshal.OffsetOf(typeof(NativeFileInfo), "Attributes").ToInt32() == 0
                && Marshal.OffsetOf(typeof(NativeFileInfo), "Creation").ToInt32() == 4
                && Marshal.OffsetOf(typeof(NativeFileInfo), "Access").ToInt32() == 12
                && Marshal.OffsetOf(typeof(NativeFileInfo), "Write").ToInt32() == 20
                && Marshal.OffsetOf(typeof(NativeFileInfo), "Volume").ToInt32() == 28
                && Marshal.OffsetOf(typeof(NativeFileInfo), "SizeHigh").ToInt32() == 32
                && Marshal.OffsetOf(typeof(NativeFileInfo), "SizeLow").ToInt32() == 36
                && Marshal.OffsetOf(typeof(NativeFileInfo), "Links").ToInt32() == 40
                && Marshal.OffsetOf(typeof(NativeFileInfo), "IndexHigh").ToInt32() == 44
                && Marshal.OffsetOf(typeof(NativeFileInfo), "IndexLow").ToInt32() == 48);
            Layout(typeof(JobBasic),64,new string[]{"ProcessTime","JobTime","Flags","MinSet",
                "MaxSet","ActiveLimit","Affinity","Priority","Scheduling"},new int[]{0,8,16,24,32,40,48,56,60});
            Layout(typeof(JobIo),48,new string[]{"ReadOps","WriteOps","OtherOps","ReadBytes",
                "WriteBytes","OtherBytes"},new int[]{0,8,16,24,32,40});
            Layout(typeof(JobExtended),144,new string[]{"Basic","Io","ProcessMemory","JobMemory",
                "PeakProcess","PeakJob"},new int[]{0,64,112,120,128,136});
            Layout(typeof(JobAccounting),48,new string[]{"TotalUser","TotalKernel","PeriodUser",
                "PeriodKernel","Faults","Total","Active","Terminated"},new int[]{0,8,16,24,32,36,40,44});
            Layout(typeof(UserObjectFlags),12,new string[]{"Inherit","Reserved","Flags"},new int[]{0,4,8});
            Layout(typeof(JobPidList3),32,new string[]{"Assigned","Listed","A","B","Rust"},new int[]{0,4,8,16,24});
            Layout(typeof(Security),24,new string[]{"Length","Descriptor","Inherit"},new int[]{0,8,16});
            Layout(typeof(Startup),104,new string[]{"Size","Reserved","Desktop","Title","X","Y","Width","Height",
                "XChars","YChars","Fill","Flags","Show","ReservedBytes","Reserved2","Stdin","Stdout","Stderr"},
                new int[]{0,8,16,24,32,36,40,44,48,52,56,60,64,66,72,80,88,96});
            Layout(typeof(StartupEx),112,new string[]{"Info","Attributes"},new int[]{0,104});
            Layout(typeof(ProcessInfo),24,new string[]{"Process","Thread","Pid","Tid"},new int[]{0,8,16,20});
        }
        private static void Layout(Type type,int size,string[] names,int[] offsets)
        {
            Need(Marshal.SizeOf(type)==size && names.Length==offsets.Length);
            for(int i=0;i<names.Length;i++)Need(Marshal.OffsetOf(type,names[i]).ToInt32()==offsets[i]);
        }
        private static bool NativeHandle(IntPtr value)
        {
            return value.ToInt64()>0;
        }
        private static bool EqualPath(string a, string b)
        {
            return String.Equals(a, b, StringComparison.OrdinalIgnoreCase);
        }
        private static string Physical(string value, bool file)
        {
            Need(!String.IsNullOrEmpty(value) && value.Length >= 3
                && ((value[0] >= 'A' && value[0] <= 'Z') || (value[0] >= 'a' && value[0] <= 'z'))
                && value[1] == ':' && value[2] == '\\'
                && value.IndexOf(':', 2) == -1 && value.IndexOf('\0') == -1
                && value.IndexOf('"') == -1 && value.IndexOf('/') == -1
                && EqualPath(Path.GetFullPath(value), value));
            bool leaf = true;
            for (string at = value; !String.IsNullOrEmpty(at); at = Path.GetDirectoryName(at))
            {
                FileAttributes attrs = File.GetAttributes(at);
                Need((attrs & FileAttributes.ReparsePoint) == 0
                    && ((attrs & FileAttributes.Directory) == 0) == (file && leaf));
                leaf = false;
            }
            return value;
        }
        private static bool Within(string path, string root)
        {
            string prefix = root.TrimEnd('\\') + "\\";
            return EqualPath(path, root) || path.StartsWith(prefix, StringComparison.OrdinalIgnoreCase);
        }
        private static string NamedRoot(string value, string temp, string prefix)
        {
            string path = Physical(value, false);
            string name = Path.GetFileName(path);
            Need(EqualPath(Path.GetDirectoryName(path), temp)
                && name.StartsWith(prefix, StringComparison.Ordinal) && name.Length > prefix.Length);
            for (int i = prefix.Length; i < name.Length; i++)
            {
                char c = name[i];
                Need((c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9'));
            }
            return path;
        }
        private static string OwnImagePath()
        {
            var buffer = new StringBuilder(32768);
            uint n = Native.GetModuleFileName(IntPtr.Zero, buffer, (uint)buffer.Capacity);
            Need(n > 0 && n < (uint)buffer.Capacity && n == (uint)buffer.Length);
            return Physical(buffer.ToString(), true);
        }
        private sealed class FixedPaths
        {
            internal readonly string Image, Source, Checker, Parent, Compiler;
            internal readonly string Roles, AclSeal, AclCheck, MarkerImage, RustImage, OwnedRoot;
            internal FixedPaths(string[] args)
            {
                Need(args != null && args.Length == 3
                    && String.Equals(args[1], "startup-child", StringComparison.Ordinal)
                    && Environment.GetEnvironmentVariable("RUNNER_ENVIRONMENT") == "github-hosted"
                    && Environment.GetEnvironmentVariable("RUNNER_OS") == "Windows"
                    && Environment.GetEnvironmentVariable("GITHUB_EVENT_NAME") == "pull_request"
                    && Environment.GetEnvironmentVariable("GITHUB_REPOSITORY") == "muxby/manus-ai-agent");
                string temp = Physical(Environment.GetEnvironmentVariable("RUNNER_TEMP"), false);
                string repo = Physical(Environment.CurrentDirectory, false);
                Need(EqualPath(Physical(Environment.GetEnvironmentVariable("GITHUB_WORKSPACE"), false), repo));
                string proof = NamedRoot(args[0], temp, "wgc-stage-c-role-compile.");
                string owned = NamedRoot(args[2], temp, "wgc-stage-c-owned.");OwnedRoot=owned;
                Need(!EqualPath(proof, owned) && !Within(proof, repo) && !Within(owned, repo));
                string start = Physical(Path.Combine(proof, "startup-csharp"), false);
                Image = Physical(Path.Combine(start, "owned-stagec-startup.exe"), true);
                Source = Physical(Path.Combine(start, "owned_stage_c_startup_probe.cs"), true);
                Checker = Physical(Path.Combine(proof, "check.py"), true);
                Parent = Physical(Path.Combine(proof, "actual-parent-seal.json"), true);
                Compiler = Physical(Path.Combine(proof, "native-startup-compile-seal.json"), true);
                Roles = Physical(Path.Combine(proof, "role-compile-seal.json"), true);
                AclSeal = Physical(Path.Combine(proof, "owned-root-acl-seal.receipt"), true);
                AclCheck = Physical(Path.Combine(proof, "owned-root-acl-check.receipt"), true);
                MarkerImage = Physical(Path.Combine(owned, "owned-marker-stage-c.exe"), true);
                RustImage = Physical(Path.Combine(owned, "owned-stagec-rust.exe"), true);
                Need(!EqualPath(MarkerImage,RustImage) && !EqualPath(Image,MarkerImage)
                    && !EqualPath(Image,RustImage));
                Need(EqualPath(OwnImagePath(), Image)
                    && String.Equals(Path.GetFileName(Image), "owned-stagec-startup.exe", StringComparison.Ordinal));
            }
        }
        private struct FileIdentity
        {
            internal readonly uint Volume, Links;
            internal readonly ulong Index, Size, Created, Written;
            internal FileIdentity(NativeFileInfo f)
            {
                Volume=f.Volume; Links=f.Links; Index=Pair(f.IndexHigh,f.IndexLow);
                Size=Pair(f.SizeHigh,f.SizeLow); Created=Birth(f.Creation); Written=Birth(f.Write);
            }
            internal bool Same(FileIdentity other)
            {
                return Volume==other.Volume && Links==other.Links && Index==other.Index
                    && Size==other.Size && Created==other.Created && Written==other.Written;
            }
        }
        private static FileIdentity ReadIdentity(SafeFileHandle handle, string path, bool single)
        {
            Need(Valid(handle) && Native.GetFileType(handle)==FileTypeDisk);
            uint flags;
            NativeFileInfo info;
            Need(Native.GetHandleInformation(handle,out flags) && (flags & HandleInherit)==0);
            Need(Native.GetFileInformationByHandle(handle,out info)
                && (info.Attributes & ReparseOrDirectory)==0 && info.Links>0
                && (!single || info.Links==1) && Pair(info.IndexHigh,info.IndexLow)!=0);
            var finalName = new StringBuilder(32768);
            uint n = Native.GetFinalPathName(handle,finalName,(uint)finalName.Capacity,0);
            Need(n>0 && n<(uint)finalName.Capacity && n==(uint)finalName.Length
                && finalName.ToString().StartsWith("\\\\?\\",StringComparison.Ordinal)
                && EqualPath(finalName.ToString().Substring(4),path));
            Physical(path,true);
            return new FileIdentity(info);
        }
        private sealed class HeldFile : IDisposable
        {
            private readonly string path;
            private readonly bool single;
            private readonly FileStream stream;
            private readonly FileIdentity identity;
            internal HeldFile(string fixedPath, ulong maximum, bool singleLink)
            {
                path=Physical(fixedPath,true); single=singleLink;
                stream=new FileStream(path,FileMode.Open,FileAccess.Read,FileShare.Read);
                try
                {
                    identity=ReadIdentity(stream.SafeFileHandle,path,single);
                    Need(identity.Size>0 && identity.Size<=maximum
                        && stream.Length>=0 && (ulong)stream.Length==identity.Size);
                    Verify();
                }
                catch { stream.Dispose(); throw; }
            }
            internal void Verify()
            {
                Need(identity.Same(ReadIdentity(stream.SafeFileHandle,path,single))
                    && stream.Length>=0 && (ulong)stream.Length==identity.Size);
            }
            internal void VerifyPath(string expected)
            {
                Need(EqualPath(path,expected));Verify();
            }
            internal byte[] Digest(Action guard=null)
            {
                if(guard!=null)guard();
                Verify();stream.Position=0;
                if(guard!=null)guard();
                byte[] buffer=new byte[65536];
                byte[] result;
                try
                {
                    using (var sha=SHA256.Create())
                    {
                        Need(sha!=null);
                        ulong used=0;
                        while (used<identity.Size)
                        {
                            if(guard!=null)guard();
                            int maximum=(int)Math.Min((ulong)buffer.Length,identity.Size-used);
                            int n=stream.Read(buffer,0,maximum);
                            Need(n>0 && n<=maximum);
                            Need(sha.TransformBlock(buffer,0,n,buffer,0)==n);
                            used+=(uint)n;
                        }
                        if(guard!=null)guard();
                        Need(used==identity.Size && stream.ReadByte()==-1);
                        sha.TransformFinalBlock(new byte[0],0,0);
                        result=sha.Hash;
                        Need(Seal(result,32));
                    }
                    Verify();
                    if(guard!=null)guard();
                    return result;
                }
                finally { Array.Clear(buffer,0,buffer.Length); }
            }
            internal byte[] FixedToken(string token,Action guard)
            {
                byte[] expected=Encoding.ASCII.GetBytes(token);
                guard();Verify();stream.Position=0;
                Need(identity.Size==(ulong)expected.Length);
                for(int i=0;i<expected.Length;i++)
                {
                    guard();Need(stream.ReadByte()==expected[i]);
                }
                guard();Need(stream.ReadByte()==-1);Verify();guard();
                using(var sha=SHA256.Create())
                {
                    Need(sha!=null);byte[] digest=sha.ComputeHash(expected);
                    Need(Seal(digest,32));return digest;
                }
            }
            internal byte[] RoleRecord(byte[] digest)
            {
                Verify();
                Need(identity.Links==1 && identity.Index!=0 && identity.Size!=0
                    && identity.Created!=0 && identity.Written!=0 && Seal(digest,32));
                byte[] raw=new byte[72];
                Put32(raw,0,identity.Volume);Put32(raw,4,identity.Links);
                Put64(raw,8,identity.Index);Put64(raw,16,identity.Size);
                Put64(raw,24,identity.Created);Put64(raw,32,identity.Written);
                Buffer.BlockCopy(digest,0,raw,40,32);
                return raw;
            }
            public void Dispose() { stream.Dispose(); }
        }
        private struct Own
        {
            internal readonly uint Pid,Tid;
            internal readonly ulong Created;
            internal Own(uint pid,uint tid,ulong birth) { Pid=pid;Tid=tid;Created=birth; }
            internal bool Same(Own other)
            {
                return Pid==other.Pid && Tid==other.Tid && Created==other.Created;
            }
            internal bool Valid { get { return Pid!=0 && Tid!=0 && Created!=0; } }
        }
        private static Own OwnIdentity()
        {
            IntPtr self=Native.GetCurrentProcess();
            bool member;
            FileTime born,exited,kernel,user;
            Need(Native.IsProcessInJob(self,IntPtr.Zero,out member) && member);
            Need(Native.GetProcessTimes(self,out born,out exited,out kernel,out user));
            var own=new Own(Native.GetCurrentProcessId(),Native.GetCurrentThreadId(),Birth(born));
            Need(own.Valid);
            return own;
        }
        private static ulong Frequency()
        {
            long value;
            Need(Native.QueryPerformanceFrequency(out value) && value>0
                && (ulong)value<=MaxFrequency);
            return (ulong)value;
        }
        private static ulong QpcNow(ulong frequency)
        {
            // Same parent-bracketed system QPC floor; no budget reset.
            Need(frequency>0 && frequency<=MaxFrequency && Frequency()==frequency);
            long counter;
            Need(Native.QueryPerformanceCounter(out counter) && counter>=0);
            ulong ticks=(ulong)counter;
            return checked((ticks/frequency)*Billion+((ticks%frequency)*Billion)/frequency);
        }
        private static void Before(ulong absolute,ulong frequency)
        {
            ulong now=QpcNow(frequency);
            Need(now>0 && absolute>now && absolute-now<=OuterNs);
        }
        private static bool Seal(byte[] value,int length)
        {
            if (value==null || value.Length!=length) return false;
            byte seen=0;
            for (int i=0;i<value.Length;i++) seen|=value[i];
            return seen!=0;
        }
        private static bool Equal(byte[] a,byte[] b)
        {
            if (a==null || b==null || a.Length!=b.Length) return false;
            int diff=0;
            for (int i=0;i<a.Length;i++) diff|=a[i]^b[i];
            return diff==0;
        }
        private static byte[] Bundle(byte[] parent,byte[] compiler,byte[] roles,
            byte[] aclSeal,byte[] aclCheck,byte[] marker,byte[] rust)
        {
            byte[][] pieces=new byte[][]{parent,compiler,roles,aclSeal,aclCheck,marker,rust};
            for(int i=0;i<pieces.Length;i++)Need(Seal(pieces[i],i<5?32:72));
            byte[] domain=Encoding.ASCII.GetBytes("MNSC8-SUSPENDED-BUNDLE\0");
            byte[] raw=new byte[domain.Length+160+144];
            Buffer.BlockCopy(domain,0,raw,0,domain.Length);
            int at=domain.Length;
            foreach(byte[] piece in pieces)
            {
                Buffer.BlockCopy(piece,0,raw,at,piece.Length);at+=piece.Length;
            }
            Need(at==raw.Length);
            try
            {
                using(var sha=SHA256.Create())
                {
                    Need(sha!=null);
                    byte[] digest=sha.ComputeHash(raw);Need(Seal(digest,32));return digest;
                }
            }
            finally { Array.Clear(raw,0,raw.Length); }
        }
        private static byte[] Slice(byte[] b,int at,int n)
        {
            Need(b!=null && at>=0 && n>0 && at<=b.Length-n);
            byte[] result=new byte[n];Buffer.BlockCopy(b,at,result,0,n);return result;
        }
        private static void Put16(byte[] b,int at,ushort value)
        {
            b[at]=(byte)value;b[at+1]=(byte)(value>>8);
        }
        private static void Put32(byte[] b,int at,uint value)
        {
            for (int i=0;i<4;i++) b[at+i]=(byte)(value>>(8*i));
        }
        private static void Put64(byte[] b,int at,ulong value)
        {
            for (int i=0;i<8;i++) b[at+i]=(byte)(value>>(8*i));
        }
        private static ulong Read64(byte[] b,int at)
        {
            ulong value=0;
            for (int i=0;i<8;i++) value|=(ulong)b[at+i]<<(8*i);
            return value;
        }
        private static bool DistinctRoles(Own own,Own[] roles)
        {
            if(roles==null || roles.Length!=3 || !own.Valid)return false;
            for(int i=0;i<roles.Length;i++)
            {
                if(!roles[i].Valid || roles[i].Pid==own.Pid || roles[i].Tid==own.Tid)return false;
                for(int j=0;j<i;j++)if(roles[i].Pid==roles[j].Pid || roles[i].Tid==roles[j].Tid)return false;
            }
            return true;
        }
        private static byte[] Frame(bool phase,byte[] run,byte[] slot,byte[] image,byte[] checker,
            byte[] bundle,byte[] source,Own own,ulong absolute,ulong frequency,uint session,Own[] roles)
        {
            Need(Seal(run,16) && Seal(slot,32) && Seal(image,32) && Seal(checker,32)
                && Seal(bundle,32) && Seal(source,32) && own.Valid && absolute>0
                && frequency>0 && frequency<=MaxFrequency && session!=0
                && (phase?DistinctRoles(own,roles):roles==null));
            byte[] b=new byte[FrameBytes];
            byte[] magic=Encoding.ASCII.GetBytes(phase?"MNSC8PHS":"MNSC8INI");
            Buffer.BlockCopy(magic,0,b,0,8);
            Put16(b,8,1);b[10]=8;b[11]=(byte)(phase?1:0);b[12]=b[11];
            Buffer.BlockCopy(run,0,b,16,16);Buffer.BlockCopy(slot,0,b,32,32);
            Buffer.BlockCopy(image,0,b,64,32);Buffer.BlockCopy(checker,0,b,96,32);
            Buffer.BlockCopy(bundle,0,b,128,32);
            Put32(b,160,own.Pid);Put32(b,164,own.Tid);
            Put64(b,168,own.Created);Put64(b,176,absolute);
            Buffer.BlockCopy(source,0,b,184,32);Put64(b,216,frequency);
            if(phase)for(int i=0;i<3;i++)
            {
                int off=224+i*16;Put32(b,off,roles[i].Pid);Put32(b,off+4,roles[i].Tid);
                Put64(b,off+8,roles[i].Created);
            }
            Put32(b,272,session);Put32(b,312,Commit);
            return b;
        }
        private sealed class Channel : IDisposable
        {
            private readonly SafeFileHandle input,output,error;
            private readonly IntPtr inValue,outValue,errValue;
            private readonly Own own;
            private readonly ulong frequency;
            private readonly uint session;
            private ulong absolute;
            private bool initAttempted,sampleAttempted;
            internal Channel()
            {
                inValue=Native.GetStdHandle(-10);outValue=Native.GetStdHandle(-11);
                errValue=Native.GetStdHandle(-12);
                Need(inValue.ToInt64()>0 && outValue.ToInt64()>0 && errValue.ToInt64()>0
                    && inValue!=outValue && inValue!=errValue && outValue!=errValue);
                input=new SafeFileHandle(inValue,false);
                output=new SafeFileHandle(outValue,false);
                error=new SafeFileHandle(errValue,false);
                ClearInheritance(input);ClearInheritance(output);ClearInheritance(error);
                own=OwnIdentity();frequency=Frequency();session=OwnSession(own);
                Verify();
            }
            private static void ClearInheritance(SafeFileHandle handle)
            {
                uint flags;
                Need(Valid(handle) && Native.GetFileType(handle)==FileTypePipe
                    && Native.GetHandleInformation(handle,out flags) && (flags&HandleInherit)!=0
                    && Native.SetHandleInformation(handle,HandleInherit,0));
                CheckPipe(handle);
            }
            private static void CheckPipe(SafeFileHandle handle)
            {
                uint flags;
                Need(Valid(handle) && Native.GetFileType(handle)==FileTypePipe
                    && Native.GetHandleInformation(handle,out flags) && (flags&HandleInherit)==0);
            }
            private void Verify()
            {
                if (absolute!=0) Before(absolute,frequency);
                Need(own.Same(OwnIdentity()) && OwnSession(own)==session && Native.GetStdHandle(-10)==inValue
                    && Native.GetStdHandle(-11)==outValue && Native.GetStdHandle(-12)==errValue);
                CheckPipe(input);CheckPipe(output);CheckPipe(error);
                if (absolute!=0) Before(absolute,frequency);
            }
            internal void Bind(byte[] image,byte[] checker,byte[] bundle,byte[] source,
                out byte[] run,out byte[] slot)
            {
                Need(!initAttempted && !sampleAttempted && absolute==0);
                initAttempted=true;
                byte[] raw=new byte[FrameBytes];
                int used=0;
                while (used<FrameBytes)
                {
                    Verify();int maximum=FrameBytes-used;byte[] buf=new byte[maximum];
                    uint n;
                    Need(Native.ReadFile(input,buf,(uint)maximum,out n,IntPtr.Zero)
                        && n>0 && n<=(uint)maximum);
                    Buffer.BlockCopy(buf,0,raw,used,(int)n);used+=(int)n;
                }
                Verify();
                run=Slice(raw,16,16);slot=Slice(raw,32,32);
                ulong at=Read64(raw,176),f=Read64(raw,216);
                Need(f==frequency && Equal(raw,Frame(false,run,slot,image,checker,bundle,
                    source,own,at,frequency,session,null)));
                Before(at,frequency);absolute=at;Verify();
                Array.Clear(raw,0,raw.Length);
            }
            internal ulong ClockFrequency { get { return frequency; } }
            internal uint Session { get { Verify();return session; } }
            internal Own Stamp { get { Verify();return own; } }
            internal ulong BoundAbsolute
            {
                get { Need(initAttempted && !sampleAttempted && absolute!=0);Verify();return absolute; }
            }
            internal void SampleAndRefuse(byte[] run,byte[] slot,byte[] image,byte[] checker,
                byte[] bundle,byte[] source,ulong innerAbsolute,Own[] roles,Action live)
            {
                Need(initAttempted && !sampleAttempted && absolute!=0 && innerAbsolute<=absolute
                    && DistinctRoles(own,roles));
                Before(innerAbsolute,frequency);
                sampleAttempted=true;Verify();
                byte[] raw=Frame(true,run,slot,image,checker,bundle,source,own,absolute,frequency,session,roles);
                uint n;
                Before(absolute,frequency);Before(innerAbsolute,frequency);live();
                Need(Native.WriteFile(error,raw,(uint)raw.Length,out n,IntPtr.Zero)
                    && n==(uint)raw.Length);
                Verify();Before(innerAbsolute,frequency);live();
                Array.Clear(raw,0,raw.Length);
                // Sole parent sample; any byte/error or EOF always refuses.
                byte[] extra=new byte[1];
                Before(absolute,frequency);
                bool ok=Native.ReadFile(input,extra,1,out n,IntPtr.Zero);
                Need(!ok && Marshal.GetLastWin32Error()==BrokenPipe && n==0);
                Verify();Need(false);
            }
            public void Dispose()
            {
                error.Dispose();output.Dispose();input.Dispose();
            }
        }
        private static HeldFile HoldFixed(string path,ulong cap,bool single,Action guard)
        {
            guard();
            HeldFile result=new HeldFile(path,cap,single);
            try { guard();return result; }
            catch { result.Dispose();throw; }
        }
        private static string ObjectName(IntPtr handle)
        {
            Need(NativeHandle(handle));
            var buffer=new StringBuilder(256);
            uint returned;
            Need(Native.GetUserObjectName(handle,2,buffer,512,out returned)
                && returned>=2 && returned<=512 && returned%2==0
                && buffer.Length>0 && buffer.Length<buffer.Capacity
                && returned==(uint)(2*(buffer.Length+1)));
            return buffer.ToString();
        }
        private static uint OwnSession(Own own)
        {
            Need(own.Same(OwnIdentity()));
            uint session;
            Need(Native.ProcessIdToSessionId(own.Pid,out session) && session!=0);
            return session;
        }
        private static void VerifyDpi()
        {
            var pmv2=new IntPtr(-4);
            Need(Native.AreDpiAwarenessContextsEqual(Native.GetThreadDpiAwarenessContext(),pmv2)
                && Native.AreDpiAwarenessContextsEqual(
                    Native.GetDpiAwarenessContextForProcess(Native.GetCurrentProcess()),pmv2));
        }
        private static void CheckPassiveDesktop(Action guard)
        {
            guard();
            Own own=OwnIdentity();var pmv2=new IntPtr(-4);
            if(!Native.AreDpiAwarenessContextsEqual(Native.GetThreadDpiAwarenessContext(),pmv2))
            {
                guard();Need(Native.SetProcessDpiAwarenessContext(pmv2));guard();
            }
            VerifyDpi();
            uint session=OwnSession(own);
            IntPtr station=Native.GetProcessWindowStation();
            Need(NativeHandle(station) && String.Equals(ObjectName(station),"WinSta0",StringComparison.Ordinal));
            UserObjectFlags flags;uint returned;
            Need(Native.GetUserObjectFlags(station,1,out flags,12,out returned)
                && returned==12 && (flags.Flags&1)!=0);
            // Borrowed station/thread handles; own input READOBJECTS only.
            guard();
            IntPtr input=Native.OpenInputDesktop(0,false,1);
            Need(NativeHandle(input));
            try
            {
                Need(String.Equals(ObjectName(input),"Default",StringComparison.Ordinal)
                    && String.Equals(ObjectName(Native.GetThreadDesktop(own.Tid)),"Default",StringComparison.Ordinal)
                    && String.Equals(ObjectName(Native.GetThreadDesktop(Native.GetCurrentThreadId())),
                        "Default",StringComparison.Ordinal));
                Need(own.Same(OwnIdentity()) && OwnSession(own)==session
                    && Native.GetProcessWindowStation()==station
                    && String.Equals(ObjectName(station),"WinSta0",StringComparison.Ordinal));
                VerifyDpi();guard();
            }
            finally { Need(Native.CloseDesktop(input)); }
            guard();
        }
        private static void ExactJobCounts(IntPtr job,uint total,uint active)
        {
            Need(NativeHandle(job));
            JobAccounting count;uint returned;
            Need(Native.QueryJobAccounting(job,1,out count,48,out returned) && returned==48
                && count.Total==total && count.Active==active && count.Terminated==0);
        }
        private static void ExactRoleSet(IntPtr job,Own[] roles)
        {
            Need(NativeHandle(job) && roles!=null && roles.Length==3);
            JobPidList3 ids;uint returned;
            Need(Native.QueryJobPids(job,3,out ids,32,out returned) && returned==32
                && ids.Assigned==3 && ids.Listed==3);
            ulong[] actual=new ulong[]{ids.A.ToUInt64(),ids.B.ToUInt64(),ids.Rust.ToUInt64()};
            ulong[] expected=new ulong[]{roles[0].Pid,roles[1].Pid,roles[2].Pid};
            Array.Sort(actual);Array.Sort(expected);
            Need(actual[0]>0 && actual[0]<actual[1] && actual[1]<actual[2] && actual[2]<=UInt32.MaxValue
                && actual[0]==expected[0] && actual[1]==expected[1] && actual[2]==expected[2]);
            // These private-job scalar IDs are compared only, never opened.
        }
        private sealed class InnerJobWatch : IDisposable
        {
            private readonly IntPtr job;
            private readonly ulong deadline,frequency;
            private readonly ManualResetEvent stop;
            private readonly Thread thread;
            private bool startAttempted,started;
            private int state,entered;
            internal InnerJobWatch(IntPtr fixedJob,ulong at,ulong freq)
            {
                Need(NativeHandle(fixedJob));job=fixedJob;deadline=at;frequency=freq;
                stop=new ManualResetEvent(false);
                try { thread=new Thread(Watch);thread.IsBackground=true; }
                catch { stop.Dispose();throw; }
            }
            internal void Start()
            {
                Need(!startAttempted && !started);startAttempted=true;
                thread.Start();started=true;
            }
            private void Watch()
            {
                try
                {
                    while(true)
                    {
                        ulong now=QpcNow(frequency);
                        if(now>=deadline)
                        {
                            Interlocked.Exchange(ref state,1);
                            Need(Native.TerminateJobObject(job,InnerExpiry));
                            return;
                        }
                        Interlocked.CompareExchange(ref entered,1,0);
                        // Immutable QPC; floor wait and bounded sub-ms poll.
                        int ms=(int)Math.Min(1000UL,(deadline-now)/1000000UL);
                        if(stop.WaitOne(ms))return;
                    }
                }
                catch(Exception) { Interlocked.Exchange(ref state,2); }
            }
            internal bool Clear { get { return Interlocked.CompareExchange(ref state,0,0)==0; } }
            internal void AwaitReady(Action guard)
            {
                while(Interlocked.CompareExchange(ref entered,0,0)!=1)
                {
                    guard();Need(Clear);
                    ulong now=QpcNow(frequency);Need(now<deadline);
                    Thread.Sleep(deadline-now>=1000000UL?1:0);
                }
                guard();Need(Clear);
            }
            internal bool SignalAndJoin(ulong cleanupAt,out bool signaled)
            {
                signaled=false;
                try { signaled=stop.Set(); } catch(Exception) { }
                if(!startAttempted)return true;
                if(!started)return false; // uncertain start; no racing job API/close
                int limit=2000;
                try
                {
                    ulong now=QpcNow(frequency);
                    if(cleanupAt!=0)limit=now<cleanupAt?
                        (int)Math.Min(2000UL,(cleanupAt-now)/1000000UL):0;
                }
                catch(Exception) { signaled=false; }
                try { return thread.Join(limit); } catch(Exception) { return false; }
            }
            public void Dispose() { stop.Dispose(); }
        }
        private sealed class FixedRole
        {
            internal readonly string Image,Arguments;
            internal IntPtr Process,Thread;
            internal Own Stamp;
            internal bool Attempted;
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
            private IntPtr Pipe(bool childReads,Action live)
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
                IntPtr child=childReads?rd:wr,host=childReads?wr:rd;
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
                IntPtr[] ends=new IntPtr[]{Pipe(true,live),Pipe(false,live),Pipe(false,live)};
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
        private static void SuspendedMembership(FixedPaths paths,HeldFile marker,HeldFile rust,
            Channel channel,byte[] run,byte[] slot,byte[] image,byte[] checker,byte[] bundle,
            byte[] source,ulong at,ulong frequency,Action guard)
        {
            IntPtr job=IntPtr.Zero;InnerJobWatch watch=null;SuspendedRoles roles=null;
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
                Action live=delegate{guard();Need(watch.Clear);};
                live();roles=new SuspendedRoles(paths,job,channel.Session,channel.Stamp);live();
                roles.Launch(0,marker,live);roles.Launch(1,marker,live);roles.Launch(2,rust,live);
                Own[] stamps=roles.Validate(live);
                ExactJobCounts(job,3,3);live();ExactRoleSet(job,stamps);live();
                Own[] again=roles.Validate(live);
                for(int i=0;i<3;i++)Need(stamps[i].Same(again[i]));
                marker.Verify();rust.Verify();VerifyDpi();live();
                // Original creation-suspended handles held for outer set check.
                channel.SampleAndRefuse(run,slot,image,checker,bundle,source,at,stamps,live);
                Need(false);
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
        public static int Main(string[] args)
        {
            try
            {
                ValidateLayouts();
                var paths=new FixedPaths(args);
                using (var channel=new Channel())
                using (var image=new HeldFile(paths.Image,16UL*1024*1024,true))
                using (var source=new HeldFile(paths.Source,65536,true))
                using (var checker=new HeldFile(paths.Checker,512UL*1024,false))
                using (var parent=new HeldFile(paths.Parent,4UL*1024*1024,false))
                using (var compiler=new HeldFile(paths.Compiler,65536,false))
                {
                    byte[] imageSha=image.Digest(),sourceSha=source.Digest(),checkerSha=checker.Digest();
                    byte[] parentSha=parent.Digest(),compilerSha=compiler.Digest();
                    ulong frequency=channel.ClockFrequency;
                    // Start inner45 before fixed reads; clamp after auth, never reset.
                    ulong localAt=checked(QpcNow(frequency)+InnerNs);
                    Action preliminary=delegate{Before(localAt,frequency);};
                    using(var roles=HoldFixed(paths.Roles,65536,false,preliminary))
                    using(var aclSeal=HoldFixed(paths.AclSeal,64,false,preliminary))
                    using(var aclCheck=HoldFixed(paths.AclCheck,64,false,preliminary))
                    using(var marker=HoldFixed(paths.MarkerImage,16UL*1024*1024,true,preliminary))
                    using(var rust=HoldFixed(paths.RustImage,512UL*1024*1024,true,preliminary))
                    {
                        byte[] roleSha=roles.Digest(preliminary);
                        byte[] sealSha=aclSeal.FixedToken("OWNED_ROOT_ACL_SEALED\n",preliminary);
                        byte[] checkSha=aclCheck.FixedToken("OWNED_ROOT_ACL_CHECKED\n",preliminary);
                        byte[] markerSha=marker.Digest(preliminary),rustSha=rust.Digest(preliminary);
                        byte[] bundle=Bundle(parentSha,compilerSha,roleSha,sealSha,checkSha,
                            marker.RoleRecord(markerSha),rust.RoleRecord(rustSha));
                        preliminary();
                        byte[] run,slot;
                        channel.Bind(imageSha,checkerSha,bundle,sourceSha,out run,out slot);
                        ulong at=Math.Min(localAt,channel.BoundAbsolute);
                        Action guard=delegate{Before(at,frequency);};
                        guard();
                        CheckPassiveDesktop(guard);guard();
                        image.Verify();source.Verify();checker.Verify();parent.Verify();compiler.Verify();
                        roles.Verify();aclSeal.Verify();aclCheck.Verify();marker.Verify();rust.Verify();
                        guard();VerifyDpi();guard();
                        SuspendedMembership(paths,marker,rust,channel,run,slot,imageSha,checkerSha,
                            bundle,sourceSha,at,frequency,guard);
                        Need(false);
                    }
                }
            }
            catch(Exception) { /* bounded silent refusal only */ }
            return 1;
        }
    }
}
