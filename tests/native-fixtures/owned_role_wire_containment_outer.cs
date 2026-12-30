// PROPOSED INERT OUTER/SUPERVISOR SOURCE. Do not compile or execute.
// Only the fixed same-image no-UI diagnostic, not application/product code.
// A later independently reviewed hosted harness owns the external timeout,
// exact trusted compiler, source/image provenance and disposable host.
// No generic launcher, user path, arbitrary roles, OS windows, capture,
// input, PID reopening, process enumeration, network or external service.
using System;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using Microsoft.Win32.SafeHandles;

namespace Manus.OwnedMarkerDiagnostic
{
    internal static partial class OwnedNoUiContainmentDraft
    {
        private const string SupervisorRole = "--owned-no-ui-supervisor";
        private const int OuterDeadlineMs = 30000;
        private const uint OuterExpiredExit = 0xB201;
        private const uint OuterCleanupExit = 0xB202;
        private const int SupervisorGeneralExit = 7;
        private const int SupervisorCleanupExit = 8;

        // Outer binary record is an independent exact closed protocol, not
        // an extension of the pure role's normal/stall receipt wire. The
        // fixed supervisor alone produces this record on its private pipe.
        // No raw PID, nonce, handle, path or exception appears on public stdout.
        private enum SupervisorStatus : ushort { Complete = 1, Refused = 2, CleanupUnverified = 3 }
        private enum OuterStatus { Complete, Refused, InnerCleanupUnverified, OuterCleanupUnverified }
        private sealed class OuterResult
        {
            internal readonly OuterStatus Status;
            internal readonly uint Mask;
            private OuterResult(OuterStatus status, uint mask) { Status = status; Mask = mask; }
            internal static OuterResult Fixed(OuterStatus status, uint mask)
            {
                Need((status == OuterStatus.Complete || status == OuterStatus.Refused) && mask == 0 ||
                    (status == OuterStatus.InnerCleanupUnverified || status == OuterStatus.OuterCleanupUnverified)
                        && ValidCleanupMask(mask));
                return new OuterResult(status, mask);
            }
        }
        private static readonly byte[] OuterMagic = { 77, 78, 87, 71, 67, 45, 79, 49 }; // MNWGC-O1
        private static bool ValidCleanupMask(uint mask) { return mask != 0 && (mask & ~127u) == 0; }
        private static void PutOuter16(byte[] b, int at, ushort v)
        {
            b[at] = (byte)v; b[at+1] = (byte)(v >> 8);
        }
        private static void PutOuter32(byte[] b, int at, uint v)
        {
            for (int i=0; i<4; ++i) b[at+i] = (byte)(v >> (8*i));
        }
        private static void PutOuter64(byte[] b, int at, ulong v)
        {
            for (int i=0; i<8; ++i) b[at+i] = (byte)(v >> (8*i));
        }
        private static ushort ReadOuter16(byte[] b, int at)
        {
            return (ushort)(b[at] | b[at+1] << 8);
        }
        private static uint ReadOuter32(byte[] b, int at)
        {
            uint v=0;
            for (int i=0; i<4; ++i) v |= (uint)b[at+i] << (8*i);
            return v;
        }
        private static ulong ReadOuter64(byte[] b, int at)
        {
            ulong v=0;
            for (int i=0; i<8; ++i) v |= (ulong)b[at+i] << (8*i);
            return v;
        }
        private static bool ZeroOuter(byte[] b, int at, int count)
        {
            int bits=0;
            for (int i=0; i<count; ++i) bits |= b[at+i];
            return bits==0;
        }
        // Closed bounded diagnostic data only. Each trace is one packed
        // stage/launch byte plus four little-endian 16-bit query observations.
        // Successful supervisor receipts retain the original all-zero reserve.
        private sealed class OuterDiagnostic
        {
            internal readonly CountTrace Outer = new CountTrace();
            internal PairTrace Pair = new PairTrace();
            internal SupervisorStatus Status;
            internal byte ExitClass;
            internal uint Mask;
        }
        private static bool ValidCountWord(ushort value)
        {
            return value <= 6 || (value & 0x8000) != 0
                && (value & 31) <= 17 && ((value >> 5) & 31) <= 17 && ((value >> 10) & 31) <= 17;
        }
        private static void PutTrace(byte[] bytes, int at, CountTrace trace)
        {
            bytes[at] = trace.Packed;
            for (int i = 0; i < 4; ++i) PutOuter16(bytes, at+1+2*i, trace.Rows[i]);
        }
        private static bool ReadTrace(byte[] bytes, int at, CountTrace trace)
        {
            byte packed = bytes[at];
            byte phase = (byte)(packed & 15), launch = (byte)(packed >> 4);
            if (phase > 11 || launch > 3 || phase < 4 && launch != 0) return false;
            for (int i=0; i<4; ++i)
            {
                ushort word = ReadOuter16(bytes, at+1+2*i);
                if (!ValidCountWord(word) || phase == 0 && word != 0) return false;
                trace.Rows[i] = word;
            }
            trace.Stage = phase; trace.Launch = launch; return true;
        }
        // Only the existing private inner stage7 can emit a closed substep.
        // Complete, outer and every other phase carry zero. No raw errors or timing.
        private static bool ValidReceiptStep(CountTrace trace, byte step)
        {
            return trace.Stage==7 ? trace.Launch==3 && step>=1 && step<=7 : step==0;
        }
        private static byte PackReceiptSteps(PairTrace pair)
        {
            Need(ValidReceiptStep(pair.Normal,pair.Normal.ReceiptStep)
                && ValidReceiptStep(pair.Stall,pair.Stall.ReceiptStep));
            return (byte)(pair.Normal.ReceiptStep | pair.Stall.ReceiptStep << 4);
        }
        private static bool ReadReceiptSteps(byte packed, PairTrace pair)
        {
            byte normal=(byte)(packed&15),stall=(byte)(packed>>4);
            if (!ValidReceiptStep(pair.Normal,normal) || !ValidReceiptStep(pair.Stall,stall)) return false;
            pair.Normal.ReceiptStep=normal; pair.Stall.ReceiptStep=stall;
            return true;
        }
        private static byte[] PublicDiagnostic(OuterResult result, OuterDiagnostic diagnostic)
        {
            byte[] bytes = new byte[33];
            bytes[0] = 4; // exact public diagnostic revision
            bytes[1] = (byte)(result.Status == OuterStatus.Refused ? 1 :
                result.Status == OuterStatus.InnerCleanupUnverified ? 2 : 3);
            bytes[2] = (byte)result.Mask;
            bytes[3] = (byte)((byte)diagnostic.Status | (diagnostic.ExitClass << 4));
            bytes[4] = (byte)diagnostic.Mask;
            PutTrace(bytes, 5, diagnostic.Outer);
            PutTrace(bytes, 14, diagnostic.Pair.Normal);
            PutTrace(bytes, 23, diagnostic.Pair.Stall);
            bytes[32] = PackReceiptSteps(diagnostic.Pair);
            return bytes; // only bounded inner failure substeps
        }
        private static bool ValidSupervisorShape(SupervisorStatus status, uint mask, uint flags)
        {
            return status==SupervisorStatus.Complete && mask==0 && flags==3 ||
                status==SupervisorStatus.Refused && mask==0 && flags==0 ||
                status==SupervisorStatus.CleanupUnverified && ValidCleanupMask(mask) && flags==0;
        }
        private static byte[] MakeSupervisorReceipt(SupervisorStatus status, uint mask,
            byte[] run, byte[] slot, byte[] build, OwnWireIdentity producer, PairTrace pair = null)
        {
            uint flags = status==SupervisorStatus.Complete ? 3u : 0u;
            Need(ValidSupervisorShape(status, mask, flags) && producer.Valid
                && OwnedRoleWire.NonzeroBytes(run, OwnedRoleWire.RunNonceBytes)
                && OwnedRoleWire.NonzeroBytes(slot, OwnedRoleWire.SlotNonceBytes)
                && OwnedRoleWire.NonzeroBytes(build, OwnedRoleWire.BuildStampBytes));
            byte[] b = new byte[OwnedRoleWire.ResultBytes];
            Buffer.BlockCopy(OuterMagic, 0, b, 0, OuterMagic.Length);
            PutOuter16(b, 8, 1); PutOuter16(b, 10, (ushort)status); PutOuter32(b, 12, mask);
            Buffer.BlockCopy(run, 0, b, 16, OwnedRoleWire.RunNonceBytes);
            Buffer.BlockCopy(slot, 0, b, 32, OwnedRoleWire.SlotNonceBytes);
            Buffer.BlockCopy(build, 0, b, 64, OwnedRoleWire.BuildStampBytes);
            PutOuter32(b, 96, producer.Pid); PutOuter32(b, 100, producer.Tid);
            PutOuter64(b, 104, producer.Birth); PutOuter32(b, 112, flags);
            // Only failure records use this bounded reserved-area diagnostic.
            if (status != SupervisorStatus.Complete && pair != null)
            {
                PutTrace(b,116,pair.Normal); PutTrace(b,125,pair.Stall);
                b[134]=PackReceiptSteps(pair);
            }
            PutOuter32(b, 188, 1);
            return b;
        }
        private static bool ReadSupervisorReceipt(byte[] b, byte[] run, byte[] slot, byte[] build,
            OwnWireIdentity originalSupervisor, out SupervisorStatus status, out uint mask)
        {
            PairTrace ignored;
            return ReadSupervisorReceipt(b,run,slot,build,originalSupervisor,out status,out mask,out ignored);
        }
        private static bool ReadSupervisorReceipt(byte[] b, byte[] run, byte[] slot, byte[] build,
            OwnWireIdentity originalSupervisor, out SupervisorStatus status, out uint mask, out PairTrace pair)
        {
            status=0; mask=0; pair=new PairTrace();
            if (b==null || b.Length!=OwnedRoleWire.ResultBytes || !originalSupervisor.Valid
                || !OwnedRoleWire.NonzeroBytes(run, OwnedRoleWire.RunNonceBytes)
                || !OwnedRoleWire.NonzeroBytes(slot, OwnedRoleWire.SlotNonceBytes)
                || !OwnedRoleWire.NonzeroBytes(build, OwnedRoleWire.BuildStampBytes)) return false;
            int difference=0;
            for (int i=0; i<OuterMagic.Length; ++i) difference |= b[i]^OuterMagic[i];
            if (difference!=0 || ReadOuter16(b,8)!=1 || ReadOuter32(b,188)!=1 || !ZeroOuter(b,135,53)
                || !OwnedRoleWire.Equal(run, Slice(b,16,OwnedRoleWire.RunNonceBytes))
                || !OwnedRoleWire.Equal(slot, Slice(b,32,OwnedRoleWire.SlotNonceBytes))
                || !OwnedRoleWire.Equal(build, Slice(b,64,OwnedRoleWire.BuildStampBytes))) return false;
            var who=new OwnWireIdentity(ReadOuter32(b,96),ReadOuter32(b,100),ReadOuter64(b,104));
            var closed=(SupervisorStatus)ReadOuter16(b,10);
            uint observedMask=ReadOuter32(b,12),flags=ReadOuter32(b,112);
            if (!who.Same(originalSupervisor) || !ValidSupervisorShape(closed,observedMask,flags)) return false;
            if (closed==SupervisorStatus.Complete)
            {
                if (!ZeroOuter(b,116,19)) return false;
            }
            else if (!ReadTrace(b,116,pair.Normal) || !ReadTrace(b,125,pair.Stall)
                || !ReadReceiptSteps(b[134],pair))
            {
                pair=new PairTrace(); return false;
            }
            status=closed; mask=observedMask; return true;
        }

        // Fixed pure codec canary runs before any OS role on the future
        // no-argument diagnostic path. It does not establish any authority
        // or job evidence; failures refuse without a native launch.
        private static void VerifyOuterReceiptPureCases()
        {
            byte[] run=new byte[OwnedRoleWire.RunNonceBytes],slot=new byte[OwnedRoleWire.SlotNonceBytes],
                build=new byte[OwnedRoleWire.BuildStampBytes];
            run[0]=1;slot[0]=2;build[0]=3;
            var producer=new OwnWireIdentity(11,22,33);
            SupervisorStatus status;uint mask;
            byte[] complete=MakeSupervisorReceipt(SupervisorStatus.Complete,0,run,slot,build,producer);
            Need(ReadSupervisorReceipt(complete,run,slot,build,producer,out status,out mask)
                &&status==SupervisorStatus.Complete&&mask==0);
            byte[] refused=MakeSupervisorReceipt(SupervisorStatus.Refused,0,run,slot,build,producer);
            Need(ReadSupervisorReceipt(refused,run,slot,build,producer,out status,out mask)
                &&status==SupervisorStatus.Refused&&mask==0);
            for (uint expected=1;expected<=127;++expected)
            {
                byte[] cleanup=MakeSupervisorReceipt(SupervisorStatus.CleanupUnverified,expected,run,slot,build,producer);
                Need(ReadSupervisorReceipt(cleanup,run,slot,build,producer,out status,out mask)
                    &&status==SupervisorStatus.CleanupUnverified&&mask==expected);
            }
            // Every one-bit mutation of a complete record must refuse:
            // includes magic/version/status/mask/seals/identity/case flags,
            // every reserved bit and commit word, not just select samples.
            for (int i=0;i<complete.Length;++i)
                for (int bit=0;bit<8;++bit)
                {
                    var damaged=(byte[])complete.Clone();damaged[i]^=(byte)(1<<bit);
                    Need(!ReadSupervisorReceipt(damaged,run,slot,build,producer,out status,out mask)&&status==0&&mask==0);
                }
            byte[] shortRecord=Slice(complete,0,complete.Length-1);
            byte[] longRecord=new byte[complete.Length+1];Buffer.BlockCopy(complete,0,longRecord,0,complete.Length);
            Need(!ReadSupervisorReceipt(shortRecord,run,slot,build,producer,out status,out mask)
                &&!ReadSupervisorReceipt(longRecord,run,slot,build,producer,out status,out mask));
            byte[] differentRun=(byte[])run.Clone(),differentSlot=(byte[])slot.Clone(),differentBuild=(byte[])build.Clone();
            differentRun[1]=1;differentSlot[1]=1;differentBuild[1]=1;
            Need(!ReadSupervisorReceipt(complete,differentRun,slot,build,producer,out status,out mask)
                &&!ReadSupervisorReceipt(complete,run,differentSlot,build,producer,out status,out mask)
                &&!ReadSupervisorReceipt(complete,run,slot,differentBuild,producer,out status,out mask)
                &&!ReadSupervisorReceipt(complete,run,slot,build,new OwnWireIdentity(11,22,34),out status,out mask));
            byte[] badMask=MakeSupervisorReceipt(SupervisorStatus.CleanupUnverified,1,run,slot,build,producer);
            PutOuter32(badMask,12,0);
            Need(!ReadSupervisorReceipt(badMask,run,slot,build,producer,out status,out mask));
            PutOuter32(badMask,12,128);
            Need(!ReadSupervisorReceipt(badMask,run,slot,build,producer,out status,out mask));
            // Failure trace is diagnostic-only, with exact bounded enums/word shapes.
            var diagnosticPair=new PairTrace();
            diagnosticPair.Normal.Stage=9; diagnosticPair.Normal.Launch=3;
            diagnosticPair.Normal.Rows[0]=0x8000; diagnosticPair.Normal.Rows[2]=0x8402;
            byte[] traced=MakeSupervisorReceipt(SupervisorStatus.Refused,0,run,slot,build,producer,diagnosticPair);
            PairTrace received;
            Need(ReadSupervisorReceipt(traced,run,slot,build,producer,out status,out mask,out received)
                &&status==SupervisorStatus.Refused&&mask==0&&received.Normal.Packed==0x39
                &&received.Normal.Rows[2]==0x8402&&received.Stall.Packed==0);
            traced[116]=0xFF;
            Need(!ReadSupervisorReceipt(traced,run,slot,build,producer,out status,out mask,out received)
                &&status==0&&mask==0);
            traced[116]=0x39; PutOuter16(traced,117,0xFFFF);
            Need(!ReadSupervisorReceipt(traced,run,slot,build,producer,out status,out mask,out received));
            traced=MakeSupervisorReceipt(SupervisorStatus.Refused,0,run,slot,build,producer,diagnosticPair);
            traced[134]=1;Need(!ReadSupervisorReceipt(traced,run,slot,build,producer,out status,out mask,out received));
            // Existing pure failure codec canary: every allowed individual
            // substep, exact roundtrip in each scenario, and invalid shapes.
            for (byte step=1;step<=7;++step)
            {
                for (int which=0;which<2;++which)
                {
                    var substeps=new PairTrace();
                    var chosen=which==0?substeps.Normal:substeps.Stall;
                    chosen.Stage=7; chosen.Launch=3; chosen.ReceiptStep=step;
                    byte[] withStep=MakeSupervisorReceipt(SupervisorStatus.Refused,0,run,slot,build,producer,substeps);
                    Need(ReadSupervisorReceipt(withStep,run,slot,build,producer,out status,out mask,out received)
                        &&status==SupervisorStatus.Refused&&mask==0
                        &&received.Normal.ReceiptStep==(which==0?step:0)
                        &&received.Stall.ReceiptStep==(which==1?step:0));
                    withStep[134]=0;
                    Need(!ReadSupervisorReceipt(withStep,run,slot,build,producer,out status,out mask,out received));
                    withStep[134]=(byte)(which==0?8:128);
                    Need(!ReadSupervisorReceipt(withStep,run,slot,build,producer,out status,out mask,out received));
                    withStep[134]=(byte)(which==0?step:step<<4);
                    withStep[which==0?116:125]=0x27; // wrong launch ownership
                    Need(!ReadSupervisorReceipt(withStep,run,slot,build,producer,out status,out mask,out received));
                    withStep[which==0?116:125]=0x38; // wrong phase
                    Need(!ReadSupervisorReceipt(withStep,run,slot,build,producer,out status,out mask,out received));
                    withStep[which==0?116:125]=0x37;
                    withStep[134]=(byte)(step | step<<4); // wrong other phase
                    Need(!ReadSupervisorReceipt(withStep,run,slot,build,producer,out status,out mask,out received));
                }
            }
        }

        private static SafeFileHandle CreateOuterJob(CountTrace trace)
        {
            var job = Native.CreateJobObject(IntPtr.Zero, null);
            try
            {
                Need(Valid(job));
                uint flags;
                Need(Native.GetHandleInformation(job,out flags) && (flags&HandleInherit)==0);
                var limits=new JobExtendedLimits();
                limits.Basic.LimitFlags=JobLimitFlags; // exactly kill-on-close, nonbreakaway and active limit
                limits.Basic.ActiveProcessLimit=2; // one supervisor and at most one of its fixed children
                Need(Native.SetInformationJobObject(job,9,ref limits,(uint)Marshal.SizeOf(limits)));
                JobExtendedLimits confirmed; uint returned;
                Need(Native.QueryLimits(job,9,out confirmed,(uint)Marshal.SizeOf(limits),out returned)
                    && returned==Marshal.SizeOf(limits) && confirmed.Basic.LimitFlags==JobLimitFlags
                    && confirmed.Basic.ActiveProcessLimit==2);
                JobCounts(job,0,0,trace,0);
                return job;
            }
            catch { if (job!=null) job.Dispose(); throw; }
        }

        private static ProcessInfo LaunchSuspendedSupervisor(string ownPath, SafeFileHandle job,
            SafeFileHandle supervisorInput, SafeFileHandle supervisorOutput)
        {
            // This is deliberately a second fixed launcher, not a reusable
            // role/argument parameter. Only our own verified image and two
            // immediately created child ends enter it. No other path/handles
            // are sourced from a command line, wire, network, registry, PID.
            Need(Valid(job) && Valid(supervisorInput) && Valid(supervisorOutput)
                && supervisorInput.DangerousGetHandle()!=supervisorOutput.DangerousGetHandle());
            IntPtr list=IntPtr.Zero,jobs=IntPtr.Zero,handles=IntPtr.Zero,env=IntPtr.Zero;
            bool initialized=false;
            try
            {
                UIntPtr size=UIntPtr.Zero;
                Need(!Native.InitializeProcThreadAttributeList(IntPtr.Zero,2,0,ref size)
                    && Marshal.GetLastWin32Error()==122 && size.ToUInt64()>0 && size.ToUInt64()<=65536);
                list=Marshal.AllocHGlobal((int)size.ToUInt64());
                Need(Native.InitializeProcThreadAttributeList(list,2,0,ref size)); initialized=true;
                jobs=Marshal.AllocHGlobal(IntPtr.Size);
                handles=Marshal.AllocHGlobal(2*IntPtr.Size);
                Marshal.WriteIntPtr(jobs,job.DangerousGetHandle());
                Marshal.WriteIntPtr(handles,0,supervisorInput.DangerousGetHandle());
                Marshal.WriteIntPtr(handles,IntPtr.Size,supervisorOutput.DangerousGetHandle());
                Need(Native.UpdateProcThreadAttribute(list,0,new UIntPtr(0x0002000Du),
                    jobs,new UIntPtr((uint)IntPtr.Size),IntPtr.Zero,IntPtr.Zero));
                Need(Native.UpdateProcThreadAttribute(list,0,new UIntPtr(0x00020002u),
                    handles,new UIntPtr((uint)(2*IntPtr.Size)),IntPtr.Zero,IntPtr.Zero));
                var startup=new StartupInfoEx();
                startup.Info.Size=(uint)Marshal.SizeOf(typeof(StartupInfoEx));
                startup.Info.Flags=0x00000100u;
                startup.Info.StdIn=supervisorInput.DangerousGetHandle();
                startup.Info.StdOut=supervisorOutput.DangerousGetHandle();
                startup.Info.StdErr=supervisorOutput.DangerousGetHandle();
                startup.Attributes=list;
                env=FixedEnvironment();
                var command=new StringBuilder("\""+ownPath+"\" "+SupervisorRole);
                ProcessInfo pi;
                // No breakaway, no fallback assign-by-PID, no parent override.
                Need(Native.CreateProcess(ownPath,command,IntPtr.Zero,IntPtr.Zero,true,
                    0x00000004u|0x00080000u|0x08000000u|0x00000400u,
                    env,Path.GetDirectoryName(ownPath),ref startup,out pi));
                return pi;
            }
            finally
            {
                if (initialized) Native.DeleteProcThreadAttributeList(list);
                if (list!=IntPtr.Zero) Marshal.FreeHGlobal(list);
                if (jobs!=IntPtr.Zero) Marshal.FreeHGlobal(jobs);
                if (handles!=IntPtr.Zero) Marshal.FreeHGlobal(handles);
                if (env!=IntPtr.Zero) Marshal.FreeHGlobal(env);
                GC.KeepAlive(job); GC.KeepAlive(supervisorInput); GC.KeepAlive(supervisorOutput);
            }
        }

        private sealed class OuterDeadline
        {
            private readonly SafeFileHandle job;
            private readonly Stopwatch clock;
            private readonly ManualResetEvent stop=new ManualResetEvent(false);
            private readonly Thread thread;
            private int fired,killed;
            private bool joined;
            internal OuterDeadline(SafeFileHandle ownedJob,Stopwatch started)
            {
                job=ownedJob;clock=started;
                thread=new Thread(Watch) { IsBackground=true };
                try { thread.Start(); } catch { stop.Dispose(); throw; }
            }
            private void Watch()
            {
                try
                {
                    while (clock.ElapsedMilliseconds<OuterDeadlineMs)
                    {
                        int remaining=(int)Math.Min(100L,OuterDeadlineMs-clock.ElapsedMilliseconds);
                        if (remaining>0&&stop.WaitOne(remaining)) return;
                    }
                    if (stop.WaitOne(0)) return;
                    Interlocked.Exchange(ref fired,1);
                    if (Native.TerminateJobObject(job,OuterExpiredExit)) Interlocked.Exchange(ref killed,1);
                }
                catch (Exception) { /* no proof from an unobserved termination */ }
            }
            internal bool Fired { get { return Thread.VolatileRead(ref fired)!=0; } }
            internal bool Killed { get { return Thread.VolatileRead(ref killed)!=0; } }
            internal bool StopAndJoin()
            {
                if (joined) return true;
                stop.Set();
                joined=thread.Join(CleanupMs);
                if (joined) stop.Dispose();
                return joined;
            }
        }

        // Fixed supervisor role: binary-only path, no public Console APIs.
        // The command selects no actions beyond our two fixed inner cases,
        // and is carried over original private inherited pipes only. Outer
        // job membership and process identity are established by the outer
        // holder, not inferred from this command.
        private static int RunFixedSupervisor()
        {
            ValidateLayouts();
            bool inAnyJob;
            Need(Native.IsSelfInAnyJob(Native.GetCurrentProcess(),IntPtr.Zero,out inAnyJob)&&inAnyJob);
            IntPtr inValue=Native.GetStdHandle(-10),outValue=Native.GetStdHandle(-11);
            Need(outValue==Native.GetStdHandle(-12)&&inValue!=outValue);
            using (var input=new SafeFileHandle(inValue,true))
            using (var output=new SafeFileHandle(outValue,true))
            using (var image=HoldOwnImage(OwnImagePath()))
            {
                Need(Valid(input)&&Valid(output)&&Native.GetFileType(input)==FileTypePipe
                    &&Native.GetFileType(output)==FileTypePipe);
                uint inputFlags,outputFlags;
                Need(Native.GetHandleInformation(input,out inputFlags)&&Native.GetHandleInformation(output,out outputFlags)
                    &&(inputFlags&HandleInherit)==HandleInherit&&(outputFlags&HandleInherit)==HandleInherit);
                // These two are no longer inheritable before the supervisor
                // creates its inner child's separate exact two pipe ends.
                Need(Native.SetHandleInformation(input,HandleInherit,0)
                    && Native.SetHandleInformation(output,HandleInherit,0)
                    && Native.GetHandleInformation(input,out inputFlags)
                    && Native.GetHandleInformation(output,out outputFlags)
                    && (inputFlags&HandleInherit)==0 && (outputFlags&HandleInherit)==0);
                byte[] commandBytes=ClosedRecord(input,OwnedRoleWire.CommandBytes);
                input.Dispose();
                OwnCommandObservation command;
                var own=OwnIdentity(); byte[] build=OwnBuildStamp(image);
                Need(OwnedRoleWire.TryReadCommand(commandBytes,out command)&&command!=null
                    &&command.Role==OwnedWireRole.Supervisor && command.Scenario==OwnedWireScenario.NormalExit
                    &&command.ParentPid!=own.Pid);
                byte[] run=Slice(commandBytes,16,OwnedRoleWire.RunNonceBytes);
                byte[] slot=Slice(commandBytes,32,OwnedRoleWire.SlotNonceBytes);
                Need(command.Matches(OwnedWireRole.Supervisor,OwnedWireScenario.NormalExit,
                    command.ParentPid,command.ParentBirth,run,slot,build));
                Array.Clear(commandBytes,0,commandBytes.Length);
                SupervisorStatus status=SupervisorStatus.Refused; uint mask=0; var pair=new PairTrace();
                try
                {
                    VerifyFixedOwnedNoUiPair(pair);
                    Need(own.Same(OwnIdentity())&&OwnedRoleWire.Equal(OwnBuildStamp(image),build));
                    status=SupervisorStatus.Complete;
                }
                catch (CleanupRefused refusal)
                {
                    uint observed=(uint)refusal.Obligations;
                    if (ValidCleanupMask(observed)) { status=SupervisorStatus.CleanupUnverified; mask=observed; }
                    // Invalid mask is an ordinary refusal, never public detail.
                }
                catch (Exception) { /* generic bounded refusal */ }
                byte[] reply=MakeSupervisorReceipt(status,mask,run,slot,build,own,pair);
                WriteRecord(output,reply,OwnedRoleWire.ResultBytes);
                output.Dispose();Array.Clear(reply,0,reply.Length);
                return status==SupervisorStatus.Complete?0:
                    status==SupervisorStatus.CleanupUnverified?SupervisorCleanupExit:SupervisorGeneralExit;
            }
        }

        private static bool OuterRefusalCounts(SafeFileHandle job,bool launched,CountTrace trace)
        {
            JobAccounting info;
            if (!ObserveAccounting(job,trace,3,out info) || info.ActiveProcesses!=0) return false;
            // If the fixed supervisor genuinely returned original handles,
            // at most its own two sequential children could have been
            // attempted. Unknown/unreturned launches are refused elsewhere.
            return launched ? info.TotalProcesses>=1&&info.TotalProcesses<=3 : info.TotalProcesses==0;
        }

        private static OuterResult VerifyFixedOuter(OuterDiagnostic diagnostic)
        {
            CountTrace trace=diagnostic.Outer; trace.Stage=1;
            ValidateLayouts();
            var clock=Stopwatch.StartNew();
            string path=OwnImagePath();
            using (var file=HoldOwnImage(path))
            using (var job=CreateOuterJob(trace))
            {
                trace.Stage=2;
                var own=OwnIdentity();
                byte[] build=OwnBuildStamp(file),run=Nonce(OwnedRoleWire.RunNonceBytes),slot=Nonce(OwnedRoleWire.SlotNonceBytes);
                byte[] command;
                Need(OwnedRoleWire.TryEncodeCommand(OwnedWireRole.Supervisor,OwnedWireScenario.NormalExit,
                    run,slot,build,own.Pid,own.Birth,out command));
                var result=OuterResult.Fixed(OuterStatus.Refused,0);
                SafeFileHandle inRead=null,inWrite=null,outRead=null,outWrite=null,process=null,thread=null;
                OuterDeadline watchdog=null;
                bool passed=false,launchAttempted=false,launchReturned=false;
                try
                {
                    trace.Stage=3; watchdog=new OuterDeadline(job,clock);
                    Pipe(out inRead,out inWrite,true);Pipe(out outRead,out outWrite,false);
                    Need(!watchdog.Fired&&clock.ElapsedMilliseconds<OuterDeadlineMs);
                    trace.Stage=4; trace.Launch=1;
                    launchAttempted=true;
                    ProcessInfo pi=LaunchSuspendedSupervisor(path,job,inRead,outWrite);
                    launchReturned=true; trace.Launch=2;
                    process=new SafeFileHandle(pi.Process,true);thread=new SafeFileHandle(pi.Thread,true);
                    if (Valid(process)&&Valid(thread)) trace.Launch=3;
                    trace.Stage=5;
                    Close(ref inRead);Close(ref outWrite);
                    bool membership;
                    Need(Valid(process)&&Valid(thread)&&Native.IsProcessInJob(process,job,out membership)
                        &&membership&&ExpectedImage(process,path));
                    JobCounts(job,1,1,trace,1);
                    Need(Native.WaitForSingleObject(process,0)==WaitTimeout&&Native.WaitForSingleObject(thread,0)==WaitTimeout);
                    OwnWireIdentity original=OriginalChildIdentity(process,thread);
                    Need(original.Pid==pi.Pid&&original.Tid==pi.Tid&&original.Pid!=own.Pid);
                    trace.Stage=6;
                    WriteRecord(inWrite,command,OwnedRoleWire.CommandBytes);
                    Close(ref inWrite);Array.Clear(command,0,command.Length);
                    Need(!watchdog.Fired&&clock.ElapsedMilliseconds<OuterDeadlineMs
                        &&original.Same(OriginalChildIdentity(process,thread))&&ExpectedImage(process,path)
                        &&Native.IsProcessInJob(process,job,out membership)&&membership
                        &&Native.ResumeThread(thread)==1);
                    trace.Stage=7;
                    byte[] receipt=ClosedRecord(outRead,OwnedRoleWire.ResultBytes);
                    Close(ref outRead);
                    SupervisorStatus status=0;uint observedMask=0;
                    Need(!watchdog.Fired&&clock.ElapsedMilliseconds<OuterDeadlineMs
                        &&ReadSupervisorReceipt(receipt,run,slot,build,original,out status,out observedMask,out diagnostic.Pair));
                    diagnostic.Status=status; diagnostic.Mask=observedMask;
                    trace.Stage=8;
                    Array.Clear(receipt,0,receipt.Length);
                    long remaining=OuterDeadlineMs-clock.ElapsedMilliseconds;
                    Need(remaining>0&&Native.WaitForSingleObject(process,(uint)remaining)==WaitObject0
                        &&Native.WaitForSingleObject(thread,0)==WaitObject0
                        &&original.Same(OriginalChildIdentity(process,thread)));
                    uint exit;Need(Native.GetExitCodeProcess(process,out exit));
                    diagnostic.ExitClass=(byte)(exit==0?1:exit==SupervisorGeneralExit?2:exit==SupervisorCleanupExit?3:4);
                    Need(!watchdog.Fired&&clock.ElapsedMilliseconds<OuterDeadlineMs);
                    if (status==SupervisorStatus.CleanupUnverified && exit==SupervisorCleanupExit)
                        result=OuterResult.Fixed(OuterStatus.InnerCleanupUnverified,observedMask);
                    else if (status==SupervisorStatus.Refused && exit==SupervisorGeneralExit)
                        result=OuterResult.Fixed(OuterStatus.Refused,0);
                    else
                    {
                        Need(status==SupervisorStatus.Complete&&exit==0);
                        // The outer job counts the supervisor and the two
                        // sequential nested owned children, not just one
                        // supervisor status. Both inner exits and one stall
                        // expiry are separately required by exact inner code.
                        trace.Stage=9;
                        JobCounts(job,3,0,trace,2);
                        trace.Stage=10;
                        Need(watchdog.StopAndJoin());
                        bool expired=watchdog.Fired,killed=watchdog.Killed;watchdog=null;
                        Need(!expired&&!killed&&clock.ElapsedMilliseconds<OuterDeadlineMs
                            &&OwnedRoleWire.Equal(OwnBuildStamp(file),build));
                        result=OuterResult.Fixed(OuterStatus.Complete,0);passed=true;trace.Stage=11;
                    }
                }
                catch (CleanupRefused refusal)
                {
                    uint observed = (uint)refusal.Obligations;
                    result = ValidCleanupMask(observed)
                        ? OuterResult.Fixed(OuterStatus.OuterCleanupUnverified,observed)
                        : OuterResult.Fixed(OuterStatus.Refused,0);
                }
                catch (Exception)
                {
                    // Never preserve a partial PASS or unverified remote
                    // detail. Native watchdog/timeouts are generic refusal
                    // here; the checked owned-job cleanup below may be typed.
                    result=OuterResult.Fixed(OuterStatus.Refused,0);
                }
                finally
                {
                    CleanupUnverified unverified=CleanupUnverified.None;
                    if (watchdog!=null)
                    {
                        try { if (!watchdog.StopAndJoin()) unverified|=CleanupUnverified.WatchdogJoin; }
                        catch (Exception) { unverified|=CleanupUnverified.WatchdogJoin; }
                    }
                    if (!passed)
                    {
                        try { if (!Native.TerminateJobObject(job,OuterCleanupExit)) unverified|=CleanupUnverified.JobTermination; }
                        catch (Exception) { unverified|=CleanupUnverified.JobTermination; }
                        if (launchAttempted&&(!launchReturned||!Valid(process)||!Valid(thread)))
                            unverified|=CleanupUnverified.OriginalLaunch;
                        if (Valid(process))
                        {
                            try { if (Native.WaitForSingleObject(process,CleanupMs)!=WaitObject0) unverified|=CleanupUnverified.ProcessWait; }
                            catch (Exception) { unverified|=CleanupUnverified.ProcessWait; }
                        }
                        if (Valid(thread))
                        {
                            try { if (Native.WaitForSingleObject(thread,CleanupMs)!=WaitObject0) unverified|=CleanupUnverified.ThreadWait; }
                            catch (Exception) { unverified|=CleanupUnverified.ThreadWait; }
                        }
                        if (!launchAttempted||launchReturned)
                        {
                            try { if (!OuterRefusalCounts(job,launchReturned,trace)) unverified|=CleanupUnverified.JobAccounting; }
                            catch (Exception) { unverified|=CleanupUnverified.JobAccounting; }
                        }
                        else unverified|=CleanupUnverified.JobAccounting;
                    }
                    TryClose(ref inRead,ref unverified);TryClose(ref inWrite,ref unverified);
                    TryClose(ref outRead,ref unverified);TryClose(ref outWrite,ref unverified);
                    TryClose(ref thread,ref unverified);TryClose(ref process,ref unverified);
                    if (unverified!=CleanupUnverified.None)
                    {
                        uint mask=(uint)unverified;
                        if (result.Status==OuterStatus.OuterCleanupUnverified) mask|=result.Mask;
                        result=OuterResult.Fixed(OuterStatus.OuterCleanupUnverified,mask);
                    }
                }
                // using scopes still own job/image disposal before public
                // stdout. Any failure there results in generic refusal.
                return result;
            }
        }

        // Only no-argument outer invocation may use the external stdout
        // receipt. No Console/OpenStandard* in either private role. Output
        // is a fixed ASCII line (no path, nonce, PID, raw exception or media).
        private static int PublicOuterReceipt(OuterResult result,OuterDiagnostic diagnostic)
        {
            string line;int code;
            switch (result.Status)
            {
                case OuterStatus.Complete: line="OWNED_WGC_B1_CONTAINMENT PASS 2\r\n";code=0;break;
                case OuterStatus.Refused: line="OWNED_WGC_B1_CONTAINMENT REFUSED\r\n";code=1;break;
                case OuterStatus.InnerCleanupUnverified:
                    line="OWNED_WGC_B1_CONTAINMENT REFUSED INNER "+result.Mask.ToString("D3",CultureInfo.InvariantCulture)+"\r\n";
                    code=2;break;
                case OuterStatus.OuterCleanupUnverified:
                    line="OWNED_WGC_B1_CONTAINMENT REFUSED OUTER "+result.Mask.ToString("D3",CultureInfo.InvariantCulture)+"\r\n";
                    code=3;break;
                default: return 4;
            }
            try
            {
                if (result.Status!=OuterStatus.Complete)
                    line="OWNED_WGC_B1_D4 "+Convert.ToBase64String(PublicDiagnostic(result,diagnostic))+"\r\n";
                byte[] bytes=Encoding.ASCII.GetBytes(line);
                if (bytes.Length>64) return 4;
                IntPtr value=Native.GetStdHandle(-11);
                using (var output=new SafeFileHandle(value,false))
                {
                    uint written;
                    if (!Valid(output)||Native.GetFileType(output)!=FileTypePipe||value==Native.GetStdHandle(-12)
                        ||!Native.WriteFile(output,bytes,(uint)bytes.Length,out written,IntPtr.Zero)||written!=bytes.Length) return 4;
                }
                return code;
            }
            catch (Exception) { return 4; }
        }

        // Future fixed diagnostic entry only. This draft is not registered,
        // compiled or executed. Unrecognized arguments never start a role.
        public static int Main(string[] args)
        {
            if (args==null) return 11;
            if (args.Length==0)
            {
                OuterResult result;var diagnostic=new OuterDiagnostic();
                try { VerifyOuterReceiptPureCases(); result=VerifyFixedOuter(diagnostic); }
                catch (Exception) { result=OuterResult.Fixed(OuterStatus.Refused,0); }
                return PublicOuterReceipt(result,diagnostic);
            }
            if (args.Length!=1) return 11;
            if (String.Equals(args[0],SupervisorRole,StringComparison.Ordinal))
            {
                try { return RunFixedSupervisor(); } catch (Exception) { return SupervisorGeneralExit; }
            }
            if (String.Equals(args[0],ChildRole,StringComparison.Ordinal))
            {
                try { return RunFixedNoUiChild(); } catch (Exception) { return 9; }
            }
            return 11;
        }
    }
}
