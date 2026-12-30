// HELD fixed Stage C WinExe startup comparator. SOURCE ONLY.
// A fresh, synchronous managed primary Main, not the old multi-role B1
// fixture. No Python, role creation, UI, capture, input or continuation.
using System;
using System.IO;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using Microsoft.Win32.SafeHandles;

namespace Manus.OwnedMarkerDiagnostic
{
    internal static class FixedNativeStartupChecker
    {
        private const int FrameBytes = 256;
        private const ulong OuterNs = 75000000000UL;
        private const ulong Billion = 1000000000UL;
        private const ulong MaxFrequency = 18446744073UL;
        private const uint Commit = 0x3643534D;
        private const uint ReparseOrDirectory = 0x410;
        private const uint HandleInherit = 1;
        private const uint FileTypeDisk = 1;
        private const uint FileTypePipe = 3;
        private const int BrokenPipe = 109;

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

        private static class Native
        {
            [DllImport("kernel32.dll")]
            internal static extern IntPtr GetCurrentProcess();
            [DllImport("kernel32.dll")]
            internal static extern uint GetCurrentProcessId();
            [DllImport("kernel32.dll")]
            internal static extern uint GetCurrentThreadId();
            [DllImport("kernel32.dll", EntryPoint="GetProcessTimes", SetLastError=true)]
            internal static extern bool GetOwnProcessTimes(IntPtr process, out FileTime created,
                out FileTime exited, out FileTime kernel, out FileTime user);
            [DllImport("kernel32.dll", EntryPoint="IsProcessInJob", SetLastError=true)]
            internal static extern bool IsSelfInAnyJob(IntPtr process, IntPtr job, out bool result);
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
        }

        private static bool EqualPath(string a, string b)
        {
            return String.Equals(a, b, StringComparison.OrdinalIgnoreCase);
        }

        private static string Physical(string value, bool file)
        {
            // Fixed drive-rooted hosted paths; no device, UNC, relative,
            // alternate stream or reparse source. Parent independently
            // retains and proves the same final physical paths.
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
                string owned = NamedRoot(args[2], temp, "wgc-stage-c-owned.");
                Need(!EqualPath(proof, owned) && !Within(proof, repo) && !Within(owned, repo));
                string start = Physical(Path.Combine(proof, "startup-csharp"), false);
                Image = Physical(Path.Combine(start, "owned-stagec-startup.exe"), true);
                Source = Physical(Path.Combine(start, "owned_stage_c_startup_probe.cs"), true);
                Checker = Physical(Path.Combine(proof, "check.py"), true);
                Parent = Physical(Path.Combine(proof, "actual-parent-seal.json"), true);
                Compiler = Physical(Path.Combine(proof, "native-startup-compile-seal.json"), true);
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
                // Same shared-read-only own image primitive as B1; the
                // trusted parent holds the actual fresh compiled file and
                // fixed source/receipts independently through refusal.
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
            internal byte[] Digest()
            {
                Verify();stream.Position=0;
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
                            int maximum=(int)Math.Min((ulong)buffer.Length,identity.Size-used);
                            int n=stream.Read(buffer,0,maximum);
                            Need(n>0 && n<=maximum);
                            Need(sha.TransformBlock(buffer,0,n,buffer,0)==n);
                            used+=(uint)n;
                        }
                        Need(used==identity.Size && stream.ReadByte()==-1);
                        sha.TransformFinalBlock(new byte[0],0,0);
                        result=sha.Hash;
                        Need(Seal(result,32));
                    }
                    Verify();
                    return result;
                }
                finally { Array.Clear(buffer,0,buffer.Length); }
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
            Need(Native.IsSelfInAnyJob(self,IntPtr.Zero,out member) && member);
            Need(Native.GetOwnProcessTimes(self,out born,out exited,out kernel,out user));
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
            // Same system QPC floor-nanoseconds mapping as the parent,
            // which independently brackets its CPython monotonic_ns clock.
            // Never reset an independent child budget.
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

        private static byte[] Bundle(byte[] parent,byte[] compiler)
        {
            Need(Seal(parent,32) && Seal(compiler,32));
            byte[] domain=Encoding.ASCII.GetBytes("MNSC6-PARENT-BUNDLE\0");
            byte[] raw=new byte[domain.Length+64];
            Buffer.BlockCopy(domain,0,raw,0,domain.Length);
            Buffer.BlockCopy(parent,0,raw,domain.Length,32);
            Buffer.BlockCopy(compiler,0,raw,domain.Length+32,32);
            try
            {
                using (var sha=SHA256.Create())
                {
                    Need(sha!=null);
                    byte[] digest=sha.ComputeHash(raw);
                    Need(Seal(digest,32)); return digest;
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

        private static byte[] Frame(bool phase,byte[] run,byte[] slot,byte[] image,byte[] checker,
            byte[] bundle,byte[] source,Own own,ulong absolute,ulong frequency)
        {
            Need(Seal(run,16) && Seal(slot,32) && Seal(image,32) && Seal(checker,32)
                && Seal(bundle,32) && Seal(source,32) && own.Valid && absolute>0
                && frequency>0 && frequency<=MaxFrequency);
            byte[] b=new byte[FrameBytes];
            byte[] magic=Encoding.ASCII.GetBytes(phase?"MNSC6PHS":"MNSC6INI");
            Buffer.BlockCopy(magic,0,b,0,8);
            Put16(b,8,1);b[10]=6;b[11]=(byte)(phase?1:0);b[12]=b[11];
            Buffer.BlockCopy(run,0,b,16,16);Buffer.BlockCopy(slot,0,b,32,32);
            Buffer.BlockCopy(image,0,b,64,32);Buffer.BlockCopy(checker,0,b,96,32);
            Buffer.BlockCopy(bundle,0,b,128,32);
            Put32(b,160,own.Pid);Put32(b,164,own.Tid);
            Put64(b,168,own.Created);Put64(b,176,absolute);
            Buffer.BlockCopy(source,0,b,184,32);Put64(b,216,frequency);
            Put32(b,248,Commit);
            return b;
        }

        private sealed class Channel : IDisposable
        {
            private readonly SafeFileHandle input,output,error;
            private readonly IntPtr inValue,outValue,errValue;
            private readonly Own own;
            private readonly ulong frequency;
            private ulong absolute;
            private bool initAttempted,sampleAttempted;

            internal Channel()
            {
                inValue=Native.GetStdHandle(-10);outValue=Native.GetStdHandle(-11);
                errValue=Native.GetStdHandle(-12);
                Need(inValue.ToInt64()>0 && outValue.ToInt64()>0 && errValue.ToInt64()>0
                    && inValue!=outValue && inValue!=errValue && outValue!=errValue);
                // Borrow only exact inherited standard pipe handles. The
                // parent retains opposing ends and owns job termination.
                input=new SafeFileHandle(inValue,false);
                output=new SafeFileHandle(outValue,false);
                error=new SafeFileHandle(errValue,false);
                ClearInheritance(input);ClearInheritance(output);ClearInheritance(error);
                own=OwnIdentity();frequency=Frequency();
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
                Need(own.Same(OwnIdentity()) && Native.GetStdHandle(-10)==inValue
                    && Native.GetStdHandle(-11)==outValue && Native.GetStdHandle(-12)==errValue);
                CheckPipe(input);CheckPipe(output);CheckPipe(error);
                if (absolute!=0) Before(absolute,frequency);
            }

            internal void Bind(byte[] image,byte[] checker,byte[] bundle,byte[] source,
                out byte[] run,out byte[] slot)
            {
                Need(!initAttempted && !sampleAttempted && absolute==0);
                initAttempted=true;
                // Parent hard watchdog already bounds this first fixed read,
                // before the exact incoming absolute reaches the child.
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
                    source,own,at,frequency)));
                Before(at,frequency);absolute=at;Verify();
                Array.Clear(raw,0,raw.Length);
            }

            internal void SampleAndRefuse(byte[] run,byte[] slot,byte[] image,byte[] checker,
                byte[] bundle,byte[] source)
            {
                Need(initAttempted && !sampleAttempted && absolute!=0);
                sampleAttempted=true;Verify();
                byte[] raw=Frame(true,run,slot,image,checker,bundle,source,own,absolute,frequency);
                uint n;
                Before(absolute,frequency);
                Need(Native.WriteFile(error,raw,(uint)raw.Length,out n,IntPtr.Zero)
                    && n==(uint)raw.Length);
                Verify();
                Array.Clear(raw,0,raw.Length);
                // Hold the only original checker for the parent's one exact
                // aggregate sample. No continuation exists in this domain.
                // Any byte/error, or even strict terminal EOF, always refuses.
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

        // The only fixed synchronous Main. No process creation or role
        // handling, no Console, no automation, no HWND or capture API.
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
                    byte[] bundle=Bundle(parent.Digest(),compiler.Digest());
                    byte[] run,slot;
                    channel.Bind(imageSha,checkerSha,bundle,sourceSha,out run,out slot);
                    image.Verify();source.Verify();checker.Verify();parent.Verify();compiler.Verify();
                    channel.SampleAndRefuse(run,slot,imageSha,checkerSha,bundle,sourceSha);
                    Need(false);
                }
            }
            catch (Exception) { /* bounded silent refusal only */ }
            return 1;
        }
    }
}
