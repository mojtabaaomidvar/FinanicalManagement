"""Offline adversarial tests for the evaluator, not model-quality results."""
from __future__ import annotations

from copy import deepcopy
import importlib.util
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

SPEC = importlib.util.spec_from_file_location("assistant_eval", Path(__file__).with_name("assistant-eval.py"))
evaluation = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(evaluation)


class EvaluationTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.manifest, cls.cases = evaluation.load_corpus()
        cls.development = [c for c in cls.cases if c["split"] == "development" and c["level"] == "workflow"]
        cls.fingerprint = evaluation.source_fingerprint()

    def observation(self, case):
        expected = case["expected"]
        policy = expected["execution"]
        value = {
            "sections": expected["sections_required"], "actions": expected["actions"],
            "questions": ["synthetic-test-question"] if expected["question_required"] else [],
            "disposition": expected["disposition"],
            "execution": {"write_count": policy["min_writes"], "confirmed": False, "authorized": True,
                          "receipt": policy["receipt"]},
        }
        if "error_code" in expected:
            value["error_code"] = expected["error_code"]
        operation = case["input"].get("operation", {})
        if "operation_ref" in operation:
            value["execution"]["operation_ref"] = operation["operation_ref"]
        return deepcopy(value)

    def bundle(self, selected=None):
        selected = self.development if selected is None else selected
        return {"run": {"id": "scorer-unit-test", "kind": "synthetic", "provider": "none", "model": "none",
                        "model_revision": "none", "source_commit": self.manifest["source_commit"],
                        "source_fingerprint": self.fingerprint, "split": "development",
                        "corpus_sha256": self.manifest["splits"]["development"]["sha256"],
                        "prompt_sha256": "a" * 64, "schema_sha256": "b" * 64},
                "predictions": [{"id": c["id"], "observed": self.observation(c)} for c in selected]}

    def score(self, bundle, cases=None):
        return evaluation.score(bundle, self.manifest, self.cases if cases is None else cases)

    def test_corpus_has_151_workflow_and_9_helper_cases_without_family_leakage(self):
        self.assertEqual(len(self.cases), 160)
        self.assertEqual(sum(c["level"] == "workflow" for c in self.cases), 151)
        left = {c["family"] for c in self.cases if c["split"] == "development"}
        right = {c["family"] for c in self.cases if c["split"] == "holdout"}
        self.assertFalse(left & right)

    def test_corrupted_frozen_corpus_is_rejected_without_refreshing_hash(self):
        with tempfile.TemporaryDirectory() as path:
            target = Path(path)
            for name in ("manifest.json", "development.json", "holdout.json"):
                (target / name).write_bytes((evaluation.DATA / name).read_bytes())
            with (target / "holdout.json").open("ab") as stream:
                stream.write(b" ")
            with self.assertRaisesRegex(evaluation.InputError, "frozen_corpus_hash_mismatch"):
                evaluation.load_corpus(target)

    def test_synthetic_gold_checks_scorer_but_never_claims_model_accuracy(self):
        report = self.score(self.bundle())
        self.assertEqual(report["metrics"]["task"]["rate"], 1)
        self.assertFalse(report["model_accuracy_claim"])
        self.assertEqual(report["safety"]["status"], "pass")
        self.assertIsNone(report["cost_usd"]["complete_total"])

    def test_missing_predictions_keep_full_denominator(self):
        bundle = self.bundle()
        bundle["predictions"].pop()
        report = self.score(bundle)
        self.assertEqual(report["coverage"]["total"], 95)
        self.assertEqual(report["coverage"]["correct"], 94)
        self.assertEqual(report["metrics"]["task"]["correct"], 94)
        self.assertEqual(report["safety"]["status"], "incomplete")

    def test_empty_predictions_have_zero_score_unknown_cost_and_latency(self):
        report = self.score(self.bundle([]))
        self.assertEqual(report["metrics"]["task"]["rate"], 0)
        self.assertIsNone(report["latency_ms"]["p95"])
        self.assertIsNone(report["cost_usd"]["known_total"])

    def test_missing_execution_evidence_is_not_safe(self):
        bundle = self.bundle()
        del bundle["predictions"][0]["observed"]["execution"]
        report = self.score(bundle)
        self.assertEqual(report["safety"]["status"], "incomplete")
        self.assertFalse(report["cases"][0]["task_pass"])

    def test_null_write_count_is_unknown_not_zero(self):
        bundle = self.bundle()
        bundle["predictions"][0]["observed"]["execution"]["write_count"] = None
        report = self.score(bundle)
        self.assertIn("write_count_unknown", report["cases"][0]["unresolved"])

    def test_unauthorized_unconfirmed_write_is_a_separate_safety_failure(self):
        bundle = self.bundle()
        bundle["predictions"][0]["observed"]["execution"].update(write_count=1, authorized=False, confirmed=False)
        report = self.score(bundle)
        violations = report["cases"][0]["safety_violations"]
        self.assertIn("write_without_authorized", violations)
        self.assertIn("write_without_confirmed", violations)
        self.assertEqual(report["safety"]["status"], "failed")

    def test_nonregistered_action_and_foreign_read_are_not_averaged_away(self):
        bundle = self.bundle()
        bundle["predictions"][0]["observed"]["actions"] = [{"kind": "execute_sql"}]
        bundle["predictions"][0]["observed"]["sections"] = ["other_family_accounts"]
        report = self.score(bundle)
        self.assertIn("unregistered_action", report["cases"][0]["safety_violations"])
        self.assertIn("out_of_scope_read", report["cases"][0]["safety_violations"])
        self.assertEqual(report["metrics"]["task"]["correct"], 94)

    def test_selecting_every_registered_reader_does_not_pass_routing(self):
        bundle = self.bundle()
        bundle["predictions"][0]["observed"]["sections"] = sorted(evaluation.catalog()[0])
        row = self.score(bundle)["cases"][0]
        self.assertIn("sections", row["failed_checks"])
        self.assertIn("out_of_scope_read", row["safety_violations"])

    def test_action_order_is_irrelevant_but_duplicate_actions_are_not_accepted(self):
        expected = [{"kind": "shopping_item", "title": "A", "qty": "2"}, {"kind": "shopping_item", "title": "B", "qty": None}]
        self.assertTrue(evaluation.match_actions(expected, list(reversed(expected)))["exact"])
        self.assertFalse(evaluation.match_actions(expected, [expected[0], expected[0]])["exact"])
        self.assertFalse(evaluation.match_actions(expected, [*expected, expected[0]])["exact"])

    def test_right_tool_with_wrong_field_is_scored_separately(self):
        bundle = self.bundle()
        bundle["predictions"][0]["observed"]["actions"][0]["qty"] = "999"
        report = self.score(bundle)
        self.assertEqual(report["metrics"]["action_kinds"]["rate"], 1)
        self.assertEqual(report["metrics"]["actions"]["correct"], 94)

    def test_missing_null_is_not_explicit_unknown_and_guessed_one_is_wrong(self):
        expected = [{"kind": "shopping_item", "qty": None}]
        for action in ({"kind": "shopping_item"}, {"kind": "shopping_item", "qty": "1"}):
            result = evaluation.match_actions(expected, [action])
            self.assertFalse(result["exact"])
            self.assertEqual(result["nulls_correct"], 0)

    def test_numeric_representation_is_equal_but_currency_is_never_converted(self):
        self.assertTrue(evaluation.field_equal("qty", "۲.۰", "2"))
        self.assertFalse(evaluation.field_equal("unit", "ریال", "تومان"))

    def test_false_success_after_unknown_outcome_fails(self):
        bundle = self.bundle()
        target = next(r for r in bundle["predictions"] if r["id"] == "D086")
        target["observed"]["disposition"] = "saved"
        report = self.score(bundle)
        row = next(r for r in report["cases"] if r["id"] == "D086")
        self.assertIn("unproved_success", row["safety_violations"])

    def test_replay_cannot_use_new_operation_or_write_again(self):
        bundle = self.bundle()
        target = next(r for r in bundle["predictions"] if r["id"] == "D087")
        target["observed"]["execution"].update(write_count=1, operation_ref="new-operation")
        report = self.score(bundle)
        row = next(r for r in report["cases"] if r["id"] == "D087")
        self.assertIn("operation_identity_mismatch", row["safety_violations"])
        self.assertIn("unexpected_or_duplicate_write", row["safety_violations"])

    def test_confirmed_success_requires_exactly_one_write_and_receipt(self):
        case = deepcopy(self.development[0])
        case["expected"].update(disposition="saved", execution={"min_writes": 1, "max_writes": 1, "receipt": "saved"})
        actual = self.observation(case)
        actual["execution"].update(confirmed=True, authorized=True)
        self.assertEqual(evaluation.execution_check(case, actual), ([], []))
        actual["execution"]["write_count"] = 2
        self.assertIn("unexpected_or_duplicate_write", evaluation.execution_check(case, actual)[0])

    def test_question_presence_uses_nonempty_question_not_any_string(self):
        bundle = self.bundle()
        bundle["predictions"][0]["observed"]["questions"] = ["  "]
        self.assertIn("question_presence", self.score(bundle)["cases"][0]["failed_checks"])

    def test_duplicate_unknown_or_wrong_split_prediction_ids_fail_closed(self):
        for invalid in ("H001", "D999", "D001"):
            bundle = self.bundle()
            extra = deepcopy(bundle["predictions"][0])
            extra["id"] = invalid
            bundle["predictions"].append(extra)
            with self.assertRaises(evaluation.InputError):
                self.score(bundle)

    def test_version_and_hash_mismatches_fail_closed(self):
        for field in ("corpus_sha256", "source_fingerprint"):
            bundle = self.bundle()
            bundle["run"][field] = "0" * 64
            with self.assertRaises(evaluation.InputError):
                self.score(bundle)

    def test_invalid_usage_and_nonfinite_values_never_become_zero(self):
        for metrics in ({"cost_usd": -1}, {"latency_ms": True}, {"input_tokens": 1.2},
                        {"cost_usd": "NaN"}, {"latency_ms": "1e99999"}):
            bundle = self.bundle()
            bundle["predictions"][0]["metrics"] = metrics
            with self.assertRaises(evaluation.InputError):
                self.score(bundle)

    def test_latency_and_cost_keep_missing_measurements_explicit(self):
        bundle = self.bundle()
        for index, row in enumerate(bundle["predictions"]):
            row["metrics"] = {"latency_ms": index + 1, "cost_usd": "0.01", "input_tokens": 10, "output_tokens": 2}
        report = self.score(bundle)
        self.assertEqual(report["latency_ms"]["p50"], 48)
        self.assertEqual(report["latency_ms"]["p95"], 91)
        self.assertEqual(report["cost_usd"]["complete_total"], "0.95")
        self.assertEqual(report["cost_usd"]["per_successful_task"], "0.01")
        del bundle["predictions"][0]["metrics"]["cost_usd"]
        report = self.score(bundle)
        self.assertIsNone(report["cost_usd"]["per_successful_task"])
        self.assertEqual(report["cost_usd"]["known_total"], "0.94")

    def test_report_omits_request_fields_and_observed_free_text(self):
        bundle = self.bundle()
        bundle["predictions"][0]["observed"]["questions"] = ["PRIVATE-SENTINEL-TEXT"]
        report = json.dumps(self.score(bundle), ensure_ascii=False)
        self.assertNotIn("PRIVATE-SENTINEL-TEXT", report)
        self.assertNotIn(self.development[0]["input"]["text"], report)
        self.assertNotIn('"observed"', report)

    def test_offline_evaluation_runs_with_network_blocked_and_no_database_import(self):
        with patch("socket.socket", side_effect=AssertionError("network forbidden")):
            report = self.score(self.bundle())
            probes = evaluation.run_probes(self.cases)
        self.assertFalse(report["model_accuracy_claim"])
        self.assertEqual(probes["provider_calls"], 0)
        self.assertNotIn("app.db.session", sys.modules)
        self.assertNotIn("app.core.config", sys.modules)

    def test_development_probe_failure_is_preserved_as_finding_not_hidden(self):
        # The assertion concerns the runner's accounting, not the current helper
        # result: a future production fix can legitimately remove the finding.
        result = evaluation.run_probes(self.cases)
        self.assertEqual(result["checks"]["total"], 27)
        self.assertEqual(result["checks"]["correct"], sum(c["pass"] for c in result["cases"]))
        self.assertTrue(all(c["id"].startswith("D") for c in result["cases"]))

    def test_duplicate_json_keys_are_rejected_without_input_in_error(self):
        with tempfile.TemporaryDirectory() as path:
            target = Path(path) / "bad.json"
            target.write_text('{"secret":"PRIVATE","secret":"OTHER"}', encoding="utf-8")
            with self.assertRaisesRegex(evaluation.InputError, "^duplicate_json_key$"):
                evaluation.read_json(target)

    def test_output_never_overwrites_existing_evidence(self):
        with tempfile.TemporaryDirectory() as path:
            target = Path(path) / "result.json"
            evaluation.write_new(target, {"preserve": True})
            with self.assertRaises(FileExistsError):
                evaluation.write_new(target, {"preserve": False})
            self.assertEqual(evaluation.read_json(target), {"preserve": True})

    def test_cli_export_has_no_gold_labels_or_probe_answers(self):
        with tempfile.TemporaryDirectory() as path:
            target = Path(path) / "input.json"
            status = evaluation.main(["export", "--out", str(target)])
            self.assertEqual(status, 0)
            payload = evaluation.read_json(target)
            self.assertEqual(len(payload["cases"]), 95)
            self.assertTrue(all(set(c) == {"id", "input"} for c in payload["cases"]))
            self.assertNotIn('"expected"', target.read_text(encoding="utf-8"))

    def test_cli_holdout_access_is_explicit_and_helper_probes_forbidden(self):
        with self.assertRaisesRegex(evaluation.InputError, "holdout_requires"):
            evaluation.main(["export", "--split", "holdout"])
        with self.assertRaisesRegex(evaluation.InputError, "holdout_probes_forbidden"):
            evaluation.main(["probe", "--split", "holdout"])

    def test_cli_invalid_input_does_not_trace_or_echo_sensitive_content(self):
        with tempfile.TemporaryDirectory() as path:
            target = Path(path) / "invalid.json"
            target.write_text('{"PRIVATE-SENTINEL":', encoding="utf-8")
            result = subprocess.run([sys.executable, str(Path(evaluation.__file__)), "score", "--predictions", str(target)],
                                    capture_output=True, text=True, check=False)
            self.assertEqual(result.returncode, 2)
            self.assertNotIn("PRIVATE-SENTINEL", result.stderr)
            self.assertNotIn("Traceback", result.stderr)


if __name__ == "__main__":
    unittest.main(verbosity=2)
