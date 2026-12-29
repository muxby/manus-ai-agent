// Diagnostic-only pure fixed registration wire and observation order.
// No entry point, OS calls, handle use, process launch, time, random source,
// GUI, picker, capture, input, file/network I/O, or product dependency.
// Values/capabilities used by a future owned-host test must be established
// independently. Accepting a wire record never grants or performs an action.

using System;

namespace Manus.OwnedMarkerDiagnostic
{
    internal enum OwnedWireRole : ushort { Supervisor = 1, NoUiChild = 2 }
    internal enum OwnedWireScenario : ushort { NormalExit = 1, DeliberateStall = 2 }
    internal enum OwnedWireKind : ushort { SupervisorHello = 1, ChildCreated = 2, NoUiReady = 3, SupervisorFinal = 4 }
    internal enum OwnedWireStatus : uint { Ready = 1, Suspended = 2, Completed = 3 }

    internal struct OwnWireIdentity
    {
        internal readonly uint Pid;
        internal readonly uint Tid;
        internal readonly ulong Birth;

        internal OwnWireIdentity(uint pid, uint tid, ulong birth)
        {
            Pid = pid;
            Tid = tid;
            Birth = birth;
        }

        internal bool Valid { get { return Pid != 0 && Tid != 0 && Birth != 0; } }
        internal bool Same(OwnWireIdentity other)
        {
            return Pid == other.Pid && Tid == other.Tid && Birth == other.Birth;
        }

        internal bool AllZero { get { return Pid == 0 && Tid == 0 && Birth == 0; } }
    }

    internal sealed class OwnWireSeals
    {
        private readonly byte[] run;
        private readonly byte[] slot;
        private readonly byte[] build;

        internal OwnWireSeals(byte[] runNonce, byte[] slotNonce, byte[] buildStamp)
        {
            // These are already exact-size validated private slices from
            // the codec's immutable local copy of one finished record.
            run = (byte[])runNonce.Clone();
            slot = (byte[])slotNonce.Clone();
            build = (byte[])buildStamp.Clone();
        }

        internal bool Matches(byte[] runNonce, byte[] slotNonce, byte[] buildStamp)
        {
            return OwnedRoleWire.Equal(run, runNonce) && OwnedRoleWire.Equal(slot, slotNonce)
                && OwnedRoleWire.Equal(build, buildStamp);
        }
    }

    internal sealed class OwnCommandObservation
    {
        internal readonly OwnedWireRole Role;
        internal readonly OwnedWireScenario Scenario;
        internal readonly uint ParentPid;
        internal readonly ulong ParentBirth;
        private readonly OwnWireSeals seals;

        internal OwnCommandObservation(OwnedWireRole role, OwnedWireScenario scenario, uint parentPid,
                                       ulong parentBirth, OwnWireSeals privateSeals)
        {
            Role = role;
            Scenario = scenario;
            ParentPid = parentPid;
            ParentBirth = parentBirth;
            seals = privateSeals;
        }

        // Expected data must come from the future independently attested
        // private launch context. This pure equality is not process proof.
        internal bool Matches(OwnedWireRole role, OwnedWireScenario scenario, uint parentPid,
                              ulong parentBirth, byte[] run, byte[] slot, byte[] build)
        {
            return seals != null && Role == role && Scenario == scenario && ParentPid == parentPid
                && ParentBirth == parentBirth && parentPid != 0 && parentBirth != 0
                && seals.Matches(run, slot, build);
        }
    }

    internal sealed class OwnResultObservation
    {
        internal readonly OwnedWireRole Role;
        internal readonly OwnedWireKind Kind;
        internal readonly OwnedWireScenario Scenario;
        internal readonly OwnedWireStatus Status;
        internal readonly OwnWireIdentity Producer;
        internal readonly OwnWireIdentity Child;
        // Numeric wire values in the recorded supervisor's handle table
        // only. Never dereference, duplicate, close, open or use them here.
        internal readonly ulong ChildProcessHandleValue;
        internal readonly ulong ChildThreadHandleValue;
        private readonly OwnWireSeals seals;

        internal OwnResultObservation(OwnedWireRole role, OwnedWireKind kind, OwnedWireScenario scenario,
                                      OwnedWireStatus status, OwnWireIdentity producer, OwnWireIdentity child,
                                      ulong processHandleValue, ulong threadHandleValue, OwnWireSeals privateSeals)
        {
            Role = role;
            Kind = kind;
            Scenario = scenario;
            Status = status;
            Producer = producer;
            Child = child;
            ChildProcessHandleValue = processHandleValue;
            ChildThreadHandleValue = threadHandleValue;
            seals = privateSeals;
        }

        internal bool MatchesSeals(byte[] run, byte[] slot, byte[] build)
        {
            return seals != null && seals.Matches(run, slot, build);
        }
    }

    internal static class OwnedRoleWire
    {
        internal const int CommandBytes = 128;
        internal const int ResultBytes = 192;
        internal const int RunNonceBytes = 16;
        internal const int SlotNonceBytes = 32;
        internal const int BuildStampBytes = 32;
        private const ushort Version = 1;
        private const uint CompleteCommit = 1;
        private static readonly byte[] Magic = { 77, 78, 87, 71, 67, 45, 66, 49 }; // MNWGC-B1

        internal static bool ValidScenario(OwnedWireScenario scenario)
        {
            return scenario == OwnedWireScenario.NormalExit || scenario == OwnedWireScenario.DeliberateStall;
        }

        internal static bool ValidRole(OwnedWireRole role)
        {
            return role == OwnedWireRole.Supervisor || role == OwnedWireRole.NoUiChild;
        }

        internal static bool NonzeroBytes(byte[] bytes, int expectedLength)
        {
            if ((expectedLength != RunNonceBytes && expectedLength != SlotNonceBytes) || bytes == null || bytes.Length != expectedLength) return false;
            int merged = 0;
            for (int i = 0; i < bytes.Length; ++i) merged |= bytes[i];
            return merged != 0;
        }

        internal static bool Equal(byte[] a, byte[] b)
        {
            if (a == null || b == null || a.Length != b.Length || (a.Length != RunNonceBytes && a.Length != SlotNonceBytes)) return false;
            int different = 0;
            for (int i = 0; i < a.Length; ++i) different |= a[i] ^ b[i];
            return different == 0;
        }

        // Syntactic nonzero positive x64 value, not a check of an OS handle.
        // Reject signed/pseudo/sentinel forms; exact object provenance is
        // a separate future obligation of the owned-host controller.
        internal static bool PlainHandleValue(ulong value)
        {
            return value != 0 && value <= (ulong)Int64.MaxValue
                && value != UInt32.MaxValue && value != (ulong)UInt32.MaxValue - 1;
        }

        private static bool ValidSeals(byte[] run, byte[] slot, byte[] build)
        {
            return NonzeroBytes(run, RunNonceBytes) && NonzeroBytes(slot, SlotNonceBytes)
                && NonzeroBytes(build, BuildStampBytes);
        }

        private static ushort Read16(byte[] b, int p)
        {
            return (ushort)((uint)b[p] | ((uint)b[p + 1] << 8));
        }

        private static uint Read32(byte[] b, int p)
        {
            return (uint)b[p] | ((uint)b[p + 1] << 8) | ((uint)b[p + 2] << 16) | ((uint)b[p + 3] << 24);
        }

        private static ulong Read64(byte[] b, int p)
        {
            return (ulong)Read32(b, p) | ((ulong)Read32(b, p + 4) << 32);
        }

        private static void Put16(byte[] b, int p, ushort v)
        {
            b[p] = (byte)(v & 255u);
            b[p + 1] = (byte)((v >> 8) & 255u);
        }

        private static void Put32(byte[] b, int p, uint v)
        {
            for (int i = 0; i < 4; ++i) b[p + i] = (byte)((v >> (8 * i)) & 255u);
        }

        private static void Put64(byte[] b, int p, ulong v)
        {
            for (int i = 0; i < 8; ++i) b[p + i] = (byte)((v >> (8 * i)) & 255ul);
        }

        private static bool Zeros(byte[] b, int p, int size)
        {
            int merged = 0;
            for (int i = 0; i < size; ++i) merged |= b[p + i];
            return merged == 0;
        }

        private static byte[] Slice(byte[] b, int p, int size)
        {
            byte[] part = new byte[size];
            Buffer.BlockCopy(b, p, part, 0, size);
            return part;
        }

        private static bool Header(byte[] b, out OwnWireSeals seals)
        {
            seals = null;
            for (int i = 0; i < Magic.Length; ++i) if (b[i] != Magic[i]) return false;
            if (Read16(b, 8) != Version || !Zeros(b, 14, 2)) return false;
            byte[] run = Slice(b, 16, RunNonceBytes);
            byte[] slot = Slice(b, 32, SlotNonceBytes);
            byte[] build = Slice(b, 64, BuildStampBytes);
            if (!ValidSeals(run, slot, build)) return false;
            seals = new OwnWireSeals(run, slot, build);
            return true;
        }

        private static void WriteHeader(byte[] b, OwnedWireRole role, ushort kindOrScenario,
                                        byte[] run, byte[] slot, byte[] build)
        {
            Buffer.BlockCopy(Magic, 0, b, 0, Magic.Length);
            Put16(b, 8, Version);
            Put16(b, 10, (ushort)role);
            Put16(b, 12, kindOrScenario);
            Buffer.BlockCopy(run, 0, b, 16, RunNonceBytes);
            Buffer.BlockCopy(slot, 0, b, 32, SlotNonceBytes);
            Buffer.BlockCopy(build, 0, b, 64, BuildStampBytes);
        }

        // These encoders produce finished local wire values, not a shared
        // mapping writer. Future native producer must write payload, then
        // commit via separate reviewed ordered one-shot synchronization.
        internal static bool TryEncodeCommand(OwnedWireRole role, OwnedWireScenario scenario,
                                              byte[] run, byte[] slot, byte[] build, uint parentPid,
                                              ulong parentBirth, out byte[] wire)
        {
            wire = null;
            if (!ValidRole(role) || !ValidScenario(scenario) || parentPid == 0 || parentBirth == 0
                || !ValidSeals(run, slot, build)) return false;
            byte[] b = new byte[CommandBytes];
            WriteHeader(b, role, (ushort)scenario, run, slot, build);
            Put32(b, 96, parentPid);
            Put64(b, 104, parentBirth);
            Put32(b, 124, CompleteCommit);
            OwnCommandObservation parsed;
            if (!TryReadCommand(b, out parsed) || parsed == null) return false;
            wire = b;
            return true;
        }

        internal static bool TryReadCommand(byte[] wire, out OwnCommandObservation observation)
        {
            observation = null;
            if (wire == null || wire.Length != CommandBytes) return false;
            // Codec is only for a local finished immutable receipt. It
            // cannot establish concurrent shared-memory coherency.
            byte[] b = (byte[])wire.Clone();
            OwnWireSeals seals;
            if (!Header(b, out seals) || Read32(b, 124) != CompleteCommit
                || !Zeros(b, 100, 4) || !Zeros(b, 112, 12)) return false;
            var role = (OwnedWireRole)Read16(b, 10);
            var scenario = (OwnedWireScenario)Read16(b, 12);
            uint parentPid = Read32(b, 96);
            ulong parentBirth = Read64(b, 104);
            if (!ValidRole(role) || !ValidScenario(scenario) || parentPid == 0 || parentBirth == 0) return false;
            observation = new OwnCommandObservation(role, scenario, parentPid, parentBirth, seals);
            return true;
        }

        private static bool ValidResultShape(OwnedWireRole role, OwnedWireKind kind, OwnedWireScenario scenario,
                                             OwnedWireStatus status, OwnWireIdentity producer, OwnWireIdentity child,
                                             ulong processHandle, ulong threadHandle)
        {
            if (!ValidRole(role) || !ValidScenario(scenario) || !producer.Valid) return false;
            bool childEmpty = child.AllZero && processHandle == 0 && threadHandle == 0;
            switch (kind)
            {
                case OwnedWireKind.SupervisorHello:
                    return role == OwnedWireRole.Supervisor && status == OwnedWireStatus.Ready && childEmpty;
                case OwnedWireKind.ChildCreated:
                    return role == OwnedWireRole.Supervisor && status == OwnedWireStatus.Suspended
                        && child.Valid && child.Pid != producer.Pid && child.Tid != producer.Tid
                        && PlainHandleValue(processHandle) && PlainHandleValue(threadHandle)
                        && processHandle != threadHandle;
                case OwnedWireKind.NoUiReady:
                    return role == OwnedWireRole.NoUiChild && status == OwnedWireStatus.Ready && childEmpty;
                case OwnedWireKind.SupervisorFinal:
                    // A stalled/expired worker cannot certify its own
                    // watchdog cleanup by submitting a Final message.
                    return role == OwnedWireRole.Supervisor && scenario == OwnedWireScenario.NormalExit
                        && status == OwnedWireStatus.Completed && childEmpty;
                default:
                    return false;
            }
        }

        internal static bool TryEncodeResult(OwnedWireRole role, OwnedWireKind kind, OwnedWireScenario scenario,
                                             OwnedWireStatus status, byte[] run, byte[] slot, byte[] build,
                                             OwnWireIdentity producer, OwnWireIdentity child, ulong processHandle,
                                             ulong threadHandle, out byte[] wire)
        {
            wire = null;
            if (!ValidSeals(run, slot, build)
                || !ValidResultShape(role, kind, scenario, status, producer, child, processHandle, threadHandle))
                return false;
            byte[] b = new byte[ResultBytes];
            WriteHeader(b, role, (ushort)kind, run, slot, build);
            Put32(b, 96, producer.Pid);
            Put32(b, 100, producer.Tid);
            Put64(b, 104, producer.Birth);
            Put32(b, 112, child.Pid);
            Put32(b, 116, child.Tid);
            Put64(b, 120, child.Birth);
            Put64(b, 128, processHandle);
            Put64(b, 136, threadHandle);
            Put32(b, 144, (uint)scenario);
            Put32(b, 148, (uint)status);
            Put32(b, 188, CompleteCommit);
            OwnResultObservation parsed;
            if (!TryReadResult(b, out parsed) || parsed == null) return false;
            wire = b;
            return true;
        }

        internal static bool TryReadResult(byte[] wire, out OwnResultObservation observation)
        {
            observation = null;
            if (wire == null || wire.Length != ResultBytes) return false;
            byte[] b = (byte[])wire.Clone();
            OwnWireSeals seals;
            if (!Header(b, out seals) || Read32(b, 188) != CompleteCommit || !Zeros(b, 152, 36)) return false;
            var role = (OwnedWireRole)Read16(b, 10);
            var kind = (OwnedWireKind)Read16(b, 12);
            uint scenario32 = Read32(b, 144);
            if (scenario32 != (uint)OwnedWireScenario.NormalExit && scenario32 != (uint)OwnedWireScenario.DeliberateStall)
                return false;
            var scenario = (OwnedWireScenario)scenario32;
            var status = (OwnedWireStatus)Read32(b, 148);
            var producer = new OwnWireIdentity(Read32(b, 96), Read32(b, 100), Read64(b, 104));
            var child = new OwnWireIdentity(Read32(b, 112), Read32(b, 116), Read64(b, 120));
            ulong processHandle = Read64(b, 128);
            ulong threadHandle = Read64(b, 136);
            if (!ValidResultShape(role, kind, scenario, status, producer, child, processHandle, threadHandle)) return false;
            observation = new OwnResultObservation(role, kind, scenario, status, producer, child, processHandle, threadHandle, seals);
            return true;
        }
    }

    internal enum OwnCommandSlotPhase { AwaitCommand, CommandObserved, Refused, Retired }

    // One private expected challenge observation, never a command/action
    // authority. The future role still must independently check its
    // actually held parent process, fixed launch and local channel.
    internal sealed class OwnedCommandObservationSlot
    {
        private readonly OwnedWireRole role;
        private readonly OwnedWireScenario scenario;
        private readonly uint parentPid;
        private readonly ulong parentBirth;
        private readonly byte[] run;
        private readonly byte[] slot;
        private readonly byte[] build;
        private OwnCommandSlotPhase phase;

        private OwnedCommandObservationSlot(OwnedWireRole expectedRole, OwnedWireScenario expectedScenario,
                                             uint expectedParentPid, ulong expectedParentBirth,
                                             byte[] runNonce, byte[] slotNonce, byte[] buildStamp)
        {
            role = expectedRole;
            scenario = expectedScenario;
            parentPid = expectedParentPid;
            parentBirth = expectedParentBirth;
            run = (byte[])runNonce.Clone();
            slot = (byte[])slotNonce.Clone();
            build = (byte[])buildStamp.Clone();
            phase = OwnCommandSlotPhase.AwaitCommand;
        }

        internal static bool TryCreate(OwnedWireRole role, OwnedWireScenario scenario, uint parentPid,
                                       ulong parentBirth, byte[] run, byte[] slot, byte[] build,
                                       out OwnedCommandObservationSlot expected)
        {
            expected = null;
            if (!OwnedRoleWire.ValidRole(role) || !OwnedRoleWire.ValidScenario(scenario)
                || parentPid == 0 || parentBirth == 0
                || !OwnedRoleWire.NonzeroBytes(run, OwnedRoleWire.RunNonceBytes)
                || !OwnedRoleWire.NonzeroBytes(slot, OwnedRoleWire.SlotNonceBytes)
                || !OwnedRoleWire.NonzeroBytes(build, OwnedRoleWire.BuildStampBytes)) return false;
            expected = new OwnedCommandObservationSlot(role, scenario, parentPid, parentBirth, run, slot, build);
            return true;
        }

        internal OwnCommandSlotPhase Phase { get { return phase; } }

        internal bool Observe(byte[] wire)
        {
            if (phase == OwnCommandSlotPhase.Retired) return false;
            OwnCommandObservation observed;
            if (phase != OwnCommandSlotPhase.AwaitCommand || !OwnedRoleWire.TryReadCommand(wire, out observed)
                || observed == null || !observed.Matches(role, scenario, parentPid, parentBirth, run, slot, build))
            {
                phase = OwnCommandSlotPhase.Refused;
                return false;
            }
            phase = OwnCommandSlotPhase.CommandObserved;
            return true;
        }

        internal void Retire()
        {
            phase = OwnCommandSlotPhase.Retired;
        }
    }

    internal enum OwnObservationPhase
    {
        AwaitHello, AwaitChildCreated, AwaitNoUiReady, AwaitFinal, AwaitExternalExpiry,
        AllExpectedRecordsObserved, Refused, Retired
    }

    // Pure observation ordering for one already-prepared local scenario.
    // No helper here can grant release, terminate a process, prove a job
    // member or assert the deadline really elapsed. The trusted future
    // watchdog separately owns those decisions and external OS evidence.
    internal sealed class OwnedRoleObservationOrder
    {
        private readonly byte[] run;
        private readonly byte[] build;
        private readonly byte[] helloSlot;
        private readonly byte[] createdSlot;
        private readonly byte[] readySlot;
        private readonly byte[] finalSlot;
        private readonly OwnedWireScenario scenario;
        private readonly OwnWireIdentity supervisor;
        private OwnWireIdentity child;
        private OwnObservationPhase phase;

        private OwnedRoleObservationOrder(OwnedWireScenario expectedScenario, byte[] runNonce, byte[] buildStamp,
                                          OwnWireIdentity expectedSupervisor, byte[] hello, byte[] created,
                                          byte[] ready, byte[] final)
        {
            scenario = expectedScenario;
            run = (byte[])runNonce.Clone();
            build = (byte[])buildStamp.Clone();
            supervisor = expectedSupervisor;
            helloSlot = (byte[])hello.Clone();
            createdSlot = (byte[])created.Clone();
            readySlot = (byte[])ready.Clone();
            finalSlot = final == null ? null : (byte[])final.Clone();
            phase = OwnObservationPhase.AwaitHello;
        }

        internal static bool TryCreate(OwnedWireScenario scenario, byte[] run, byte[] build, OwnWireIdentity supervisor,
                                       byte[] hello, byte[] created, byte[] ready, byte[] final,
                                       out OwnedRoleObservationOrder order)
        {
            order = null;
            if (!OwnedRoleWire.ValidScenario(scenario) || !supervisor.Valid
                || !OwnedRoleWire.NonzeroBytes(run, OwnedRoleWire.RunNonceBytes)
                || !OwnedRoleWire.NonzeroBytes(build, OwnedRoleWire.BuildStampBytes)
                || !OwnedRoleWire.NonzeroBytes(hello, OwnedRoleWire.SlotNonceBytes)
                || !OwnedRoleWire.NonzeroBytes(created, OwnedRoleWire.SlotNonceBytes)
                || !OwnedRoleWire.NonzeroBytes(ready, OwnedRoleWire.SlotNonceBytes)) return false;
            if (scenario == OwnedWireScenario.NormalExit)
            {
                if (!OwnedRoleWire.NonzeroBytes(final, OwnedRoleWire.SlotNonceBytes)) return false;
            }
            else if (final != null) return false;
            if (OwnedRoleWire.Equal(hello, created) || OwnedRoleWire.Equal(hello, ready)
                || OwnedRoleWire.Equal(created, ready)
                || (final != null && (OwnedRoleWire.Equal(final, hello) || OwnedRoleWire.Equal(final, created)
                    || OwnedRoleWire.Equal(final, ready)))) return false;
            order = new OwnedRoleObservationOrder(scenario, run, build, supervisor, hello, created, ready, final);
            return true;
        }

        internal OwnObservationPhase Phase { get { return phase; } }

        private bool Refuse()
        {
            if (phase != OwnObservationPhase.Retired) phase = OwnObservationPhase.Refused;
            child = default(OwnWireIdentity);
            return false;
        }

        private bool ReadExpected(byte[] b, OwnObservationPhase expectedPhase, OwnedWireRole role,
                                  OwnedWireKind kind, OwnWireIdentity producer, byte[] slot,
                                  out OwnResultObservation observed)
        {
            observed = null;
            if (phase != expectedPhase) return Refuse();
            OwnResultObservation local;
            if (!OwnedRoleWire.TryReadResult(b, out local) || local == null || local.Role != role || local.Kind != kind
                || local.Scenario != scenario || !local.Producer.Same(producer)
                || !local.MatchesSeals(run, slot, build)) return Refuse();
            observed = local;
            return true;
        }

        internal bool ObserveHello(byte[] b)
        {
            OwnResultObservation observed;
            if (!ReadExpected(b, OwnObservationPhase.AwaitHello, OwnedWireRole.Supervisor,
                              OwnedWireKind.SupervisorHello, supervisor, helloSlot, out observed)) return false;
            if (observed == null) return Refuse();
            phase = OwnObservationPhase.AwaitChildCreated;
            return true;
        }

        // Caller must supply the independently compared actual owned
        // child creation identity/values from its own trusted handle
        // evidence. This pure matcher does not acquire or authorize them.
        // Only the child's scalar identity is retained for its next slot.
        internal bool ObserveCreated(byte[] b, OwnWireIdentity expectedChild,
                                     ulong expectedProcessHandleValue, ulong expectedThreadHandleValue)
        {
            OwnResultObservation observed;
            if (!ReadExpected(b, OwnObservationPhase.AwaitChildCreated, OwnedWireRole.Supervisor,
                              OwnedWireKind.ChildCreated, supervisor, createdSlot, out observed)) return false;
            if (!expectedChild.Valid || !observed.Child.Same(expectedChild)
                || !OwnedRoleWire.PlainHandleValue(expectedProcessHandleValue)
                || !OwnedRoleWire.PlainHandleValue(expectedThreadHandleValue)
                || observed.ChildProcessHandleValue != expectedProcessHandleValue
                || observed.ChildThreadHandleValue != expectedThreadHandleValue) return Refuse();
            child = expectedChild;
            phase = OwnObservationPhase.AwaitNoUiReady;
            return true;
        }

        internal bool ObserveReady(byte[] b)
        {
            OwnResultObservation observed;
            if (!ReadExpected(b, OwnObservationPhase.AwaitNoUiReady, OwnedWireRole.NoUiChild,
                              OwnedWireKind.NoUiReady, child, readySlot, out observed)) return false;
            if (observed == null) return Refuse();
            phase = scenario == OwnedWireScenario.NormalExit
                ? OwnObservationPhase.AwaitFinal : OwnObservationPhase.AwaitExternalExpiry;
            return true;
        }

        internal bool ObserveFinal(byte[] b)
        {
            OwnResultObservation observed;
            if (!ReadExpected(b, OwnObservationPhase.AwaitFinal, OwnedWireRole.Supervisor,
                              OwnedWireKind.SupervisorFinal, supervisor, finalSlot, out observed)) return false;
            if (observed == null) return Refuse();
            phase = OwnObservationPhase.AllExpectedRecordsObserved;
            return true;
        }

        // Caller externally retires on timeout/cleanup. No reuse or
        // inference that actual time, job termination or exit was proven.
        internal void Retire()
        {
            phase = OwnObservationPhase.Retired;
            child = default(OwnWireIdentity);
        }
    }
}
