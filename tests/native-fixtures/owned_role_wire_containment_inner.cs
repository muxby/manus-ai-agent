// PROPOSED INERT SOURCE, no entry point, no workflow or test registration.
// Host-specific no-UI containment proof only. Do not compile or execute until
// the preceding pure B1 gate and separate exact source/outer-watchdog review.
// No OS window, picker, capture, input, desktop enumeration, external service,
// arbitrary command/path/handle argument, PID reopening, or wire-handle use.
using System;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using Microsoft.Win32.SafeHandles;

namespace Manus.OwnedMarkerDiagnostic
{
    internal static partial class OwnedNoUiContainmentDraft
    {
        // One future fixed console image; one fixed child role. The caller may
        // never supply an executable, target, file, job, handle or argument.
        internal const string ImageName = "owned-role-wire-containment.exe";
        internal const string ChildRole = "--owned-no-ui-child";
        private const uint WaitObject0 = 0;
        private const uint WaitTimeout = 258;
        private const uint JobKillOnClose = 0x2000;
        private const uint JobActiveLimit = 0x0008;
        private const uint JobLimitFlags = JobKillOnClose | JobActiveLimit;
        private const uint StallExit = 0xB101;
        private const uint CleanupExit = 0xB102;
        private const int DeadlineMs = 8000;
        private const int CleanupMs = 2000;
        private const int ChildRefusalDelayMs = 20000;
        private const uint HandleInherit = 1;
        private const uint FileTypePipe = 3;
        private const int BrokenPipe = 109;

        [Flags]
        internal enum CleanupUnverified : uint
        {
            None=0, JobTermination=1, OriginalLaunch=2, ProcessWait=4,
            ThreadWait=8, JobAccounting=16, WatchdogJoin=32, HandleRelease=64
        }
        // A future bounded outer receipt may report this fixed mask only.
        // It must never print raw OS exceptions, path, PID or handle values.
        internal sealed class CleanupRefused : Exception
        {
            internal readonly CleanupUnverified Obligations;
            internal CleanupRefused(CleanupUnverified obligations) :
                base("owned-no-ui-cleanup-unverified") { Obligations = obligations; }
        }

        // Win64 only. Layouts and symbols require actual independent x64
        // compiler/ABI review before any future use.
        [StructLayout(LayoutKind.Sequential)]
        private struct FileTime { internal uint Low, High; }
        [StructLayout(LayoutKind.Sequential)]
        private struct SecurityAttributes
        {
            internal uint Length;
            internal IntPtr SecurityDescriptor;
            internal int InheritHandle;
        }
        [StructLayout(LayoutKind.Sequential)]
        private struct JobBasicLimits
        {
            internal long PerProcessTime, PerJobTime;
            internal uint LimitFlags;
            internal UIntPtr MinimumWorkingSet, MaximumWorkingSet;
            internal uint ActiveProcessLimit;
            internal UIntPtr Affinity;
            internal uint PriorityClass, SchedulingClass;
        }
        [StructLayout(LayoutKind.Sequential)]
        private struct IoCounters
        {
            internal ulong ReadOperations, WriteOperations, OtherOperations;
            internal ulong ReadBytes, WriteBytes, OtherBytes;
        }
        [StructLayout(LayoutKind.Sequential)]
        private struct JobExtendedLimits
        {
            internal JobBasicLimits Basic;
            internal IoCounters Io;
            internal UIntPtr ProcessMemory, JobMemory, PeakProcessMemory, PeakJobMemory;
        }
        [StructLayout(LayoutKind.Sequential)]
        private struct JobAccounting
        {
            internal long TotalUser, TotalKernel, PeriodUser, PeriodKernel;
            internal uint Faults, TotalProcesses, ActiveProcesses, TerminatedProcesses;
        }
        [StructLayout(LayoutKind.Sequential)]
        private struct StartupInfo
        {
            internal uint Size;
            internal IntPtr Reserved, Desktop, Title;
            internal uint X, Y, XSize, YSize, XChars, YChars, FillAttribute, Flags;
            internal ushort ShowWindow, Reserved2Bytes;
            internal IntPtr Reserved2, StdIn, StdOut, StdErr;
        }
        [StructLayout(LayoutKind.Sequential)]
        private struct StartupInfoEx
        {
            internal StartupInfo Info;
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
            [DllImport("kernel32.dll", EntryPoint="CreateJobObjectW", CharSet=CharSet.Unicode, ExactSpelling=true, SetLastError=true)]
            internal static extern SafeFileHandle CreateJobObject(IntPtr attributes, string name);
            [DllImport("kernel32.dll", SetLastError=true)]
            internal static extern bool SetInformationJobObject(SafeFileHandle job, int kind,
                ref JobExtendedLimits info, uint length);
            [DllImport("kernel32.dll", EntryPoint="QueryInformationJobObject", SetLastError=true)]
            internal static extern bool QueryLimits(SafeFileHandle job, int kind,
                out JobExtendedLimits info, uint length, out uint returned);
            [DllImport("kernel32.dll", EntryPoint="QueryInformationJobObject", SetLastError=true)]
            internal static extern bool QueryAccounting(SafeFileHandle job, int kind,
                out JobAccounting info, uint length, out uint returned);
            [DllImport("kernel32.dll", SetLastError=true)]
            internal static extern bool IsProcessInJob(SafeFileHandle process, SafeFileHandle job, out bool result);
            [DllImport("kernel32.dll", EntryPoint="IsProcessInJob", SetLastError=true)]
            internal static extern bool IsSelfInAnyJob(IntPtr process, IntPtr jobNull, out bool result);
            [DllImport("kernel32.dll", SetLastError=true)]
            internal static extern bool TerminateJobObject(SafeFileHandle job, uint exitCode);
            [DllImport("kernel32.dll", SetLastError=true)]
            internal static extern bool CreatePipe(out IntPtr read, out IntPtr write,
                ref SecurityAttributes attributes, uint size);
            [DllImport("kernel32.dll", SetLastError=true)]
            internal static extern bool SetHandleInformation(SafeFileHandle handle, uint mask, uint flags);
            [DllImport("kernel32.dll", SetLastError=true)]
            internal static extern bool GetHandleInformation(SafeFileHandle handle, out uint flags);
            [DllImport("kernel32.dll", SetLastError=true)]
            internal static extern uint GetFileType(SafeFileHandle handle);
            [DllImport("kernel32.dll", SetLastError=true)]
            internal static extern bool ReadFile(SafeFileHandle file, [Out] byte[] buffer, uint count,
                out uint read, IntPtr overlapped);
            [DllImport("kernel32.dll", SetLastError=true)]
            internal static extern bool WriteFile(SafeFileHandle file, [In] byte[] buffer, uint count,
                out uint written, IntPtr overlapped);
            [DllImport("kernel32.dll", SetLastError=true)]
            internal static extern bool InitializeProcThreadAttributeList(IntPtr list, uint count,
                uint flags, ref UIntPtr size);
            [DllImport("kernel32.dll", SetLastError=true)]
            internal static extern bool UpdateProcThreadAttribute(IntPtr list, uint flags,
                UIntPtr attribute, IntPtr values, UIntPtr size, IntPtr previous, IntPtr returned);
            [DllImport("kernel32.dll")]
            internal static extern void DeleteProcThreadAttributeList(IntPtr list);
            [DllImport("kernel32.dll", EntryPoint="CreateProcessW", CharSet=CharSet.Unicode, ExactSpelling=true, SetLastError=true)]
            internal static extern bool CreateProcess(string application, StringBuilder command,
                IntPtr processAttributes, IntPtr threadAttributes, bool inheritHandles, uint flags,
                IntPtr environment, string currentDirectory, ref StartupInfoEx startup, out ProcessInfo info);
            [DllImport("kernel32.dll", SetLastError=true)]
            internal static extern uint ResumeThread(SafeFileHandle thread);
            [DllImport("kernel32.dll", SetLastError=true)]
            internal static extern uint WaitForSingleObject(SafeFileHandle handle, uint milliseconds);
            [DllImport("kernel32.dll", SetLastError=true)]
            internal static extern uint GetProcessId(SafeFileHandle process);
            [DllImport("kernel32.dll", SetLastError=true)]
            internal static extern uint GetThreadId(SafeFileHandle thread);
            [DllImport("kernel32.dll", SetLastError=true)]
            internal static extern uint GetProcessIdOfThread(SafeFileHandle thread);
            [DllImport("kernel32.dll", SetLastError=true)]
            internal static extern bool GetProcessTimes(SafeFileHandle process, out FileTime created,
                out FileTime exited, out FileTime kernel, out FileTime user);
            [DllImport("kernel32.dll", EntryPoint="GetProcessTimes", SetLastError=true)]
            internal static extern bool GetOwnProcessTimes(IntPtr process, out FileTime created,
                out FileTime exited, out FileTime kernel, out FileTime user);
            [DllImport("kernel32.dll")]
            internal static extern IntPtr GetCurrentProcess();
            [DllImport("kernel32.dll")]
            internal static extern uint GetCurrentProcessId();
            [DllImport("kernel32.dll")]
            internal static extern uint GetCurrentThreadId();
            [DllImport("kernel32.dll", SetLastError=true)]
            internal static extern bool GetExitCodeProcess(SafeFileHandle process, out uint code);
            [DllImport("kernel32.dll", EntryPoint="QueryFullProcessImageNameW", CharSet=CharSet.Unicode, ExactSpelling=true, SetLastError=true)]
            internal static extern bool QueryFullProcessImageName(SafeFileHandle process, uint flags,
                StringBuilder path, ref uint size);
            [DllImport("kernel32.dll", EntryPoint="GetModuleFileNameW", CharSet=CharSet.Unicode, ExactSpelling=true, SetLastError=true)]
            internal static extern uint GetModuleFileName(IntPtr module, StringBuilder path, uint size);
            [DllImport("kernel32.dll", EntryPoint="GetWindowsDirectoryW", CharSet=CharSet.Unicode, ExactSpelling=true, SetLastError=true)]
            internal static extern uint GetWindowsDirectory(StringBuilder path, uint size);
            [DllImport("kernel32.dll", SetLastError=true)]
            internal static extern IntPtr GetStdHandle(int index);
        }

        private static void Need(bool value)
        {
            if (!value) throw new InvalidOperationException("owned-no-ui-refused");
        }
        private static bool Valid(SafeFileHandle handle)
        {
            return handle != null && !handle.IsInvalid && !handle.IsClosed;
        }
        private static void Close(ref SafeFileHandle handle)
        {
            SafeFileHandle prior = handle; handle = null;
            if (prior != null) prior.Dispose();
        }
        private static void TryClose(ref SafeFileHandle handle, ref CleanupUnverified obligations)
        {
            try { Close(ref handle); }
            catch (Exception) { obligations |= CleanupUnverified.HandleRelease; }
        }
        private static ulong Birth(FileTime t) { return ((ulong)t.High << 32) | t.Low; }

        private static void ValidateLayouts()
        {
            Need(IntPtr.Size == 8 && Marshal.SizeOf(typeof(FileTime)) == 8
                && Marshal.SizeOf(typeof(SecurityAttributes)) == 24
                && Marshal.SizeOf(typeof(JobBasicLimits)) == 64
                && Marshal.SizeOf(typeof(JobExtendedLimits)) == 144
                && Marshal.SizeOf(typeof(JobAccounting)) == 48
                && Marshal.SizeOf(typeof(StartupInfo)) == 104
                && Marshal.SizeOf(typeof(StartupInfoEx)) == 112
                && Marshal.SizeOf(typeof(ProcessInfo)) == 24);
        }
        private static string OwnImagePath()
        {
            var buffer = new StringBuilder(32768);
            uint n = Native.GetModuleFileName(IntPtr.Zero, buffer, (uint)buffer.Capacity);
            Need(n > 0 && n < buffer.Capacity && n == buffer.Length);
            string path = buffer.ToString();
            Need(Path.IsPathRooted(path) && String.Equals(Path.GetFullPath(path), path, StringComparison.OrdinalIgnoreCase)
                && String.Equals(Path.GetFileName(path), ImageName, StringComparison.Ordinal)
                && !path.Contains("\"") && !path.Contains("\0"));
            // This is validation of our own already loaded fixed image, not
            // discovery of arbitrary files. Hosted wrapper separately verifies
            // fresh private output, compiler receipts and exact file digest.
            for (string at = path; at != null; at = Path.GetDirectoryName(at))
                Need((File.GetAttributes(at) & FileAttributes.ReparsePoint) == 0);
            return path;
        }
        private static FileStream HoldOwnImage(string path)
        {
            var file = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.Read);
            try { Need(file.Length > 0 && file.Length <= 16 * 1024 * 1024); return file; }
            catch { file.Dispose(); throw; }
        }
        private static byte[] OwnBuildStamp(FileStream file)
        {
            file.Position = 0;
            using (var sha = SHA256.Create())
            {
                byte[] bytes = sha.ComputeHash(file);
                Need(OwnedRoleWire.NonzeroBytes(bytes, OwnedRoleWire.BuildStampBytes));
                return bytes;
            }
        }
        private static OwnWireIdentity OwnIdentity()
        {
            FileTime created, exited, kernel, user;
            Need(Native.GetOwnProcessTimes(Native.GetCurrentProcess(), out created, out exited, out kernel, out user));
            var own = new OwnWireIdentity(Native.GetCurrentProcessId(), Native.GetCurrentThreadId(), Birth(created));
            Need(own.Valid); return own;
        }
        private static OwnWireIdentity OriginalChildIdentity(SafeFileHandle process, SafeFileHandle thread)
        {
            Need(Valid(process) && Valid(thread));
            FileTime created, exited, kernel, user;
            uint pid = Native.GetProcessId(process), tid = Native.GetThreadId(thread);
            Need(pid != 0 && tid != 0 && Native.GetProcessIdOfThread(thread) == pid);
            Need(Native.GetProcessTimes(process, out created, out exited, out kernel, out user));
            var child = new OwnWireIdentity(pid, tid, Birth(created)); Need(child.Valid);
            return child;
        }
        private static bool ExpectedImage(SafeFileHandle process, string ownPath)
        {
            var buffer = new StringBuilder(32768);
            uint length = (uint)buffer.Capacity;
            return Native.QueryFullProcessImageName(process, 0, buffer, ref length)
                && length > 0 && length == buffer.Length
                && String.Equals(buffer.ToString(), ownPath, StringComparison.OrdinalIgnoreCase);
        }
        private static SafeFileHandle CreateOwnJob(CountTrace trace)
        {
            var job = Native.CreateJobObject(IntPtr.Zero, null);
            try
            {
                Need(Valid(job));
                uint flags; Need(Native.GetHandleInformation(job, out flags) && (flags & HandleInherit) == 0);
                var limits = new JobExtendedLimits();
                limits.Basic.LimitFlags = JobLimitFlags;
                limits.Basic.ActiveProcessLimit = 1;
                Need(Native.SetInformationJobObject(job, 9, ref limits, (uint)Marshal.SizeOf(limits)));
                JobExtendedLimits confirmed; uint returned;
                Need(Native.QueryLimits(job, 9, out confirmed, (uint)Marshal.SizeOf(limits), out returned)
                    && returned == Marshal.SizeOf(limits) && confirmed.Basic.LimitFlags == JobLimitFlags
                    && confirmed.Basic.ActiveProcessLimit == 1);
                JobCounts(job, 0, 0, trace, 0);
                return job;
            }
            catch { if (job != null) job.Dispose(); throw; }
        }
        // Diagnostic-only scalar trace of the SAME already-required query.
        // No output fields read on false/throw or wrong size; no raw OS error,
        // process identity, handle, path, timing, or bytes. Acceptance unchanged.
        private sealed class CountTrace
        {
            internal byte Stage, Launch, ReceiptStep;
            internal readonly ushort[] Rows = new ushort[4];
            internal byte Packed { get { return (byte)(Stage | (Launch << 4)); } }
        }
        private sealed class PairTrace
        {
            internal readonly CountTrace Normal = new CountTrace();
            internal readonly CountTrace Stall = new CountTrace();
        }
        private static ushort CountField(uint value) { return (ushort)Math.Min(17u, value); }
        private static bool ObserveAccounting(SafeFileHandle job, CountTrace trace, int row, out JobAccounting info)
        {
            uint returned;
            trace.Rows[row] = 2; // exception unless the same call actually returns
            bool ok = Native.QueryAccounting(job, 1, out info, (uint)Marshal.SizeOf(typeof(JobAccounting)), out returned);
            if (!ok) { trace.Rows[row] = 1; return false; }
            if (returned != Marshal.SizeOf(typeof(JobAccounting)))
            {
                trace.Rows[row] = (ushort)(returned == 0 ? 3 : returned < 48 ? 4 : returned <= 128 ? 5 : 6);
                return false;
            }
            trace.Rows[row] = (ushort)(0x8000 | CountField(info.TotalProcesses)
                | (CountField(info.ActiveProcesses) << 5) | (CountField(info.TerminatedProcesses) << 10));
            return true;
        }
        private static void JobCounts(SafeFileHandle job, uint total, uint active, CountTrace trace, int row)
        {
            JobAccounting info;
            Need(ObserveAccounting(job, trace, row, out info)
                && info.TotalProcesses == total && info.ActiveProcesses == active);
        }
        private static void Pipe(out SafeFileHandle read, out SafeFileHandle write, bool childReads)
        {
            read = null; write = null;
            var sa = new SecurityAttributes { Length = (uint)Marshal.SizeOf(typeof(SecurityAttributes)), InheritHandle = 1 };
            // The API documents indeterminate out values on failure. Use
            // non-owning raw locals, and never inspect, wrap, close or use
            // either returned numeric value unless the call actually succeeds.
            IntPtr rawRead, rawWrite;
            bool created;
            try { created = Native.CreatePipe(out rawRead, out rawWrite, ref sa, 4096); }
            catch (Exception) { throw new CleanupRefused(CleanupUnverified.HandleRelease); }
            if (!created) throw new CleanupRefused(CleanupUnverified.HandleRelease);
            if (rawRead.ToInt64() <= 0 || rawWrite.ToInt64() <= 0 || rawRead == rawWrite)
                throw new CleanupRefused(CleanupUnverified.HandleRelease);
            try
            {
                read = new SafeFileHandle(rawRead, true); write = new SafeFileHandle(rawWrite, true);
                Need(Valid(read) && Valid(write));
                SafeFileHandle parentEnd = childReads ? write : read, childEnd = childReads ? read : write;
                Need(Native.SetHandleInformation(parentEnd, HandleInherit, 0));
                uint pf, cf;
                Need(Native.GetHandleInformation(parentEnd, out pf) && Native.GetHandleInformation(childEnd, out cf)
                    && (pf & HandleInherit) == 0 && (cf & HandleInherit) == HandleInherit);
                Need(Native.GetFileType(read) == FileTypePipe && Native.GetFileType(write) == FileTypePipe);
            }
            catch
            {
                // Only the successfully returned and adopted exact holders
                // can be released. An unadopted/malformed receipt is typed
                // uncertainty; the independent outer host owns final teardown.
                CleanupUnverified unverified = read == null || write == null
                    ? CleanupUnverified.HandleRelease : CleanupUnverified.None;
                TryClose(ref read, ref unverified); TryClose(ref write, ref unverified);
                if (unverified != CleanupUnverified.None) throw new CleanupRefused(unverified);
                throw;
            }
        }
        private static IntPtr FixedEnvironment()
        {
            var buffer = new StringBuilder(32768);
            uint n = Native.GetWindowsDirectory(buffer, (uint)buffer.Capacity);
            Need(n > 0 && n < buffer.Capacity && n == buffer.Length);
            string win = buffer.ToString();
            Need(Path.IsPathRooted(win) && !win.Contains("\0") && !win.Contains("="));
            // Do not forward the supervisor's inherited environment.
            return Marshal.StringToHGlobalUni("SystemRoot=" + win + "\0WINDIR=" + win + "\0\0");
        }
        private static ProcessInfo LaunchSuspendedOwned(string ownPath, SafeFileHandle job,
            SafeFileHandle childInput, SafeFileHandle childOutput)
        {
            // Private method called only with OwnImagePath and the two exact
            // child ends just created. No public/flexible launcher.
            Need(Valid(job) && Valid(childInput) && Valid(childOutput)
                && childInput.DangerousGetHandle() != childOutput.DangerousGetHandle());
            IntPtr list = IntPtr.Zero, jobs = IntPtr.Zero, handles = IntPtr.Zero, env = IntPtr.Zero;
            bool initialized = false;
            try
            {
                UIntPtr size = UIntPtr.Zero;
                Need(!Native.InitializeProcThreadAttributeList(IntPtr.Zero, 2, 0, ref size)
                    && Marshal.GetLastWin32Error() == 122 && size.ToUInt64() > 0 && size.ToUInt64() <= 65536);
                list = Marshal.AllocHGlobal((int)size.ToUInt64());
                Need(Native.InitializeProcThreadAttributeList(list, 2, 0, ref size)); initialized = true;
                jobs = Marshal.AllocHGlobal(IntPtr.Size);
                handles = Marshal.AllocHGlobal(2 * IntPtr.Size);
                Marshal.WriteIntPtr(jobs, job.DangerousGetHandle());
                Marshal.WriteIntPtr(handles, 0, childInput.DangerousGetHandle());
                Marshal.WriteIntPtr(handles, IntPtr.Size, childOutput.DangerousGetHandle());
                // Exact creation-time JOB_LIST and HANDLE_LIST; no later
                // assignment fallback, parent-process override, or breakaway.
                Need(Native.UpdateProcThreadAttribute(list, 0, new UIntPtr(0x0002000Du),
                    jobs, new UIntPtr((uint)IntPtr.Size), IntPtr.Zero, IntPtr.Zero));
                Need(Native.UpdateProcThreadAttribute(list, 0, new UIntPtr(0x00020002u),
                    handles, new UIntPtr((uint)(2 * IntPtr.Size)), IntPtr.Zero, IntPtr.Zero));
                var startup = new StartupInfoEx();
                startup.Info.Size = (uint)Marshal.SizeOf(typeof(StartupInfoEx));
                startup.Info.Flags = 0x00000100u; // STARTF_USESTDHANDLES
                startup.Info.StdIn = childInput.DangerousGetHandle();
                startup.Info.StdOut = childOutput.DangerousGetHandle();
                startup.Info.StdErr = childOutput.DangerousGetHandle(); // one bounded reply channel
                startup.Attributes = list;
                env = FixedEnvironment();
                var command = new StringBuilder("\"" + ownPath + "\" " + ChildRole);
                ProcessInfo pi;
                // CREATE_SUSPENDED | EXTENDED_STARTUPINFO_PRESENT |
                // CREATE_NO_WINDOW | CREATE_UNICODE_ENVIRONMENT.
                Need(Native.CreateProcess(ownPath, command, IntPtr.Zero, IntPtr.Zero, true,
                    0x00000004u | 0x00080000u | 0x08000000u | 0x00000400u,
                    env, Path.GetDirectoryName(ownPath), ref startup, out pi));
                return pi;
            }
            finally
            {
                if (initialized) Native.DeleteProcThreadAttributeList(list);
                if (list != IntPtr.Zero) Marshal.FreeHGlobal(list);
                if (jobs != IntPtr.Zero) Marshal.FreeHGlobal(jobs);
                if (handles != IntPtr.Zero) Marshal.FreeHGlobal(handles);
                if (env != IntPtr.Zero) Marshal.FreeHGlobal(env);
                GC.KeepAlive(job); GC.KeepAlive(childInput); GC.KeepAlive(childOutput);
            }
        }
        private static byte[] ClosedRecord(SafeFileHandle pipe, int expected, CountTrace receiptTrace = null)
        {
            // Diagnostic state only; the original full read+EOF predicate is unchanged.
            if (receiptTrace != null) receiptTrace.ReceiptStep = 1;
            Need(expected == OwnedRoleWire.CommandBytes || expected == OwnedRoleWire.ResultBytes);
            byte[] output = new byte[expected], buffer = new byte[expected + 1];
            int used = 0;
            while (used <= expected)
            {
                if (receiptTrace != null) receiptTrace.ReceiptStep = (byte)(used == expected ? 2 : 1);
                uint count, maximum = (uint)(expected + 1 - used);
                bool ok = Native.ReadFile(pipe, buffer, maximum, out count, IntPtr.Zero);
                if (!ok)
                {
                    Need(Marshal.GetLastWin32Error() == BrokenPipe && count == 0 && used == expected);
                    Array.Clear(buffer, 0, buffer.Length);
                    return output;
                }
                Need(count > 0 && count <= maximum && used + count <= expected);
                Buffer.BlockCopy(buffer, 0, output, used, (int)count);
                used += (int)count;
            }
            throw new InvalidOperationException("owned-record-refused");
        }
        // In the deliberate-stall case only, separate the fixed body from
        // channel closure. A correctly authenticated body is provisional:
        // the actual watchdog expiry, original termination/accounting, and
        // strict terminal EOF on this same retained pipe are still mandatory.
        private static byte[] ReadFixedStallReadyBody(SafeFileHandle pipe)
        {
            int expected = OwnedRoleWire.ResultBytes;
            byte[] output = new byte[expected], buffer = new byte[expected];
            int used = 0;
            bool complete = false;
            try
            {
                while (used < expected)
                {
                    uint count, maximum = (uint)(expected - used);
                    bool ok = Native.ReadFile(pipe, buffer, maximum, out count, IntPtr.Zero);
                    Need(ok && count > 0 && count <= maximum && used + count <= expected);
                    Buffer.BlockCopy(buffer, 0, output, used, (int)count);
                    used += (int)count;
                }
                Need(used == expected);
                complete = true;
                return output;
            }
            finally
            {
                Array.Clear(buffer, 0, buffer.Length);
                if (!complete) Array.Clear(output, 0, output.Length);
            }
        }

        // This is the exact original EOF predicate on the SAME retained read
        // handle, but evaluated only after confirmed owned stall termination.
        // Any trailing byte, zero-length successful read, other error, or
        // blocked pipe cannot certify success. The independent outer/host
        // watchdog remains the hard bound on an unresponsive kernel call.
        private static void RequireFixedStallReadyEof(SafeFileHandle pipe)
        {
            byte[] extra = new byte[1];
            try
            {
                uint count;
                bool ok = Native.ReadFile(pipe, extra, 1, out count, IntPtr.Zero);
                Need(!ok && Marshal.GetLastWin32Error() == BrokenPipe && count == 0);
            }
            finally { Array.Clear(extra, 0, extra.Length); }
        }
        private static void WriteRecord(SafeFileHandle pipe, byte[] bytes, int expected)
        {
            Need((expected == OwnedRoleWire.CommandBytes || expected == OwnedRoleWire.ResultBytes)
                && bytes != null && bytes.Length == expected);
            uint written;
            Need(Native.WriteFile(pipe, bytes, (uint)bytes.Length, out written, IntPtr.Zero) && written == bytes.Length);
        }
        private static byte[] Nonce(int length)
        {
            var bytes = new byte[length];
            using (var rng = RandomNumberGenerator.Create()) rng.GetBytes(bytes);
            Need(OwnedRoleWire.NonzeroBytes(bytes, length)); return bytes;
        }
        private static byte[] Slice(byte[] source, int start, int length)
        {
            var copy = new byte[length]; Buffer.BlockCopy(source, start, copy, 0, length); return copy;
        }

        // A separate background watchdog starts before creating the child.
        // The independent hosted outer watchdog remains required because a
        // blocked kernel call or supervisor crash cannot certify cleanup.
        private sealed class OwnDeadline
        {
            private readonly SafeFileHandle job;
            private readonly Stopwatch clock;
            private readonly ManualResetEvent stop = new ManualResetEvent(false);
            private readonly Thread thread;
            private int fired, killed;
            private bool joined;
            internal OwnDeadline(SafeFileHandle ownedJob, Stopwatch started)
            {
                job = ownedJob; clock = started;
                thread = new Thread(Watch) { IsBackground = true };
                try { thread.Start(); }
                catch { stop.Dispose(); throw; }
            }
            private void Watch()
            {
                try
                {
                    while (clock.ElapsedMilliseconds < DeadlineMs)
                    {
                        int remaining = (int)Math.Min(100L, DeadlineMs - clock.ElapsedMilliseconds);
                        if (remaining > 0 && stop.WaitOne(remaining)) return;
                    }
                    if (stop.WaitOne(0)) return;
                    Interlocked.Exchange(ref fired, 1);
                    if (Native.TerminateJobObject(job, StallExit)) Interlocked.Exchange(ref killed, 1);
                }
                catch (Exception) { /* no success from missing actual termination */ }
            }
            internal bool Fired { get { return Thread.VolatileRead(ref fired) != 0; } }
            internal bool Killed { get { return Thread.VolatileRead(ref killed) != 0; } }
            internal bool StopAndJoin()
            {
                // This method is called only by the owning supervisor thread.
                // Retrying cleanup after an exceptional path must not touch
                // an already disposed stop event.
                if (joined) return true;
                stop.Set();
                joined = thread.Join(CleanupMs);
                if (joined) stop.Dispose();
                return joined;
            }
        }

        // This method is for the future separately reviewed fixed child
        // entry point only. Private pipes supply data, not action authority.
        // Parent verifies actual held process/thread/job identity independently.
        internal static int RunFixedNoUiChild()
        {
            ValidateLayouts();
            bool inAnyJob;
            Need(Native.IsSelfInAnyJob(Native.GetCurrentProcess(), IntPtr.Zero, out inAnyJob) && inAnyJob);
            IntPtr inputValue = Native.GetStdHandle(-10), outputValue = Native.GetStdHandle(-11);
            Need(outputValue == Native.GetStdHandle(-12) && inputValue != outputValue);
            using (var input = new SafeFileHandle(inputValue, true))
            using (var output = new SafeFileHandle(outputValue, true))
            using (var file = HoldOwnImage(OwnImagePath()))
            {
                Need(Valid(input) && Valid(output) && Native.GetFileType(input) == FileTypePipe
                    && Native.GetFileType(output) == FileTypePipe);
                byte[] bytes = ClosedRecord(input, OwnedRoleWire.CommandBytes);
                input.Dispose();
                OwnCommandObservation command;
                Need(OwnedRoleWire.TryReadCommand(bytes, out command) && command != null
                    && command.Role == OwnedWireRole.NoUiChild);
                byte[] run = Slice(bytes, 16, OwnedRoleWire.RunNonceBytes);
                byte[] ready = Slice(bytes, 32, OwnedRoleWire.SlotNonceBytes);
                byte[] build = OwnBuildStamp(file);
                // Parent fields are observed data received from the private
                // inherited pipe; never opened, signaled or dereferenced.
                Need(command.Matches(OwnedWireRole.NoUiChild, command.Scenario,
                    command.ParentPid, command.ParentBirth, run, ready, build));
                Array.Clear(bytes, 0, bytes.Length);
                byte[] observation;
                Need(OwnedRoleWire.TryEncodeResult(OwnedWireRole.NoUiChild, OwnedWireKind.NoUiReady, command.Scenario,
                    OwnedWireStatus.Ready, run, ready, build, OwnIdentity(), default(OwnWireIdentity), 0, 0, out observation));
                WriteRecord(output, observation, OwnedRoleWire.ResultBytes);
                output.Dispose(); Array.Clear(observation, 0, observation.Length);
                if (command.Scenario == OwnedWireScenario.NormalExit) return 0;
                Need(command.Scenario == OwnedWireScenario.DeliberateStall);
                // A bounded refusal fallback, never a success if watchdog
                // misses its earlier deadline. No infinite autonomous child.
                Thread.Sleep(ChildRefusalDelayMs); return 9;
            }
        }

        // No external arguments. This is still NOT an activated test.
        private static void VerifyFixedOwnedNoUiPair(PairTrace pair)
        {
            ValidateLayouts();
            VerifyScenario(OwnedWireScenario.NormalExit, pair.Normal);
            VerifyScenario(OwnedWireScenario.DeliberateStall, pair.Stall);
        }
        private static void VerifyScenario(OwnedWireScenario scenario, CountTrace trace)
        {
            trace.Stage = 1;
            Need(OwnedRoleWire.ValidScenario(scenario));
            var clock = Stopwatch.StartNew();
            string image = OwnImagePath();
            using (var file = HoldOwnImage(image))
            using (var job = CreateOwnJob(trace))
            {
                trace.Stage = 2;
                var own = OwnIdentity();
                byte[] build = OwnBuildStamp(file);
                byte[] run = Nonce(16), hello = Nonce(32), created = Nonce(32), ready = Nonce(32);
                byte[] final = scenario == OwnedWireScenario.NormalExit ? Nonce(32) : null;
                OwnedRoleObservationOrder order;
                Need(OwnedRoleObservationOrder.TryCreate(scenario, run, build, own, hello, created, ready, final, out order));
                SafeFileHandle inRead = null, inWrite = null, outRead = null, outWrite = null, process = null, thread = null;
                OwnDeadline watchdog = null;
                bool passed = false, launchAttempted = false, launchReturned = false;
                CleanupUnverified priorCleanup = CleanupUnverified.None;
                try
                {
                    trace.Stage = 3;
                    watchdog = new OwnDeadline(job, clock);
                    byte[] helloRecord;
                    Need(OwnedRoleWire.TryEncodeResult(OwnedWireRole.Supervisor, OwnedWireKind.SupervisorHello,
                        scenario, OwnedWireStatus.Ready, run, hello, build, own, default(OwnWireIdentity), 0, 0, out helloRecord)
                        && order.ObserveHello(helloRecord));
                    Pipe(out inRead, out inWrite, true);
                    Pipe(out outRead, out outWrite, false);
                    Need(!watchdog.Fired && clock.ElapsedMilliseconds < DeadlineMs);
                    trace.Stage = 4; trace.Launch = 1;
                    launchAttempted = true;
                    ProcessInfo pi = LaunchSuspendedOwned(image, job, inRead, outWrite);
                    launchReturned = true; trace.Launch = 2;
                    process = new SafeFileHandle(pi.Process, true);
                    thread = new SafeFileHandle(pi.Thread, true);
                    if (Valid(process) && Valid(thread)) trace.Launch = 3;
                    trace.Stage = 5;
                    // Parent never keeps the child endpoints after creation.
                    Close(ref inRead); Close(ref outWrite);
                    bool membership;
                    Need(Valid(process) && Valid(thread) && Native.IsProcessInJob(process, job, out membership)
                        && membership && ExpectedImage(process, image));
                    JobCounts(job, 1, 1, trace, 1);
                    Need(Native.WaitForSingleObject(process, 0) == WaitTimeout
                        && Native.WaitForSingleObject(thread, 0) == WaitTimeout);
                    OwnWireIdentity child = OriginalChildIdentity(process, thread);
                    Need(child.Pid == pi.Pid && child.Tid == pi.Tid && child.Pid != own.Pid);
                    ulong processValue = (ulong)process.DangerousGetHandle().ToInt64();
                    ulong threadValue = (ulong)thread.DangerousGetHandle().ToInt64();
                    byte[] createdRecord;
                    Need(OwnedRoleWire.TryEncodeResult(OwnedWireRole.Supervisor, OwnedWireKind.ChildCreated, scenario,
                        OwnedWireStatus.Suspended, run, created, build, own, child, processValue, threadValue, out createdRecord)
                        && order.ObserveCreated(createdRecord, child, processValue, threadValue));
                    // The numeric handle values are recorded observations of
                    // local original handles; never obtained from wire.
                    trace.Stage = 6;
                    byte[] command; OwnedCommandObservationSlot commandSlot = null;
                    Need(OwnedRoleWire.TryEncodeCommand(OwnedWireRole.NoUiChild, scenario,
                        run, ready, build, own.Pid, own.Birth, out command)
                        && OwnedCommandObservationSlot.TryCreate(OwnedWireRole.NoUiChild, scenario,
                            own.Pid, own.Birth, run, ready, build, out commandSlot)
                        && commandSlot.Observe(command));
                    WriteRecord(inWrite, command, OwnedRoleWire.CommandBytes);
                    Close(ref inWrite); commandSlot.Retire(); Array.Clear(command, 0, command.Length);
                    Need(!watchdog.Fired && clock.ElapsedMilliseconds < DeadlineMs
                        && child.Same(OriginalChildIdentity(process, thread)) && ExpectedImage(process, image)
                        && Native.IsProcessInJob(process, job, out membership) && membership
                        && Native.ResumeThread(thread) == 1);
                    trace.Stage = 7; trace.ReceiptStep = 1;
                    bool stall = scenario == OwnedWireScenario.DeliberateStall;
                    // NormalExit retains the exact full-record and EOF read,
                    // close and original ordered checks. Stall retains the
                    // original endpoint until its separately required EOF.
                    byte[] readyRecord = stall
                        ? ReadFixedStallReadyBody(outRead)
                        : ClosedRecord(outRead, OwnedRoleWire.ResultBytes, trace);
                    if (!stall)
                    {
                        trace.ReceiptStep = 3;
                        Close(ref outRead);
                    }
                    trace.ReceiptStep = 4; Need(!watchdog.Fired);
                    trace.ReceiptStep = 5; Need(clock.ElapsedMilliseconds < DeadlineMs);
                    trace.ReceiptStep = 6; Need(order.ObserveReady(readyRecord));
                    if (stall)
                    {
                        // No readiness inferred after expiry: authenticate
                        // the exact complete body entirely before the same
                        // original 8-second deadline. EOF is still owed.
                        trace.ReceiptStep = 4; Need(!watchdog.Fired);
                        trace.ReceiptStep = 5; Need(clock.ElapsedMilliseconds < DeadlineMs);
                    }
                    trace.ReceiptStep = 7; Array.Clear(readyRecord, 0, readyRecord.Length);
                    trace.ReceiptStep = 0; trace.Stage = 8;
                    if (stall)
                    {
                        // Still the exact originally held process and primary
                        // thread, provably live before waiting for expiry.
                        Need(Native.WaitForSingleObject(process, 0) == WaitTimeout
                            && Native.WaitForSingleObject(thread, 0) == WaitTimeout
                            && child.Same(OriginalChildIdentity(process, thread)));
                        Need(!watchdog.Fired && clock.ElapsedMilliseconds < DeadlineMs);
                    }
                    long remaining = DeadlineMs - clock.ElapsedMilliseconds;
                    Need(remaining > 0);
                    uint wait = scenario == OwnedWireScenario.NormalExit ? (uint)remaining : (uint)(remaining + CleanupMs);
                    Need(Native.WaitForSingleObject(process, wait) == WaitObject0
                        && Native.WaitForSingleObject(thread, 0) == WaitObject0
                        && child.Same(OriginalChildIdentity(process, thread)));
                    uint exit; Need(Native.GetExitCodeProcess(process, out exit));
                    trace.Stage = 9;
                    JobCounts(job, 1, 0, trace, 2);
                    trace.Stage = 10;
                    if (scenario == OwnedWireScenario.NormalExit)
                    {
                        Need(exit == 0 && !watchdog.Fired && clock.ElapsedMilliseconds < DeadlineMs);
                        byte[] finalRecord;
                        Need(OwnedRoleWire.TryEncodeResult(OwnedWireRole.Supervisor, OwnedWireKind.SupervisorFinal,
                            scenario, OwnedWireStatus.Completed, run, final, build, own, default(OwnWireIdentity), 0, 0, out finalRecord)
                            && order.ObserveFinal(finalRecord) && order.Phase == OwnObservationPhase.AllExpectedRecordsObserved);
                        Array.Clear(finalRecord, 0, finalRecord.Length);
                    }
                    else
                    {
                        Need(exit == StallExit && clock.ElapsedMilliseconds >= DeadlineMs
                            && order.Phase == OwnObservationPhase.AwaitExternalExpiry);
                        // The timer's actual termination call may return just
                        // after the child signals. Join before accepting it.
                    }
                    Need(watchdog.StopAndJoin());
                    bool expired = watchdog.Fired, terminated = watchdog.Killed; watchdog = null;
                    Need(scenario == OwnedWireScenario.NormalExit ? !expired && !terminated && clock.ElapsedMilliseconds < DeadlineMs
                        : expired && terminated);
                    if (stall)
                    {
                        // Original process/thread signal and identity, actual
                        // expiry exit, exact accounting and watchdog join
                        // above are mandatory before terminal EOF can be
                        // considered. No success on extra/trailing bytes.
                        // The original per-case deadline+cleanup budget is
                        // also required before and after this final read.
                        Need(clock.ElapsedMilliseconds < DeadlineMs + CleanupMs);
                        RequireFixedStallReadyEof(outRead);
                        Close(ref outRead);
                        Need(clock.ElapsedMilliseconds < DeadlineMs + CleanupMs);
                    }
                    order.Retire();
                    Need(OwnedRoleWire.Equal(OwnBuildStamp(file), build));
                    if (stall) Need(clock.ElapsedMilliseconds < DeadlineMs + CleanupMs);
                    passed = true; trace.Stage = 11;
                }
                catch (CleanupRefused refusal)
                {
                    priorCleanup = refusal.Obligations; throw;
                }
                finally
                {
                    // Inner cleanup is explicitly checked even on refusal.
                    // Its own timer might have terminated an empty job while
                    // CreateProcessW was in flight. Never certify containment
                    // or cleanup from timer state, or an unreturned launch.
                    // The independently retained outer job is still required.
                    CleanupUnverified unverified = priorCleanup;
                    if (watchdog != null)
                    {
                        try { if (!watchdog.StopAndJoin()) unverified |= CleanupUnverified.WatchdogJoin; }
                        catch (Exception) { unverified |= CleanupUnverified.WatchdogJoin; }
                    }
                    if (!passed)
                    {
                        try { if (!Native.TerminateJobObject(job, CleanupExit)) unverified |= CleanupUnverified.JobTermination; }
                        catch (Exception) { unverified |= CleanupUnverified.JobTermination; }
                        if (launchAttempted && (!launchReturned || !Valid(process) || !Valid(thread)))
                            unverified |= CleanupUnverified.OriginalLaunch;
                        if (Valid(process))
                        {
                            try { if (Native.WaitForSingleObject(process, CleanupMs) != WaitObject0) unverified |= CleanupUnverified.ProcessWait; }
                            catch (Exception) { unverified |= CleanupUnverified.ProcessWait; }
                        }
                        if (Valid(thread))
                        {
                            try { if (Native.WaitForSingleObject(thread, CleanupMs) != WaitObject0) unverified |= CleanupUnverified.ThreadWait; }
                            catch (Exception) { unverified |= CleanupUnverified.ThreadWait; }
                        }
                        // A returned launch must leave total=1, active=0;
                        // no attempted launch must be total=0, active=0.
                        // For an unreturned attempt, even successfully
                        // reading an empty job cannot certify no child.
                        if (!launchAttempted || launchReturned)
                        {
                            try { JobCounts(job, launchReturned ? 1u : 0u, 0, trace, 3); }
                            catch (Exception) { unverified |= CleanupUnverified.JobAccounting; }
                        }
                        else unverified |= CleanupUnverified.JobAccounting;
                    }
                    TryClose(ref inRead, ref unverified); TryClose(ref inWrite, ref unverified);
                    TryClose(ref outRead, ref unverified); TryClose(ref outWrite, ref unverified);
                    TryClose(ref thread, ref unverified); TryClose(ref process, ref unverified);
                    order.Retire();
                    // Any unverified obligation is a closed typed refusal.
                    // Even a zero mask on a failed case cannot yield PASS:
                    // the original scenario failure propagates. A release
                    // attempt is not independent OS closure proof.
                    if (unverified != CleanupUnverified.None) throw new CleanupRefused(unverified);
                }
            }
        }
    }
}
