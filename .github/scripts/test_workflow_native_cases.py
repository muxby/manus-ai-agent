"""Fixture oracle tests only. No installed app, provider, network or native actions."""
import copy
import json
import unittest

from workflow_native_cases import (
    SOURCE, TARGET, SOURCE_KINDS, TARGET_KINDS, COMBINED_KINDS, INPUT_SIX, INPUT_NINE,
    OPERATIONS, NORMALIZE, REPEAT, COUNT, PRESET_NAME, SOURCE_CANARY,
    WorkflowNativeError, chain_fixture, saved_chain, saved_preset, check_combined_ids,
)


def encoded(value):
    return json.dumps(value, separators=(",", ":"))


def combined():
    return chain_fixture((("input", "UserMessage"), ("normalize", "NormalizeWhitespace"),
                          ("newRepeat", "Loop"), ("newCount", "ToolCall")))


def library(graph=SOURCE):
    return {"version": 1, "entries": [{"name": PRESET_NAME, "diagram": encoded(graph)}]}


class WorkflowNativeOracle(unittest.TestCase):
    def test_exact_expected_saved_chains_and_fresh_instances(self):
        self.assertEqual(saved_chain(encoded(SOURCE), SOURCE_KINDS),
                         ("sourceRoot", "sourceRepeat", "sourceCount"))
        self.assertEqual(saved_chain(encoded(TARGET), TARGET_KINDS), ("input", "normalize"))
        self.assertEqual(check_combined_ids(encoded(combined())),
                         ("input", "normalize", "newRepeat", "newCount"))
        self.assertEqual(saved_preset(encoded(library())), ("sourceRoot", "sourceRepeat", "sourceCount"))

    def test_runtime_result_and_input_canaries_cannot_be_saved(self):
        for key, value in (("runText", SOURCE_CANARY), ("result", "not part of diagram"), ("approval", True)):
            with self.subTest(key=key):
                altered = copy.deepcopy(SOURCE)
                altered[key] = value
                with self.assertRaises(WorkflowNativeError):
                    saved_chain(encoded(altered), SOURCE_KINDS)
        altered = copy.deepcopy(SOURCE)
        altered["nodes"][1]["data"]["label"] = INPUT_SIX
        with self.assertRaisesRegex(WorkflowNativeError, "run-text-in-saved-preset"):
            saved_preset(encoded(library(altered)))

    def test_wrong_copy_count_cannot_satisfy_fixture(self):
        for count in (2, 4, True, "3", None):
            with self.subTest(count=count):
                altered = combined()
                altered["nodes"][2]["data"]["repeatCount"] = count
                with self.assertRaisesRegex(WorkflowNativeError, "saved-copy-count"):
                    check_combined_ids(encoded(altered))

    def test_wrong_chain_order_or_cycle_cannot_satisfy_fixture(self):
        reordered = chain_fixture((("input", "UserMessage"), ("normalize", "NormalizeWhitespace"),
                                   ("newCount", "ToolCall"), ("newRepeat", "Loop")))
        with self.assertRaisesRegex(WorkflowNativeError, "saved-chain-order"):
            check_combined_ids(encoded(reordered))
        cyclic = combined()
        cyclic["edges"][2]["target"] = "input"
        with self.assertRaisesRegex(WorkflowNativeError, "saved-root-has-parent"):
            check_combined_ids(encoded(cyclic))

    def test_copied_source_ids_must_not_be_reused(self):
        reused = chain_fixture((("input", "UserMessage"), ("normalize", "NormalizeWhitespace"),
                                ("sourceRepeat", "Loop"), ("sourceCount", "ToolCall")))
        self.assertEqual(saved_chain(encoded(reused), COMBINED_KINDS)[-2:], ("sourceRepeat", "sourceCount"))
        with self.assertRaisesRegex(WorkflowNativeError, "inserted-steps-not-fresh-visible-copies"):
            check_combined_ids(encoded(reused))

    def test_malformed_or_unsupported_storage_rejected(self):
        for raw in (None, "", "notjson", "[]", '{"version":2,"nodes":[],"edges":[]}', "x" * (256 * 1024 + 1)):
            with self.subTest(raw_type=type(raw).__name__):
                with self.assertRaises(WorkflowNativeError):
                    saved_chain(raw, COMBINED_KINDS)
        for mutate in (lambda g: g["nodes"][0]["position"].update({"z": 1}),
                       lambda g: g["edges"][0].update({"targetHandle": "first"}),
                       lambda g: g["edges"][0].update({"animated": "true"}),
                       lambda g: g["nodes"][1].update({"id": g["nodes"][0]["id"]})):
            altered = combined()
            mutate(altered)
            with self.assertRaises(WorkflowNativeError):
                check_combined_ids(encoded(altered))

    def test_preset_identity_and_only_one_saved_copy(self):
        renamed = library()
        renamed["entries"][0]["name"] = "Other"
        with self.assertRaisesRegex(WorkflowNativeError, "saved-preset-identity"):
            saved_preset(encoded(renamed))
        duplicate = library()
        duplicate["entries"].append(duplicate["entries"][0])
        with self.assertRaisesRegex(WorkflowNativeError, "saved-preset-envelope"):
            saved_preset(encoded(duplicate))

    def test_fixture_count_oracle_and_approval_order(self):
        # Independent simple Python whitespace oracle; this never runs an app
        # tool, and does not count as native workflow or model acceptance.
        self.assertEqual(len(INPUT_SIX.split()) * 3, 6)
        self.assertEqual(len(INPUT_NINE.split()) * 3, 9)
        self.assertEqual(OPERATIONS, ((NORMALIZE, None), (REPEAT, "Copy 2 of 3."),
                                      (REPEAT, "Copy 3 of 3."), (COUNT, None)))


if __name__ == "__main__":
    unittest.main()
