// Diagnostic-only pure synthetic wire/order cases; no entry point or
// registered runtime test target. A separately reviewed future test caller
// may invoke VerifyPureCases. Every value here is synthetic data, not an
// OS process, HWND, handle, deadline observation, or native test receipt.

using System;

namespace Manus.OwnedMarkerDiagnostic
{
    internal static class OwnedRoleWirePureCases
    {
        private static readonly OwnWireIdentity Supervisor = new OwnWireIdentity(0x01020304u, 0x11223344u, 0x0102030405060708ul);
        private static readonly OwnWireIdentity Child = new OwnWireIdentity(0x05060708u, 0x55667788u, 0x1112131415161718ul);
        private static readonly OwnWireIdentity Other = new OwnWireIdentity(73u, 74u, 75ul);
        private const ulong ProcessValue = 0x0000000012345678ul;
        private const ulong ThreadValue = 0x000000009abcdef0ul;
        private const OwnedWireScenario Normal = OwnedWireScenario.NormalExit;
        private const OwnedWireScenario Stall = OwnedWireScenario.DeliberateStall;

        private sealed class Seeds
        {
            internal readonly byte[] Run = Fill(OwnedRoleWire.RunNonceBytes, 17);
            internal readonly byte[] Build = Fill(OwnedRoleWire.BuildStampBytes, 34);
            internal readonly byte[] Hello = Fill(OwnedRoleWire.SlotNonceBytes, 51);
            internal readonly byte[] Created = Fill(OwnedRoleWire.SlotNonceBytes, 68);
            internal readonly byte[] Ready = Fill(OwnedRoleWire.SlotNonceBytes, 85);
            internal readonly byte[] Final = Fill(OwnedRoleWire.SlotNonceBytes, 102);
        }

        private static byte[] Fill(int length, byte value)
        {
            var data = new byte[length];
            for (int i = 0; i < data.Length; ++i) data[i] = value;
            return data;
        }

        private static void Require(bool condition, string fixedCategory)
        {
            if (!condition) throw new InvalidOperationException(fixedCategory);
        }

        private static byte[] Changed(byte[] b, int index, byte value)
        {
            byte[] copy = (byte[])b.Clone();
            copy[index] = value;
            return copy;
        }

        private static byte[] Resized(byte[] b, int size)
        {
            byte[] copy = new byte[size];
            Buffer.BlockCopy(b, 0, copy, 0, Math.Min(b.Length, size));
            return copy;
        }

        private static byte[] Zeroed(byte[] b, int index, int count)
        {
            byte[] copy = (byte[])b.Clone();
            Array.Clear(copy, index, count);
            return copy;
        }

        private static byte[] Word64(byte[] b, int index, ulong value)
        {
            byte[] copy = (byte[])b.Clone();
            for (int i = 0; i < 8; ++i) copy[index + i] = (byte)((value >> (8 * i)) & 255ul);
            return copy;
        }

        private static void RefuseCommand(byte[] b, string category)
        {
            OwnCommandObservation result;
            Require(!OwnedRoleWire.TryReadCommand(b, out result) && result == null, category);
        }

        private static void RefuseResult(byte[] b, string category)
        {
            OwnResultObservation result;
            Require(!OwnedRoleWire.TryReadResult(b, out result) && result == null, category);
        }

        private static byte[] Command(Seeds s)
        {
            byte[] wire;
            Require(OwnedRoleWire.TryEncodeCommand(OwnedWireRole.Supervisor, Normal,
                    s.Run, s.Hello, s.Build, Supervisor.Pid, Supervisor.Birth, out wire),
                    "encode-command");
            return wire;
        }

        private static byte[] Hello(Seeds s, OwnedWireScenario scenario, OwnWireIdentity producer)
        {
            byte[] wire;
            Require(OwnedRoleWire.TryEncodeResult(OwnedWireRole.Supervisor, OwnedWireKind.SupervisorHello,
                    scenario, OwnedWireStatus.Ready, s.Run, s.Hello, s.Build,
                    producer, default(OwnWireIdentity), 0, 0, out wire), "encode-hello");
            return wire;
        }

        private static byte[] Created(Seeds s, OwnedWireScenario scenario)
        {
            byte[] wire;
            Require(OwnedRoleWire.TryEncodeResult(OwnedWireRole.Supervisor, OwnedWireKind.ChildCreated,
                    scenario, OwnedWireStatus.Suspended, s.Run, s.Created, s.Build,
                    Supervisor, Child, ProcessValue, ThreadValue, out wire), "encode-created");
            return wire;
        }

        private static byte[] Ready(Seeds s, OwnedWireScenario scenario, OwnWireIdentity producer)
        {
            byte[] wire;
            Require(OwnedRoleWire.TryEncodeResult(OwnedWireRole.NoUiChild, OwnedWireKind.NoUiReady,
                    scenario, OwnedWireStatus.Ready, s.Run, s.Ready, s.Build,
                    producer, default(OwnWireIdentity), 0, 0, out wire), "encode-ready");
            return wire;
        }

        private static byte[] Final(Seeds s)
        {
            byte[] wire;
            Require(OwnedRoleWire.TryEncodeResult(OwnedWireRole.Supervisor, OwnedWireKind.SupervisorFinal,
                    Normal, OwnedWireStatus.Completed, s.Run, s.Final, s.Build,
                    Supervisor, default(OwnWireIdentity), 0, 0, out wire), "encode-final");
            return wire;
        }

        private static OwnedRoleObservationOrder Order(Seeds s, OwnedWireScenario scenario)
        {
            OwnedRoleObservationOrder order;
            Require(OwnedRoleObservationOrder.TryCreate(scenario, s.Run, s.Build, Supervisor,
                    s.Hello, s.Created, s.Ready, scenario == Normal ? s.Final : null, out order),
                    "create-order");
            return order;
        }

        private static void CommandsAreBoundedAndExact()
        {
            var s = new Seeds();
            byte[] b = Command(s);
            Require(b.Length == 128 && b[0] == 77 && b[7] == 49 && b[8] == 1
                && b[96] == 4 && b[99] == 1 && b[104] == 8 && b[111] == 1
                && b[124] == 1 && b[127] == 0, "command-fixed-little-endian-layout");
            OwnCommandObservation parsed;
            Require(OwnedRoleWire.TryReadCommand(b, out parsed)
                && parsed.Matches(OwnedWireRole.Supervisor, Normal, Supervisor.Pid, Supervisor.Birth,
                    s.Run, s.Hello, s.Build), "command-exact-roundtrip");
            Require(!parsed.Matches(OwnedWireRole.NoUiChild, Normal, Supervisor.Pid, Supervisor.Birth,
                    s.Run, s.Hello, s.Build), "command-expected-role");
            Require(!parsed.Matches(OwnedWireRole.Supervisor, Stall, Supervisor.Pid, Supervisor.Birth,
                    s.Run, s.Hello, s.Build), "command-expected-scenario");
            Require(!parsed.Matches(OwnedWireRole.Supervisor, Normal, Other.Pid, Supervisor.Birth,
                    s.Run, s.Hello, s.Build), "command-expected-parent");
            Require(!parsed.Matches(OwnedWireRole.Supervisor, Normal, Supervisor.Pid, Other.Birth,
                    s.Run, s.Hello, s.Build), "command-expected-parent-birth");
            Require(!parsed.Matches(OwnedWireRole.Supervisor, Normal, Supervisor.Pid, Supervisor.Birth,
                    Fill(16, 1), s.Hello, s.Build), "command-expected-run");
            Require(!parsed.Matches(OwnedWireRole.Supervisor, Normal, Supervisor.Pid, Supervisor.Birth,
                    s.Run, s.Ready, s.Build), "command-expected-slot");
            Require(!parsed.Matches(OwnedWireRole.Supervisor, Normal, Supervisor.Pid, Supervisor.Birth,
                    s.Run, s.Hello, s.Final), "command-expected-build");

            RefuseCommand(null, "command-null");
            for (int size = 0; size < 128; ++size)
                RefuseCommand(Resized(b, size), "command-truncated");
            RefuseCommand(Resized(b, 129), "command-oversized");
            RefuseCommand(Resized(b, 256), "command-oversized");
            RefuseCommand(Changed(b, 0, 0), "command-magic");
            RefuseCommand(Changed(b, 8, 2), "command-version");
            RefuseCommand(Changed(b, 10, 7), "command-role");
            RefuseCommand(Changed(b, 12, 7), "command-scenario");
            RefuseCommand(Changed(b, 124, 0), "command-uncommitted");
            RefuseCommand(Changed(b, 125, 1), "command-invalid-commit");
            for (int i = 14; i < 16; ++i) RefuseCommand(Changed(b, i, 1), "command-reserved");
            for (int i = 100; i < 104; ++i) RefuseCommand(Changed(b, i, 1), "command-reserved");
            for (int i = 112; i < 124; ++i) RefuseCommand(Changed(b, i, 1), "command-reserved");
            RefuseCommand(Zeroed(b, 16, 16), "command-zero-run");
            RefuseCommand(Zeroed(b, 32, 32), "command-zero-slot");
            RefuseCommand(Zeroed(b, 64, 32), "command-zero-build");
            RefuseCommand(Zeroed(b, 96, 4), "command-zero-parent");
            RefuseCommand(Zeroed(b, 104, 8), "command-zero-parent-birth");

            byte[] invalid;
            Require(!OwnedRoleWire.TryEncodeCommand((OwnedWireRole)0, Normal, s.Run, s.Hello, s.Build,
                    Supervisor.Pid, Supervisor.Birth, out invalid) && invalid == null, "command-encode-invalid-role");
            Require(!OwnedRoleWire.TryEncodeCommand(OwnedWireRole.Supervisor, Normal, null, s.Hello, s.Build,
                    Supervisor.Pid, Supervisor.Birth, out invalid) && invalid == null, "command-encode-null-run");
            Require(!OwnedRoleWire.TryEncodeCommand(OwnedWireRole.Supervisor, Normal, s.Run, new byte[32], s.Build,
                    Supervisor.Pid, Supervisor.Birth, out invalid) && invalid == null, "command-encode-zero-slot");
            Array.Clear(b, 0, b.Length);
            Require(parsed.Matches(OwnedWireRole.Supervisor, Normal, Supervisor.Pid, Supervisor.Birth,
                    s.Run, s.Hello, s.Build), "command-local-immutable-observation");
        }

        private static void CommandsAreOneUseAndRetirable()
        {
            var s = new Seeds();
            byte[] wire = Command(s);
            OwnedCommandObservationSlot slot;
            Require(OwnedCommandObservationSlot.TryCreate(OwnedWireRole.Supervisor, Normal, Supervisor.Pid,
                    Supervisor.Birth, s.Run, s.Hello, s.Build, out slot), "command-slot-create");
            Require(slot.Observe(wire) && slot.Phase == OwnCommandSlotPhase.CommandObserved,
                    "command-slot-observed");
            Require(!slot.Observe(wire) && slot.Phase == OwnCommandSlotPhase.Refused,
                    "command-slot-replay-refused");
            Require(!slot.Observe(wire), "command-slot-no-rearm");

            Require(OwnedCommandObservationSlot.TryCreate(OwnedWireRole.Supervisor, Normal, Supervisor.Pid,
                    Supervisor.Birth, s.Run, s.Hello, s.Build, out slot), "command-slot-wrong-seal-setup");
            Require(!slot.Observe(Changed(wire, 32, 1)) && slot.Phase == OwnCommandSlotPhase.Refused,
                    "command-slot-wrong-challenge");
            Require(!slot.Observe(wire), "command-slot-wrong-challenge-terminal");
            Require(OwnedCommandObservationSlot.TryCreate(OwnedWireRole.Supervisor, Normal, Other.Pid,
                    Supervisor.Birth, s.Run, s.Hello, s.Build, out slot), "command-slot-parent-setup");
            Require(!slot.Observe(wire), "command-slot-independent-parent");
            Require(OwnedCommandObservationSlot.TryCreate(OwnedWireRole.Supervisor, Normal, Supervisor.Pid,
                    Supervisor.Birth, s.Run, s.Hello, s.Build, out slot), "command-slot-retire-setup");
            slot.Retire();
            Require(!slot.Observe(wire) && slot.Phase == OwnCommandSlotPhase.Retired,
                    "command-slot-retired-terminal");

            Require(OwnedCommandObservationSlot.TryCreate(OwnedWireRole.Supervisor, Normal, Supervisor.Pid,
                    Supervisor.Birth, s.Run, s.Hello, s.Build, out slot), "command-slot-clone-setup");
            Array.Clear(s.Run, 0, s.Run.Length);
            Array.Clear(s.Hello, 0, s.Hello.Length);
            Array.Clear(s.Build, 0, s.Build.Length);
            Require(slot.Observe(wire), "command-slot-expectation-clone");
            Require(!OwnedCommandObservationSlot.TryCreate(OwnedWireRole.Supervisor, Normal, Supervisor.Pid,
                    Supervisor.Birth, s.Run, s.Hello, s.Build, out slot) && slot == null,
                    "command-slot-zero-expectation");
        }

        private static void ResultsAreBoundedClosedAndExact()
        {
            var s = new Seeds();
            byte[] b = Created(s, Normal);
            Require(b.Length == 192 && b[0] == 77 && b[7] == 49 && b[8] == 1
                && b[96] == 4 && b[99] == 1 && b[100] == 0x44 && b[103] == 0x11
                && b[104] == 8 && b[111] == 1 && b[112] == 8 && b[115] == 5
                && b[128] == 0x78 && b[131] == 0x12 && b[136] == 0xf0
                && b[139] == 0x9a && b[144] == 1 && b[148] == 2 && b[188] == 1
                && b[191] == 0, "result-fixed-little-endian-layout");
            OwnResultObservation parsed;
            Require(OwnedRoleWire.TryReadResult(b, out parsed)
                && parsed.Role == OwnedWireRole.Supervisor && parsed.Kind == OwnedWireKind.ChildCreated
                && parsed.Scenario == Normal && parsed.Status == OwnedWireStatus.Suspended
                && parsed.Producer.Same(Supervisor) && parsed.Child.Same(Child)
                && parsed.ChildProcessHandleValue == ProcessValue && parsed.ChildThreadHandleValue == ThreadValue
                && parsed.MatchesSeals(s.Run, s.Created, s.Build), "result-exact-roundtrip");

            OwnResultObservation item;
            Require(OwnedRoleWire.TryReadResult(Hello(s, Normal, Supervisor), out item)
                && item.Kind == OwnedWireKind.SupervisorHello && item.Child.AllZero, "hello-closed-shape");
            Require(OwnedRoleWire.TryReadResult(Ready(s, Stall, Child), out item)
                && item.Kind == OwnedWireKind.NoUiReady && item.Child.AllZero, "ready-closed-shape");
            Require(OwnedRoleWire.TryReadResult(Final(s), out item)
                && item.Kind == OwnedWireKind.SupervisorFinal && item.Child.AllZero, "final-closed-shape");

            RefuseResult(null, "result-null");
            for (int size = 0; size < 192; ++size) RefuseResult(Resized(b, size), "result-truncated");
            RefuseResult(Resized(b, 193), "result-oversized");
            RefuseResult(Resized(b, 384), "result-oversized");
            RefuseResult(Changed(b, 0, 0), "result-magic");
            RefuseResult(Changed(b, 8, 2), "result-version");
            RefuseResult(Changed(b, 10, 2), "result-wrong-kind-role");
            RefuseResult(Changed(b, 10, 9), "result-unknown-role");
            RefuseResult(Changed(b, 12, 9), "result-unknown-kind");
            RefuseResult(Changed(b, 144, 9), "result-unknown-scenario");
            RefuseResult(Changed(b, 147, 1), "result-scenario-high-bits");
            RefuseResult(Changed(b, 148, 1), "result-kind-status");
            RefuseResult(Changed(b, 151, 1), "result-status-high-bits");
            RefuseResult(Changed(b, 188, 0), "result-uncommitted");
            RefuseResult(Changed(b, 189, 1), "result-invalid-commit");
            for (int i = 14; i < 16; ++i) RefuseResult(Changed(b, i, 1), "result-reserved");
            for (int i = 152; i < 188; ++i) RefuseResult(Changed(b, i, 1), "result-reserved");
            RefuseResult(Zeroed(b, 16, 16), "result-zero-run");
            RefuseResult(Zeroed(b, 32, 32), "result-zero-slot");
            RefuseResult(Zeroed(b, 64, 32), "result-zero-build");
            RefuseResult(Zeroed(b, 96, 4), "result-zero-producer");
            RefuseResult(Zeroed(b, 100, 4), "result-zero-producer-thread");
            RefuseResult(Zeroed(b, 104, 8), "result-zero-producer-birth");
            RefuseResult(Zeroed(b, 112, 4), "result-zero-child");
            RefuseResult(Zeroed(b, 116, 4), "result-zero-child-thread");
            RefuseResult(Zeroed(b, 120, 8), "result-zero-child-birth");
            RefuseResult(Word64(b, 128, 0), "result-zero-process-value");
            RefuseResult(Word64(b, 136, 0), "result-zero-thread-value");
            RefuseResult(Word64(b, 128, UInt64.MaxValue), "result-pseudo-value");
            RefuseResult(Word64(b, 136, UInt32.MaxValue), "result-sentinel-value");
            RefuseResult(Word64(b, 128, ThreadValue), "result-aliased-values");
            byte[] samePid = (byte[])b.Clone();
            Buffer.BlockCopy(samePid, 96, samePid, 112, 4);
            RefuseResult(samePid, "result-child-producer-pid-alias");
            byte[] sameTid = (byte[])b.Clone();
            Buffer.BlockCopy(sameTid, 100, sameTid, 116, 4);
            RefuseResult(sameTid, "result-child-producer-tid-alias");

            RefuseResult(Changed(Hello(s, Normal, Supervisor), 112, 1), "hello-child-data");
            RefuseResult(Changed(Ready(s, Normal, Child), 128, 1), "ready-child-value");
            RefuseResult(Changed(Final(s), 120, 1), "final-child-data");
            RefuseResult(Changed(Final(s), 144, 2), "stall-cannot-final");
            byte[] invalid;
            Require(!OwnedRoleWire.TryEncodeResult(OwnedWireRole.Supervisor, OwnedWireKind.ChildCreated,
                    Normal, OwnedWireStatus.Suspended, s.Run, s.Created, s.Build, Supervisor, Child,
                    ProcessValue, ProcessValue, out invalid) && invalid == null, "encode-refuses-aliased-values");
            Require(!OwnedRoleWire.TryEncodeResult(OwnedWireRole.Supervisor, OwnedWireKind.SupervisorFinal,
                    Stall, OwnedWireStatus.Completed, s.Run, s.Final, s.Build, Supervisor,
                    default(OwnWireIdentity), 0, 0, out invalid) && invalid == null, "encode-refuses-stall-final");
            Array.Clear(b, 0, b.Length);
            Require(parsed.Child.Same(Child) && parsed.MatchesSeals(s.Run, s.Created, s.Build),
                    "result-local-immutable-observation");
        }

        private static void NormalObservationsAreOneShot()
        {
            var s = new Seeds();
            var order = Order(s, Normal);
            Require(order.Phase == OwnObservationPhase.AwaitHello, "order-initial");
            Require(order.ObserveHello(Hello(s, Normal, Supervisor))
                && order.Phase == OwnObservationPhase.AwaitChildCreated, "order-hello");
            Require(order.ObserveCreated(Created(s, Normal), Child, ProcessValue, ThreadValue)
                && order.Phase == OwnObservationPhase.AwaitNoUiReady, "order-created");
            Require(order.ObserveReady(Ready(s, Normal, Child))
                && order.Phase == OwnObservationPhase.AwaitFinal, "order-ready");
            Require(order.ObserveFinal(Final(s))
                && order.Phase == OwnObservationPhase.AllExpectedRecordsObserved, "order-observations-matched");
            Require(!order.ObserveFinal(Final(s)) && order.Phase == OwnObservationPhase.Refused,
                    "order-repeated-final-refused");
            Require(!order.ObserveHello(Hello(s, Normal, Supervisor)), "order-no-rearm");

            order = Order(s, Normal);
            Require(order.ObserveHello(Hello(s, Normal, Supervisor)), "duplicate-setup");
            Require(!order.ObserveHello(Hello(s, Normal, Supervisor))
                && order.Phase == OwnObservationPhase.Refused, "order-duplicate-hello");
            Require(!order.ObserveCreated(Created(s, Normal), Child, ProcessValue, ThreadValue), "order-duplicate-terminal");
            order = Order(s, Normal);
            Require(!order.ObserveCreated(Created(s, Normal), Child, ProcessValue, ThreadValue)
                && order.Phase == OwnObservationPhase.Refused, "order-out-of-order");
            order = Order(s, Normal);
            Require(!order.ObserveFinal(Final(s)), "order-premature-final");
            order = Order(s, Normal);
            Require(order.ObserveHello(Hello(s, Normal, Supervisor))
                && order.ObserveCreated(Created(s, Normal), Child, ProcessValue, ThreadValue), "order-repeat-created-setup");
            Require(!order.ObserveCreated(Created(s, Normal), Child, ProcessValue, ThreadValue)
                && order.Phase == OwnObservationPhase.Refused, "order-duplicate-created");
            order = Order(s, Normal);
            Require(order.ObserveHello(Hello(s, Normal, Supervisor))
                && order.ObserveCreated(Created(s, Normal), Child, ProcessValue, ThreadValue)
                && order.ObserveReady(Ready(s, Normal, Child)), "order-repeat-ready-setup");
            Require(!order.ObserveReady(Ready(s, Normal, Child))
                && order.Phase == OwnObservationPhase.Refused, "order-duplicate-ready");
        }

        private static void WrongSealsAndIndependentIdentitiesRefuse()
        {
            var s = new Seeds();
            byte[] hello = Hello(s, Normal, Supervisor);
            foreach (int offset in new int[] { 16, 32, 64 })
            {
                var order = Order(s, Normal);
                Require(!order.ObserveHello(Changed(hello, offset, 119))
                    && order.Phase == OwnObservationPhase.Refused, "order-wrong-run-slot-build");
                Require(!order.ObserveHello(hello), "order-wrong-seal-terminal");
            }
            var o = Order(s, Normal);
            Require(!o.ObserveHello(Hello(s, Normal, Other)), "order-wrong-supervisor");
            o = Order(s, Normal);
            Require(!o.ObserveHello(Hello(s, Stall, Supervisor)), "order-wrong-scenario");
            o = Order(s, Normal);
            Require(o.ObserveHello(hello), "child-identity-setup");
            Require(!o.ObserveCreated(Created(s, Normal), Other, ProcessValue, ThreadValue)
                && o.Phase == OwnObservationPhase.Refused, "order-child-independent-identity");
            o = Order(s, Normal);
            Require(o.ObserveHello(hello), "child-value-setup");
            Require(!o.ObserveCreated(Created(s, Normal), Child, ProcessValue + 1, ThreadValue),
                    "order-child-independent-process-value");
            o = Order(s, Normal);
            Require(o.ObserveHello(hello), "child-thread-value-setup");
            Require(!o.ObserveCreated(Created(s, Normal), Child, ProcessValue, ThreadValue + 1),
                    "order-child-independent-thread-value");
            o = Order(s, Normal);
            Require(o.ObserveHello(hello) && o.ObserveCreated(Created(s, Normal), Child, ProcessValue, ThreadValue),
                    "ready-identity-setup");
            Require(!o.ObserveReady(Ready(s, Normal, Other)), "order-ready-wrong-actual-child");
        }

        private static void SlotSeedsAndRetirementCannotBeReused()
        {
            var s = new Seeds();
            OwnedRoleObservationOrder o;
            Require(!OwnedRoleObservationOrder.TryCreate(Normal, s.Run, s.Build, Supervisor,
                    s.Hello, s.Hello, s.Ready, s.Final, out o) && o == null, "order-duplicate-slot");
            Require(!OwnedRoleObservationOrder.TryCreate(Normal, s.Run, s.Build, Supervisor,
                    s.Hello, s.Created, s.Ready, null, out o) && o == null, "order-missing-final-slot");
            Require(!OwnedRoleObservationOrder.TryCreate(Stall, s.Run, s.Build, Supervisor,
                    s.Hello, s.Created, s.Ready, s.Final, out o) && o == null, "stall-unexpected-final-slot");
            Require(!OwnedRoleObservationOrder.TryCreate((OwnedWireScenario)9, s.Run, s.Build, Supervisor,
                    s.Hello, s.Created, s.Ready, s.Final, out o) && o == null, "order-unknown-scenario");
            Require(!OwnedRoleObservationOrder.TryCreate(Normal, new byte[16], s.Build, Supervisor,
                    s.Hello, s.Created, s.Ready, s.Final, out o) && o == null, "order-zero-run");
            byte[] h = Hello(s, Normal, Supervisor);
            byte[] c = Created(s, Normal);
            byte[] r = Ready(s, Normal, Child);
            byte[] f = Final(s);
            o = Order(s, Normal);
            // The trusted expectation owns a private clone, not the later
            // caller's arrays.
            Array.Clear(s.Run, 0, s.Run.Length);
            Array.Clear(s.Build, 0, s.Build.Length);
            Array.Clear(s.Hello, 0, s.Hello.Length);
            Array.Clear(s.Created, 0, s.Created.Length);
            Array.Clear(s.Ready, 0, s.Ready.Length);
            Array.Clear(s.Final, 0, s.Final.Length);
            Require(o.ObserveHello(h) && o.ObserveCreated(c, Child, ProcessValue, ThreadValue)
                && o.ObserveReady(r) && o.ObserveFinal(f), "order-owned-expectation-clone");
            o.Retire();
            Require(o.Phase == OwnObservationPhase.Retired && !o.ObserveHello(h)
                && o.Phase == OwnObservationPhase.Retired, "order-retire-terminal");

            s = new Seeds();
            o = Order(s, Stall);
            o.Retire();
            Require(!o.ObserveHello(Hello(s, Stall, Supervisor)) && o.Phase == OwnObservationPhase.Retired,
                    "order-expiry-before-first-message");
            o = Order(s, Stall);
            Require(o.ObserveHello(Hello(s, Stall, Supervisor))
                && o.ObserveCreated(Created(s, Stall), Child, ProcessValue, ThreadValue)
                && o.ObserveReady(Ready(s, Stall, Child))
                && o.Phase == OwnObservationPhase.AwaitExternalExpiry, "stall-await-external-expiry");
            Require(!o.ObserveFinal(Final(s)) && o.Phase == OwnObservationPhase.Refused,
                    "stall-no-worker-final-proof");
            o = Order(s, Stall);
            Require(o.ObserveHello(Hello(s, Stall, Supervisor))
                && o.ObserveCreated(Created(s, Stall), Child, ProcessValue, ThreadValue)
                && o.ObserveReady(Ready(s, Stall, Child)), "stall-retire-setup");
            o.Retire();
            Require(o.Phase == OwnObservationPhase.Retired && !o.ObserveReady(Ready(s, Stall, Child)),
                    "stall-retired-no-replay");
        }

        internal static void VerifyPureCases()
        {
            CommandsAreBoundedAndExact();
            CommandsAreOneUseAndRetirable();
            ResultsAreBoundedClosedAndExact();
            NormalObservationsAreOneShot();
            WrongSealsAndIndependentIdentitiesRefuse();
            SlotSeedsAndRetirementCannotBeReused();
        }
    }
}
