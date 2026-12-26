"""Pure checks for the held installed workspace fixture.

No browser/desktop, file operations, server, model, native IPC or external calls.
"""
import ast
import inspect
import json
import stat
from types import SimpleNamespace
import unittest

from workspace_native_cases import (
    BODY, COLLISION_ERROR, DENIED_DETAILS, DENIED_TERMINAL, EXPECTED_WORKSPACE_REQUESTS,
    FIXTURE_FINAL, REJECTED_STEP, TARGET, FIXTURE_ACTIVE_CAP, FIXTURE_WORKER_CAP, FIXTURE_ENDPOINT,
    FixtureDrainError, FixtureWorkerLedger, OwnedFixtureServer, OwnedWorkspaceFixture,
    assert_consent_modal_state, assert_file_preview_state, assert_fixture_file_identity,
    assert_fixture_requests, assert_unoffered_write_events, assert_write_terminal,
    assert_listener_identity, assert_listener_backlog_state, configure_fixture, drain_remaining,
    expected_file_preview, fixture_provider, require_fixture_ui_owner, run_workspace_cases, workspace_observation_matches,
)


def event(kind, **data):
    return {"type": kind, **data}


def tool_events(success, detail, terminal):
    return [
        event("tool_call", label="Tool: Workspace.createText"),
        event("tool_result", label="Result: Workspace.createText", success=success, detail=detail),
        terminal,
    ]


class WorkspaceFixtureOracles(unittest.TestCase):
    def preview(self, text=BODY, **changes):
        value, notice = expected_file_preview(text)
        state = dict(value=value, read_only=True, visible=True,
                     described_by="permission-file-preview-format", format_visible=True,
                     format_notice=notice)
        state.update(changes)
        assert_file_preview_state(text, **state)

    def test_literal_preview_exact_unicode_percent_and_lf(self):
        self.assertEqual(expected_file_preview(BODY),
                         (BODY, "Read-only exact text. Scroll to review the entire value."))
        self.preview()
        for wrong in (BODY.rstrip(), BODY.replace("\n", "\r\n"), BODY.replace("%", "%%"), "lie"):
            with self.subTest(wrong=wrong), self.assertRaises(RuntimeError):
                self.preview(value=wrong)

    def test_crlf_cr_escapes_reversible_without_normalization(self):
        text = 'CRLF\r\nCR\rUnicode café\\ "quoted"\t\n'
        wanted = '"CRLF\\r\\nCR\\rUnicode café\\\\ \\"quoted\\"\\t\\n"'
        value, notice = expected_file_preview(text)
        self.assertEqual(value, wanted)
        self.assertEqual(json.loads(value), text)
        self.assertEqual(notice, "Read-only JSON string notation preserves the exact carriage return and line feed positions. The file contents are unchanged.")
        self.preview(text)
        with self.assertRaises(RuntimeError):
            self.preview(text, value=text.replace("\r", ""))

    def test_empty_requires_empty_format(self):
        self.assertEqual(expected_file_preview(""), ("", "Empty text file (0 bytes)."))
        self.preview("")
        with self.assertRaises(RuntimeError):
            self.preview("", format_notice="Read-only exact text. Scroll to review the entire value.")

    def test_visible_readonly_exact_format_relationship_required(self):
        for bad in (dict(read_only=False), dict(read_only="true"), dict(visible=False),
                    dict(format_visible=False), dict(described_by="other"),
                    dict(format_notice="Read-only exact text.")):
            with self.subTest(bad=bad), self.assertRaises(RuntimeError):
                self.preview(**bad)

    def test_same_byte_replacement_cannot_satisfy_original_file_identity(self):
        original = SimpleNamespace(st_dev=10, st_ino=20, st_mode=stat.S_IFREG | 0o600)
        captured = assert_fixture_file_identity(original, None)
        self.assertEqual(captured, (10, 20))
        self.assertEqual(assert_fixture_file_identity(original, captured), captured)
        for replacement in (
            SimpleNamespace(st_dev=10, st_ino=21, st_mode=stat.S_IFREG | 0o600),
            SimpleNamespace(st_dev=11, st_ino=20, st_mode=stat.S_IFREG | 0o600),
            SimpleNamespace(st_dev=10, st_ino=20, st_mode=stat.S_IFLNK | 0o777),
        ):
            # Matching text cannot excuse different opened-file identity.
            with self.subTest(replacement=replacement), self.assertRaises(RuntimeError):
                assert_fixture_file_identity(replacement, captured)
        with self.assertRaises(RuntimeError):
            assert_fixture_file_identity(SimpleNamespace(st_dev=10, st_ino=20, st_mode=stat.S_IFDIR), None)

    def test_consent_requires_global_unique_current_open_visible_modal(self):
        assert_consent_modal_state([("current", True, True)], "current")
        for wrong in ([], [("prior", True, True)], [("current", False, True)],
                      [("current", True, False)], [("current", "true", True)],
                      [("current", True, True), ("prior", True, True)],
                      [("prior", False, False), ("current", True, True)],
                      [("current", True, True), ("current", True, True)]):
            with self.subTest(wrong=wrong), self.assertRaises(RuntimeError):
                assert_consent_modal_state(wrong, "current")

    def test_no_native_confirmation_before_in_app_choice_source_order(self):
        # Static source check only: the exact shared UI path revalidates the
        # current modal, then the existing native absence guard must succeed
        # immediately before the actual choice. No WebDriver or desktop call.
        root = ast.parse(inspect.getsource(run_workspace_cases))
        approval = next(node for node in ast.walk(root)
                        if isinstance(node, ast.FunctionDef) and node.name == "approval")
        def called_by(statement, expression):
            return (isinstance(statement, ast.Expr) and isinstance(statement.value, ast.Call)
                    and ast.unparse(statement.value.func) == expression)
        indices = [idx for idx, statement in enumerate(approval.body) if called_by(statement, "control.click")]
        self.assertEqual(len(indices), 1)
        click_index = indices[0]
        self.assertGreaterEqual(click_index, 2)
        self.assertTrue(called_by(approval.body[click_index - 2], "verify_current_consent"))
        self.assertTrue(called_by(approval.body[click_index - 1], "dialogs.assert_none"))

    def test_exact_success_receipt_and_collision_only(self):
        receipt = json.dumps({"name": TARGET, "bytes": len(BODY.encode("utf-8"))})
        self.assertTrue(workspace_observation_matches(receipt, "WORKSPACE_SMOKE_CREATE"))
        self.assertTrue(workspace_observation_matches(COLLISION_ERROR, "WORKSPACE_SMOKE_COLLISION"))
        for bad in ('{}', '[]', 'invalid', json.dumps({"name": TARGET, "bytes": len(BODY)}),
                    json.dumps({"name": TARGET, "bytes": True}),
                    '{"name":"wrong","name":'+json.dumps(TARGET)+',"bytes":'+str(len(BODY.encode("utf-8")))+'}',
                    json.dumps({"name": "other.txt", "bytes": len(BODY.encode("utf-8"))}),
                    json.dumps({"name": TARGET, "bytes": len(BODY.encode("utf-8")), "extra": "no"})):
            with self.subTest(bad=bad):
                self.assertFalse(workspace_observation_matches(bad, "WORKSPACE_SMOKE_CREATE"))
        self.assertFalse(workspace_observation_matches(receipt, "WORKSPACE_SMOKE_APP_DENY"))
        self.assertFalse(workspace_observation_matches(COLLISION_ERROR, "WORKSPACE_SMOKE_NATIVE_NO"))
        self.assertFalse(workspace_observation_matches("already exists", "WORKSPACE_SMOKE_COLLISION"))

    def test_exact_fixture_sequence_counts_order_and_invalid_attempt(self):
        expected = ["WORKSPACE_SMOKE_APP_DENY", "WORKSPACE_SMOKE_CREATE", "observation"]
        assert_fixture_requests(expected.copy(), expected)
        self.assertEqual(len(EXPECTED_WORKSPACE_REQUESTS), 13)
        self.assertEqual(EXPECTED_WORKSPACE_REQUESTS.count("observation"), 2)
        for bad in (expected[:-1], expected + ["observation"], expected[::-1],
                    ["invalid-post"] + expected):
            with self.subTest(bad=bad), self.assertRaises(RuntimeError):
                assert_fixture_requests(bad, expected)

    def test_deny_native_no_stop_no_final_no_duplicate(self):
        for reason in ("permission denied", "native confirmation was not granted"):
            good = tool_events(False, DENIED_DETAILS[reason],
                               event("error", detail=DENIED_TERMINAL))
            self.assertTrue(assert_write_terminal(good, success=False, reason=reason, denied=True))
            for bad in (good + [event("final_answer", detail=FIXTURE_FINAL)],
                        good[:2] + [event("final_answer", detail=FIXTURE_FINAL)],
                        good + [good[1]], good[1:], [good[1],good[0],good[2]],
                        good[:1] + [event("tool_result", label="Result: Workspace.createText",
                                          success=False, detail="Error: " + reason)] + good[2:],
                        good[:2] + [event("error", detail="wrong")]):
                with self.subTest(reason=reason, bad=bad), self.assertRaises(RuntimeError):
                    assert_write_terminal(bad, success=False, reason=reason, denied=True)
            self.assertFalse(assert_write_terminal(good[:2], success=False, reason=reason, denied=True))

    def test_success_and_collision_need_exact_receipt_and_fixture_final(self):
        observation = json.dumps({"name": TARGET, "bytes": len(BODY.encode("utf-8"))})
        for success, observed, reason in ((True, observation, ""), (False, COLLISION_ERROR, "already exists")):
            good = tool_events(success, observed, event("final_answer", detail=FIXTURE_FINAL))
            self.assertTrue(assert_write_terminal(good, success=success, reason=reason))
            for bad in (good + [good[0]], good[:2] + [event("final_answer", detail="fake success")],
                        good[:1] + [event("tool_result", label="Result: Workspace.createText",
                                          success=success, detail="wrong")] + good[2:],
                        good[:2] + [event("error", detail=DENIED_TERMINAL)]):
                with self.subTest(success=success, bad=bad), self.assertRaises(RuntimeError):
                    assert_write_terminal(bad, success=success, reason=reason)

    def test_revoke_and_reload_require_exact_protocol_rejection_no_tool_or_final(self):
        good = [event("self_correction"), event("self_correction"), event("error", detail=REJECTED_STEP)]
        self.assertTrue(assert_unoffered_write_events(good))
        self.assertFalse(assert_unoffered_write_events(good[:2]))
        for bad in (good[1:], good + [event("self_correction")], good + [event("tool_call")],
                    good + [event("tool_result")], good + [event("final_answer")],
                    good[:2] + [event("error", detail="wrong")]):
            with self.subTest(bad=bad), self.assertRaises(RuntimeError):
                assert_unoffered_write_events(bad)


class WorkspaceWorkerDrainOracles(unittest.TestCase):
    """Pure fake-token witnesses. No server, socket, thread, app, model or driver."""
    def register(self, ledger, request=None, thread=None):
        request = object() if request is None else request
        thread = object() if thread is None else thread
        record = ledger.register(request, lambda ticket: thread)
        self.assertIsNotNone(record)
        self.assertIs(record.request, request)
        self.assertIs(record.thread, thread)
        return record

    def begin(self, ledger, kind="post"):
        r = self.register(ledger)
        self.assertTrue(ledger.started(r.ticket, r.request, r.thread))
        self.assertTrue(ledger.begin(r.ticket, r.request, r.thread))
        self.assertTrue(ledger.permit_http(r.thread, r.request, kind, True))
        return r

    def complete(self, ledger, r, closed=True):
        return ledger.completed(r.ticket, r.request, r.thread, closed)

    def joined(self, ledger, r, alive=False, closed=True):
        return ledger.joined(r.ticket, r.request, r.thread, thread_alive=alive, socket_closed=closed)

    def ready(self, extra_http=False):
        ledger, records = FixtureWorkerLedger(), []
        if extra_http:
            for kind in ("preflight", "tag"):
                r = self.begin(ledger, kind)
                self.assertTrue(self.complete(ledger, r))
                records.append(r)
        for index, category in enumerate(EXPECTED_WORKSPACE_REQUESTS):
            r = self.begin(ledger)
            observation = None
            if category == "observation":
                prev = EXPECTED_WORKSPACE_REQUESTS[index - 1]
                observation = (json.dumps({"name": TARGET, "bytes": len(BODY.encode("utf-8"))})
                               if prev == "WORKSPACE_SMOKE_CREATE" else COLLISION_ERROR)
            self.assertTrue(ledger.record_post(r.thread, r.request, category, observation))
            self.assertTrue(self.complete(ledger, r))
            records.append(r)
        self.assertEqual(ledger.requests, list(EXPECTED_WORKSPACE_REQUESTS))
        return ledger, records

    def seal(self, ledger, witness=None, expected=EXPECTED_WORKSPACE_REQUESTS, exited=True):
        ledger.seal(ledger.requests if witness is None else witness, expected, owned_app_exited=exited)

    def receipt(self, ledger, witness=None, expected=EXPECTED_WORKSPACE_REQUESTS, **proof):
        flags = dict(listener_closed=True, listener_backlog_empty=True,
                     serving_thread_joined=True, shutdown_thread_joined=True)
        flags.update(proof)
        return ledger.final_receipt(ledger.requests if witness is None else witness, expected, **flags)

    def assert_failed(self, ledger, category, **proof):
        with self.assertRaises(FixtureDrainError) as caught:
            self.receipt(ledger, **proof)
        self.assertEqual(caught.exception.category, category)

    def test_exact_success_after_all_workers_joined_extra_http_separate(self):
        ledger, records = self.ready(extra_http=True)
        self.assertEqual(ledger.active_count(), 0)
        self.assertEqual(len(records), 15)
        self.seal(ledger)
        for r in records:
            self.assertTrue(self.joined(ledger, r))
        self.assertEqual(self.receipt(ledger), dict(fixture_worker_drain_verified=True,
            owned_app_exited=True, listener_closed=True, listener_backlog_empty=True,
            serving_thread_joined=True, shutdown_thread_joined=True,
            worker_total=15, worker_started=15, worker_completed=15, worker_joined=15,
            active_workers=0, fixture_chat_requests=13, fixture_observations=2,
            invalid_or_late_requests=0, expected_sequence_verified=True))
        self.assert_failed(ledger, "fixture-invariant")

    def test_pending_registration_counts_before_start_and_fast_worker(self):
        ledger = FixtureWorkerLedger()
        r = self.register(ledger)
        self.assertEqual(ledger.active_count(), 1)
        self.assertTrue(ledger.begin(r.ticket, r.request, r.thread))
        self.assertTrue(ledger.permit_http(r.thread, r.request, "tag", True))
        self.assertTrue(self.complete(ledger, r))
        self.assertTrue(ledger.started(r.ticket, r.request, r.thread))
        self.assertEqual(ledger.active_count(), 0)
        self.assertFalse(self.complete(ledger, r))
        self.assertEqual(ledger.failure, "worker-identity")

    def test_registration_start_failure_duplicate_socket_and_thread(self):
        ledger = FixtureWorkerLedger()
        r = self.register(ledger)
        ledger.start_failed(r.ticket, r.request, r.thread)
        self.assertEqual(ledger.failure, "worker-start")
        self.assertEqual(ledger.active_count(), 0)
        for use_socket in (True, False):
            ledger = FixtureWorkerLedger()
            r = self.register(ledger)
            request = r.request if use_socket else object()
            thread = object() if use_socket else r.thread
            self.assertIsNone(ledger.register(request, lambda _: thread))
            self.assertEqual(ledger.failure, "duplicate-accept" if use_socket else "worker-identity")

    def test_wrong_ticket_socket_thread_and_handler_cannot_record(self):
        for wrong in ("ticket", "socket", "thread"):
            ledger = FixtureWorkerLedger()
            r = self.register(ledger)
            self.assertFalse(ledger.begin(r.ticket + 1 if wrong == "ticket" else r.ticket,
                object() if wrong == "socket" else r.request, object() if wrong == "thread" else r.thread))
            self.assertEqual(ledger.failure, "worker-identity")
        for wrong in ("socket", "thread"):
            ledger = FixtureWorkerLedger()
            r = self.begin(ledger)
            self.assertFalse(ledger.record_post(object() if wrong == "thread" else r.thread,
                object() if wrong == "socket" else r.request, EXPECTED_WORKSPACE_REQUESTS[0]))
            self.assertEqual(ledger.failure, "handler-identity")
            self.assertEqual(ledger.requests, [])

    def test_finite_active_and_connection_caps(self):
        ledger = FixtureWorkerLedger()
        for _ in range(FIXTURE_ACTIVE_CAP):
            self.register(ledger)
        self.assertIsNone(ledger.register(object(), lambda _: object()))
        self.assertEqual(ledger.failure, "worker-cap")
        ledger = FixtureWorkerLedger()
        for _ in range(FIXTURE_WORKER_CAP):
            r = self.begin(ledger, "tag")
            self.assertTrue(self.complete(ledger, r))
        self.assertIsNone(ledger.register(object(), lambda _: object()))
        self.assertEqual(ledger.failure, "worker-cap")

    def test_unknown_http_duplicate_request_extra_post_and_invalid_post(self):
        ledger = FixtureWorkerLedger()
        r = self.begin(ledger, "tag")
        self.assertFalse(ledger.permit_http(r.thread, r.request, "post", True))
        self.assertEqual(ledger.failure, "unexpected-http")
        ledger = FixtureWorkerLedger()
        r = self.register(ledger)
        self.assertTrue(ledger.started(r.ticket, r.request, r.thread))
        self.assertTrue(ledger.begin(r.ticket, r.request, r.thread))
        self.assertFalse(ledger.permit_http(r.thread, r.request, "invalid", False))
        self.assertEqual(ledger.failure, "unexpected-http")
        ledger = FixtureWorkerLedger()
        r = self.begin(ledger)
        ledger.invalid_post(r.thread, r.request)
        self.assertEqual(ledger.failure, "invalid-post")
        self.assertEqual(ledger.requests, ["invalid-post"])
        ledger = FixtureWorkerLedger()
        r = self.begin(ledger)
        self.assertTrue(ledger.record_post(r.thread, r.request, EXPECTED_WORKSPACE_REQUESTS[0]))
        self.assertFalse(ledger.record_post(r.thread, r.request, EXPECTED_WORKSPACE_REQUESTS[1]))
        self.assertEqual(ledger.failure, "unexpected-post")
        ledger, _ = self.ready()
        r = self.begin(ledger)
        self.assertFalse(ledger.record_post(r.thread, r.request, EXPECTED_WORKSPACE_REQUESTS[-1]))
        self.assertEqual(ledger.failure, "unexpected-post")

    def test_wrong_observation_rejected_without_fake_final(self):
        ledger = FixtureWorkerLedger()
        for category in EXPECTED_WORKSPACE_REQUESTS[:3]:
            r = self.begin(ledger)
            self.assertTrue(ledger.record_post(r.thread, r.request, category))
            self.assertTrue(self.complete(ledger, r))
        r = self.begin(ledger)
        self.assertFalse(ledger.record_post(r.thread, r.request, "observation", "forged"))
        self.assertEqual(ledger.failure, "unexpected-post")
        self.assertEqual(ledger.requests, list(EXPECTED_WORKSPACE_REQUESTS[:3]))

    def test_seal_requires_actual_app_exit_exact_list_exact_expected_tuple(self):
        for case, category in (("exit", "app-exit-unverified"), ("copy", "witness-identity"),
                               ("expected", "receipt-sequence"), ("mutable-expected", "receipt-sequence")):
            ledger, records = self.ready()
            self.seal(ledger, witness=list(ledger.requests) if case == "copy" else None,
                      expected=(EXPECTED_WORKSPACE_REQUESTS[:-1] if case == "expected" else
                                list(EXPECTED_WORKSPACE_REQUESTS) if case == "mutable-expected" else
                                EXPECTED_WORKSPACE_REQUESTS), exited=case != "exit")
            for r in records:
                self.assertTrue(self.joined(ledger, r))
            self.assert_failed(ledger, category)

    def test_late_accept_or_pending_start_or_record_after_seal(self):
        ledger, records = self.ready()
        self.seal(ledger)
        self.assertIsNone(ledger.register(object(), lambda _: object()))
        for r in records:
            self.assertTrue(self.joined(ledger, r))
        self.assert_failed(ledger, "late-accept")
        ledger, _ = self.ready()
        pending = self.register(ledger)
        self.seal(ledger)
        self.assertFalse(ledger.begin(pending.ticket, pending.request, pending.thread))
        self.assertEqual(ledger.failure, "late-worker")
        ledger, _ = self.ready()
        r = self.begin(ledger, "tag")
        self.seal(ledger)
        self.assertFalse(ledger.record_post(r.thread, r.request, "observation", "late"))
        self.assertEqual(ledger.failure, "late-request")
        self.assertEqual(ledger.requests, list(EXPECTED_WORKSPACE_REQUESTS))

    def test_socket_closed_active_zero_alone_not_join_and_false_close(self):
        ledger, _ = self.ready()
        self.seal(ledger)
        self.assertEqual(ledger.active_count(), 0)
        self.assert_failed(ledger, "workers-not-settled")
        for alive, closed in ((True, True), (False, False)):
            ledger, records = self.ready()
            self.seal(ledger)
            self.assertFalse(self.joined(ledger, records[0], alive=alive, closed=closed))
            self.assert_failed(ledger, "worker-join")
        ledger = FixtureWorkerLedger()
        r = self.begin(ledger, "tag")
        self.assertFalse(self.complete(ledger, r, closed=False))
        self.assertEqual(ledger.failure, "worker-socket")

    def test_listener_and_join_proofs_required_and_no_repeat_seal(self):
        for flag in ("listener_closed", "listener_backlog_empty", "serving_thread_joined", "shutdown_thread_joined"):
            ledger, records = self.ready()
            self.seal(ledger)
            for r in records:
                self.assertTrue(self.joined(ledger, r))
            self.assert_failed(ledger, "listener-backlog-unverified" if flag == "listener_backlog_empty"
                               else "workers-not-settled", **{flag: False})
        ledger, _ = self.ready()
        self.seal(ledger)
        self.seal(ledger)
        self.assertEqual(ledger.failure, "repeated-seal")

    def test_witness_mutation_or_equal_replacement_at_final_drain(self):
        for operation, category in (("mutation", "witness-mutated"), ("copy", "witness-identity")):
            ledger, records = self.ready()
            self.seal(ledger)
            for r in records:
                self.assertTrue(self.joined(ledger, r))
            witness = ledger.requests
            if operation == "mutation":
                witness[0] = "invalid-post"
            else:
                witness = list(witness)
            self.assert_failed(ledger, category, witness=witness)
        ledger, _ = self.ready()
        ledger.requests.pop()
        self.seal(ledger)
        self.assertEqual(ledger.failure, "witness-mutated")

    def test_exact_open_witness_before_ui_missing_owner_copy_mutation_sealed(self):
        ledger = FixtureWorkerLedger()
        ledger.assert_open_witness(ledger.requests)
        with self.assertRaises(FixtureDrainError) as caught:
            ledger.assert_open_witness(list(ledger.requests))
        self.assertEqual(caught.exception.category, "witness-identity")
        ledger = FixtureWorkerLedger()
        ledger.requests.append("fake")
        with self.assertRaises(FixtureDrainError) as caught:
            ledger.assert_open_witness(ledger.requests)
        self.assertEqual(caught.exception.category, "witness-mutated")
        ledger, _ = self.ready()
        self.seal(ledger)
        with self.assertRaises(FixtureDrainError) as caught:
            ledger.assert_open_witness(ledger.requests)
        self.assertEqual(caught.exception.category, "fixture-not-open")
        with self.assertRaises(FixtureDrainError) as caught:
            require_fixture_ui_owner(object(), [])
        self.assertEqual(caught.exception.category, "ui-owner")

    def test_exact_owned_listener_identity_empty_backlog_and_pending_or_unverified(self):
        listener = object()
        assert_listener_identity(listener, listener, 12, 12, FIXTURE_ENDPOINT)
        for actual, fd, address in ((object(), 12, FIXTURE_ENDPOINT), (listener, 11, FIXTURE_ENDPOINT),
                                     (listener, -1, FIXTURE_ENDPOINT), (listener, 12, ("127.0.0.1", 11435))):
            with self.assertRaises(FixtureDrainError) as caught:
                assert_listener_identity(actual, listener, fd, 12, address)
            self.assertEqual(caught.exception.category, "listener-identity")
        clean = dict(owned_app_exited=True, serving_joined=True, readable=[], exceptional=[], remaining=1.0)
        assert_listener_backlog_state(**clean)
        for changes, category in ((dict(readable=[listener]), "listener-backlog-pending"),
                                  (dict(exceptional=[listener]), "listener-backlog-pending"),
                                  (dict(owned_app_exited=False), "listener-backlog-unverified"),
                                  (dict(serving_joined=False), "listener-backlog-unverified"),
                                  (dict(remaining=0), "listener-backlog-unverified")):
            with self.assertRaises(FixtureDrainError) as caught:
                assert_listener_backlog_state(**(clean | changes))
            self.assertEqual(caught.exception.category, category)

    def test_single_absolute_budget_closed_provider_and_static_actual_integration(self):
        self.assertEqual([drain_remaining(10.0, lambda t=t: t) for t in (2.0, 7.0, 10.0, 11.0)],
                         [8.0, 3.0, 0.0, 0.0])
        final = inspect.getsource(OwnedWorkspaceFixture.finalize)
        self.assertLess(final.index("self.assert_ui_owner"), final.index("self.ledger.seal"))
        self.assertLess(final.index("self.ledger.seal"), final.index("self._bounded_drain"))
        self.assertLess(final.index("self._bounded_drain"), final.index("self.ledger.final_receipt"))
        probe = inspect.getsource(OwnedWorkspaceFixture._probe_listener_backlog)
        self.assertLess(probe.index("self.assert_listener()"), probe.index("select.select"))
        self.assertIn("select.select([self.listener], [], [self.listener], 0)", probe)
        self.assertNotIn(".accept(", probe)
        self.assertNotIn(".recv(", probe)
        drain = inspect.getsource(OwnedWorkspaceFixture._bounded_drain)
        self.assertLess(drain.index("self.serving.join("), drain.index("self._probe_listener_backlog("))
        self.assertLess(drain.index("self._probe_listener_backlog("), drain.index("close_listener_once()", drain.index("self._probe_listener_backlog(")))
        register = inspect.getsource(OwnedFixtureServer.process_request)
        self.assertLess(register.index("self.ledger.register"), register.index("record.thread.start()"))
        worker = inspect.getsource(OwnedFixtureServer.run_owned_worker)
        self.assertIn("ThreadingHTTPServer.process_request_thread", worker)
        self.assertIn("self.ledger.completed", worker)
        old = ast.parse(inspect.getsource(fixture_provider))
        self.assertIsInstance(old.body[0].body[1], ast.Raise)

    def test_actual_setup_and_task_actions_recheck_exact_owner_witness(self):
        setup = inspect.getsource(configure_fixture)
        self.assertIn("require_fixture_ui_owner(fixture_owner, fixture_requests)", setup)
        self.assertIn("guard()\n        control.click()", setup)
        self.assertIn("guard()\n    Select(choose)", setup)
        cases = inspect.getsource(run_workspace_cases)
        self.assertIn("require_fixture_ui_owner(fixture_owner, fixture_requests)", cases)
        self.assertIn("guard_ui()\n            control.click()", cases)
        self.assertIn("guard_ui()\n            editor.send_keys", cases)
        self.assertIn("require_fixture_ui_owner(fixture_owner, fixture_requests)\n            dialogs.pick(folder)", cases)
        self.assertIn("require_fixture_ui_owner(fixture_owner, fixture_requests)\n                    dialogs.confirm", cases)
        self.assertIn("guard_ui()\n        disconnect.click()", cases)
        self.assertIn("guard_ui()\n        driver.refresh()", cases)


if __name__ == "__main__":
    unittest.main()
