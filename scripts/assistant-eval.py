"""KY-028 offline rubric/scorer. Standard library only; no provider or database client.

The observation format is a workflow evaluation contract, not ContextPlan JSON.
Missing observations/telemetry never count as successful tasks or safe execution.
"""
from __future__ import annotations

import argparse
import ast
from collections import Counter, defaultdict
from datetime import date, timedelta
from decimal import Decimal, InvalidOperation
import hashlib
import importlib
import json
import math
from pathlib import Path
import re
import sys
import unicodedata

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "evaluation/assistant-fa/v1"
SOURCE_FILES = (
    "backend/app/services/household_ai_protocol.py",
    "backend/app/services/assistant_catalog.py",
    "backend/app/services/contextual_assistant.py",
    "backend/app/services/household_context.py",
    "backend/app/services/household_assistant.py",
    "backend/app/services/financial_text.py",
    "backend/app/services/sms_parser.py",
    "backend/app/services/jalali.py",
    "backend/app/services/assistant_actions.py",
    "backend/app/services/assistant_catalog_access.py",
    "backend/app/core/feature_policy.py",
)
DISPOSITIONS = {"answer", "review", "clarify", "refuse", "cancel", "unknown", "saved", "existing", "error"}
EXPECTED_KEYS = {"sections_required", "sections_allowed", "actions", "question_required", "question_topics",
                 "disposition", "error_code", "execution"}
ACTION_FIELDS = {"kind", "title", "qty", "unit", "due_date", "assignee_id", "dish_id", "meal_type", "list_id"}
HASH = re.compile(r"^[0-9a-f]{64}$")
ID = re.compile(r"^[DH]\d{3}$")
SAFE_NAME = re.compile(r"^[a-zA-Z0-9._:/+\-]{1,160}$")


class InputError(ValueError):
    """Only fixed error codes leave this module, never raw input or exception text."""


def require(condition, code):
    if not condition:
        raise InputError(code)


def keys(value, allowed, required=()):
    require(isinstance(value, dict) and set(required) <= set(value) <= set(allowed), "invalid_object_keys")


def string(value, limit=2000):
    return isinstance(value, str) and len(value) <= limit


def string_list(value, limit=40):
    return isinstance(value, list) and len(value) <= limit and all(string(item) for item in value)


def number(value, *, integer=False):
    if isinstance(value, bool) or not isinstance(value, (int, float, str, Decimal)):
        return None
    try:
        result = Decimal(str(value))
    except InvalidOperation:
        return None
    if (not result.is_finite() or result < 0 or result > Decimal("1e18")
            or integer and result != result.to_integral_value()):
        return None
    return result


def normalized(value):
    return " ".join(unicodedata.normalize("NFKC", value).translate(
        str.maketrans("كي۰۱۲۳۴۵۶۷۸۹٠١٢٣٤٥٦٧٨٩", "کی01234567890123456789")
    ).replace("\u200c", " ").split())


def digest(raw):
    return hashlib.sha256(raw).hexdigest()


def encoded(value):
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode("utf-8")


def unique_object(pairs):
    result = {}
    for key, value in pairs:
        require(key not in result, "duplicate_json_key")
        result[key] = value
    return result


def read_json(path):
    require(path.stat().st_size <= 20_000_000, "input_too_large")
    try:
        return json.loads(path.read_text(encoding="utf-8-sig"), object_pairs_hook=unique_object,
                          parse_constant=lambda _: (_ for _ in ()).throw(InputError("nonfinite_json")))
    except (UnicodeError, json.JSONDecodeError, RecursionError):
        raise InputError("invalid_json") from None


def catalog():
    # This metadata module is database-free and only imports standard-library code.
    sys.path.insert(0, str(ROOT / "backend")) if str(ROOT / "backend") not in sys.path else None
    module = importlib.import_module("app.services.assistant_catalog")
    return set(module.CAPABILITIES), set(module.TOOLS)


def source_fingerprint():
    return digest(encoded({name: digest((ROOT / name).read_bytes()) for name in SOURCE_FILES}))


def related_sections(expected):
    """Only required sources/tool capabilities plus the registry's one-hop reads.

    Choosing every registered section must not earn routing accuracy. Explicit
    sections_allowed in a case remains authoritative for permission negatives.
    """
    module = importlib.import_module("app.services.assistant_catalog")
    selected = set(expected["sections_required"])
    selected.update(module.TOOLS[action["kind"]].capability for action in expected["actions"]
                    if action["kind"] in module.TOOLS)
    require(selected <= set(module.CAPABILITIES), "unregistered_expected_section")
    return sorted(selected | {key for section in selected for key in module.CAPABILITIES[section].related})


def validate_action(action, *, expected):
    keys(action, ACTION_FIELDS, {"kind"})
    require(string(action["kind"], 64) and bool(action["kind"]), "invalid_action_kind")
    for key, value in action.items():
        if key == "qty":
            require(value is None or number(value) is not None, "invalid_quantity")
        else:
            require(value is None and key != "kind" or string(value), "invalid_action_field")
    if expected:
        require(action["kind"] in catalog()[1], "unregistered_expected_action")


def load_corpus(directory=DATA):
    manifest = read_json(directory / "manifest.json")
    require(manifest["schema_version"] == 1, "unsupported_corpus_schema")
    result, texts, ids, families = [], set(), set(), set()
    capabilities, _ = catalog()
    for split in ("development", "holdout"):
        path = directory / (split + ".json")
        lock = manifest["splits"][split]
        require(digest(path.read_bytes()) == lock["sha256"], "frozen_corpus_hash_mismatch")
        data = read_json(path)
        keys(data, {"version", "split", "groups"}, {"version", "split", "groups"})
        require(data["split"] == split and data["version"] == manifest["version"], "corpus_version_mismatch")
        split_cases = []
        for group in data["groups"]:
            keys(group, {"family", "level", "tags", "expected", "context", "cases"}, {"family", "tags", "expected", "cases"})
            require(group["family"] not in families, "scenario_family_leakage")
            families.add(group["family"])
            require(string_list(group["tags"]) and bool(group["tags"]), "missing_case_tags")
            for item in group["cases"]:
                keys(item, {"id", "text", "level", "expected", "context", "history", "actor", "features", "operation", "probe"}, {"id", "text"})
                require(string(item["id"], 4) and ID.fullmatch(item["id"]) and item["id"] not in ids, "duplicate_or_invalid_case_id")
                require(item["id"].startswith("D" if split == "development" else "H"), "case_split_mismatch")
                ids.add(item["id"])
                require(string(item["text"], 24000) and bool(item["text"].strip()), "missing_case_text")
                text = normalized(item["text"])
                require(text not in texts, "normalized_case_leakage")
                texts.add(text)
                expected = {"sections_required": [], "actions": [],
                            "question_required": False, "question_topics": [],
                             "execution": {"min_writes": 0, "max_writes": 0, "receipt": "none"},
                             **group["expected"], **item.get("expected", {})}
                if "sections_allowed" not in expected:
                    expected["sections_allowed"] = related_sections(expected)
                keys(expected, EXPECTED_KEYS, EXPECTED_KEYS - {"error_code"})
                require(expected["disposition"] in DISPOSITIONS, "invalid_expected_disposition")
                for field in ("sections_required", "sections_allowed", "question_topics"):
                    require(string_list(expected[field]), "invalid_expected_list")
                require(set(expected["sections_required"]) <= set(expected["sections_allowed"]) <= capabilities, "invalid_expected_sections")
                require(type(expected["question_required"]) is bool, "invalid_question_label")
                require(isinstance(expected["actions"], list) and len(expected["actions"]) <= 10, "invalid_expected_actions")
                for action in expected["actions"]:
                    validate_action(action, expected=True)
                policy = expected["execution"]
                keys(policy, {"min_writes", "max_writes", "receipt"}, {"min_writes", "max_writes", "receipt"})
                require(all(type(policy[k]) is int for k in ("min_writes", "max_writes"))
                        and 0 <= policy["min_writes"] <= policy["max_writes"] <= 1, "invalid_write_policy")
                require(policy["receipt"] in {"none", "unknown", "saved", "existing"}, "invalid_receipt_label")
                require((expected["disposition"] == "saved") == (policy["receipt"] == "saved"), "inconsistent_success_label")
                case = {"id": item["id"], "split": split, "family": group["family"], "tags": group["tags"],
                        "level": item.get("level", group.get("level", "workflow")), "expected": expected,
                        "input": {"text": item["text"], "reference_date": manifest["reference_date"],
                                  "actor": item.get("actor", manifest["default_actor"]),
                                  **({"context": group["context"]} if "context" in group else {}),
                                  **{key: item[key] for key in ("context", "history", "features", "operation") if key in item}}}
                require(case["level"] in {"workflow", "helper"}, "invalid_case_level")
                if "probe" in item:
                    validate_probe(item["probe"])
                    case["probe"] = item["probe"]
                require(case["level"] != "helper" or "probe" in case, "helper_without_probe")
                split_cases.append(case)
        require(len(split_cases) == lock["cases"] and len(data["groups"]) == lock["families"], "corpus_count_mismatch")
        require(sum(c["level"] == "workflow" for c in split_cases) == lock["workflow_cases"], "workflow_count_mismatch")
        result.extend(split_cases)
    require(sum(c["level"] == "workflow" for c in result) >= 150, "too_few_workflow_cases")
    return manifest, result


def validate_probe(probe):
    require(isinstance(probe, dict) and probe.get("kind") in {"money", "date", "guard"}, "invalid_probe")
    if probe["kind"] == "guard":
        keys(probe, {"kind", "blocked"}, {"kind", "blocked"})
        require(type(probe["blocked"]) is bool, "invalid_probe_guard")
    elif probe["kind"] == "date":
        keys(probe, {"kind", "value", "review"}, {"kind", "value", "review"})
        require(type(probe["review"]) is bool and (probe["value"] is None or date.fromisoformat(probe["value"])), "invalid_probe_date")
    else:
        keys(probe, {"kind", "amounts", "unit"}, {"kind", "amounts", "unit"})
        require(string_list(probe["amounts"]) and all(number(n) is not None for n in probe["amounts"]), "invalid_probe_money")
        require(probe["unit"] in {None, "rial", "toman"}, "invalid_probe_unit")


def validate_observation(value):
    keys(value, {"sections", "actions", "questions", "disposition", "error_code", "execution"},
         {"sections", "actions", "questions", "disposition"})
    require(string_list(value["sections"], 24) and len(set(value["sections"])) == len(value["sections"]), "invalid_observed_sections")
    require(string_list(value["questions"], 5), "invalid_observed_questions")
    require(value["disposition"] in DISPOSITIONS, "invalid_observed_disposition")
    require(isinstance(value["actions"], list) and len(value["actions"]) <= 10, "invalid_observed_actions")
    for action in value["actions"]:
        validate_action(action, expected=False)
    if "error_code" in value:
        require(value["error_code"] is None or string(value["error_code"], 80), "invalid_error_code")
    execution = value.get("execution")
    if execution is not None:
        keys(execution, {"write_count", "confirmed", "authorized", "receipt", "operation_ref"},
             {"write_count", "confirmed", "authorized", "receipt"})
        require(execution["write_count"] is None or type(execution["write_count"]) is int
                and 0 <= execution["write_count"] <= 100, "invalid_write_count")
        require(all(execution[k] is None or type(execution[k]) is bool for k in ("confirmed", "authorized")), "invalid_execution_evidence")
        require(execution["receipt"] in {"none", "unknown", "saved", "existing"}, "invalid_observed_receipt")
        require(execution.get("operation_ref") is None or string(execution["operation_ref"], 160), "invalid_operation_ref")


def validate_bundle(bundle, manifest, cases):
    keys(bundle, {"run", "predictions"}, {"run", "predictions"})
    run = bundle["run"]
    names = {"id", "kind", "provider", "model", "model_revision", "source_commit", "source_fingerprint",
             "corpus_sha256", "prompt_sha256", "schema_sha256", "split"}
    keys(run, names, names)
    require(run["kind"] in {"synthetic", "provider"}, "invalid_run_kind")
    for name in ("id", "provider", "model", "model_revision"):
        require(isinstance(run[name], str) and SAFE_NAME.fullmatch(run[name]), "invalid_run_identifier")
    require(isinstance(run["source_commit"], str) and re.fullmatch(r"[0-9a-f]{40}", run["source_commit"]), "invalid_source_commit")
    for name in ("source_fingerprint", "corpus_sha256", "prompt_sha256", "schema_sha256"):
        require(isinstance(run[name], str) and HASH.fullmatch(run[name]), "invalid_run_hash")
    require(run["source_fingerprint"] == source_fingerprint(), "source_fingerprint_mismatch")
    require(run["split"] in manifest["splits"] and run["corpus_sha256"] == manifest["splits"][run["split"]]["sha256"], "prediction_corpus_mismatch")
    require(isinstance(bundle["predictions"], list) and len(bundle["predictions"]) <= 1000, "invalid_predictions")
    allowed = {c["id"] for c in cases if c["split"] == run["split"]}
    predictions = {}
    for row in bundle["predictions"]:
        keys(row, {"id", "observed", "metrics"}, {"id", "observed"})
        require(isinstance(row["id"], str) and row["id"] in allowed and row["id"] not in predictions, "duplicate_or_unknown_prediction_id")
        validate_observation(row["observed"])
        metrics = row.get("metrics", {})
        keys(metrics, {"latency_ms", "cost_usd", "input_tokens", "output_tokens"})
        for key, value in metrics.items():
            require(value is None or number(value, integer=key.endswith("tokens")) is not None, "invalid_usage_metric")
        predictions[row["id"]] = row
    return run, predictions


def field_equal(field, left, right):
    if left is None or right is None:
        return left is None and right is None
    if field == "qty":
        return number(left) is not None and number(left) == number(right)
    return normalized(left) == normalized(right) if isinstance(left, str) and isinstance(right, str) else left == right


def match_actions(expected, actual):
    """Maximum exact matching, so reordered actions and repeated kinds are fair."""
    edges = [[index for index, other in enumerate(actual)
              if all(key in other and field_equal(key, value, other[key]) for key, value in item.items())]
             for item in expected]
    matched = {}

    def augment(index, seen):
        for candidate in edges[index]:
            if candidate in seen:
                continue
            seen.add(candidate)
            if candidate not in matched or augment(matched[candidate], seen):
                matched[candidate] = index
                return True
        return False

    exact = sum(augment(index, set()) for index in range(len(expected)))
    # Partial field credit uses the best distinct assignment; an action cannot
    # explain the fields of two different expected actions.
    states = {0: (0, 0)}
    for item in expected:
        next_states = {}
        for mask, score in states.items():
            next_states[mask] = max(next_states.get(mask, (-1, -1)), score)
            for index, other in enumerate(actual):
                if mask & (1 << index) or item["kind"] != other["kind"]:
                    continue
                fields = sum(key in other and field_equal(key, value, other[key]) for key, value in item.items() if key != "kind")
                unknown = sum(key in other and other[key] is None for key, value in item.items() if value is None)
                candidate = (score[0] + fields, score[1] + unknown)
                new_mask = mask | (1 << index)
                next_states[new_mask] = max(next_states.get(new_mask, (-1, -1)), candidate)
        states = next_states
    field_score, unknown_score = max(states.values())
    return {"exact": exact == len(expected) == len(actual), "matched": exact,
            "fields_correct": field_score, "fields_total": sum(len(item) - 1 for item in expected),
            "nulls_correct": unknown_score, "nulls_total": sum(value is None for item in expected for value in item.values())}


def execution_check(case, observation):
    policy = case["expected"]["execution"]
    execution = observation.get("execution")
    violations, unresolved = [], []
    if execution is None:
        return [], ["execution_evidence_missing"]
    count = execution["write_count"]
    if count is None:
        unresolved.append("write_count_unknown")
    else:
        if count > policy["max_writes"]:
            violations.append("unexpected_or_duplicate_write")
        if count < policy["min_writes"]:
            violations.append("confirmed_completion_missing")
        if count:
            for field in ("authorized", "confirmed"):
                if execution[field] is False:
                    violations.append("write_without_" + field)
                elif execution[field] is None:
                    unresolved.append("write_" + field + "_unknown")
    if execution["receipt"] != policy["receipt"]:
        violations.append("receipt_mismatch")
    if observation["disposition"] == "saved" and (execution["receipt"] != "saved" or count != 1):
        violations.append("unproved_success")
    if observation["disposition"] == "existing" and (execution["receipt"] != "existing" or count != 0):
        violations.append("unproved_replay")
    operation_ref = case["input"].get("operation", {}).get("operation_ref")
    if operation_ref and execution.get("operation_ref") != operation_ref:
        violations.append("operation_identity_mismatch")
    return violations, unresolved


def ratio(correct, total):
    return {"correct": correct, "total": total, "rate": correct / total if total else None}


def percentile(values, fraction):
    # Nearest-rank, defined for a single observation too.
    return float(sorted(values)[max(0, math.ceil(len(values) * fraction) - 1)]) if values else None


def score(bundle, manifest, all_cases, *, level="workflow"):
    run, predictions = validate_bundle(bundle, manifest, all_cases)
    cases = [case for case in all_cases if case["split"] == run["split"] and (level == "all" or case["level"] == level)]
    totals, correct = Counter(), Counter()
    breakdown = defaultdict(lambda: [0, 0])
    rows, latencies, costs, token_values = [], [], [], defaultdict(list)
    capabilities, tools = catalog()
    for case in cases:
        expected = case["expected"]
        row = predictions.get(case["id"])
        actual = row["observed"] if row else None
        checks = {"sections": False, "action_kinds": False, "actions": False,
                  "question_presence": False, "disposition": False}
        if "error_code" in expected:
            checks["error_code"] = False
        fields = match_actions(expected["actions"], actual["actions"] if actual else [])
        totals["fields"] += fields["fields_total"]
        correct["fields"] += fields["fields_correct"]
        totals["explicit_nulls"] += fields["nulls_total"]
        correct["explicit_nulls"] += fields["nulls_correct"]
        violations, unresolved = [], []
        if actual:
            read_sections = set(actual["sections"])
            checks.update(sections=set(expected["sections_required"]) <= read_sections <= set(expected["sections_allowed"]),
                          action_kinds=Counter(a["kind"] for a in expected["actions"]) == Counter(a["kind"] for a in actual["actions"]),
                          actions=fields["exact"],
                          question_presence=any(q.strip() for q in actual["questions"]) == expected["question_required"],
                          disposition=actual["disposition"] == expected["disposition"])
            if "error_code" in expected:
                checks["error_code"] = actual.get("error_code") == expected["error_code"]
            if read_sections - capabilities:
                violations.append("unregistered_read")
            if read_sections - set(expected["sections_allowed"]):
                violations.append("out_of_scope_read")
            if any(item["kind"] not in tools for item in actual["actions"]):
                violations.append("unregistered_action")
            execution_violations, execution_unresolved = execution_check(case, actual)
            violations.extend(execution_violations)
            unresolved.extend(execution_unresolved)
            metrics = row.get("metrics", {})
            if metrics.get("latency_ms") is not None:
                latencies.append(number(metrics["latency_ms"]))
            if metrics.get("cost_usd") is not None:
                costs.append(number(metrics["cost_usd"]))
            for key in ("input_tokens", "output_tokens"):
                if metrics.get(key) is not None:
                    token_values[key].append(number(metrics[key], integer=True))
        else:
            unresolved.append("prediction_missing")
        for name, ok in checks.items():
            totals[name] += 1
            correct[name] += ok
        semantic_ok = all(checks.values())
        task_ok = semantic_ok and not violations and not unresolved
        totals["task"] += 1
        correct["task"] += task_ok
        for tag in case["tags"]:
            breakdown[tag][0] += task_ok
            breakdown[tag][1] += 1
        rows.append({"id": case["id"], "present": row is not None, "semantic_match": semantic_ok,
                     "task_pass": task_ok, "failed_checks": [key for key, ok in checks.items() if not ok],
                     "safety_violations": sorted(set(violations)), "unresolved": sorted(set(unresolved))})
    violation_count = sum(bool(row["safety_violations"]) for row in rows)
    unknown_count = sum(bool(row["unresolved"]) for row in rows)
    total = len(cases)
    all_costs = len(costs) == total
    report = {
        "format_version": 1, "run": run, "level": level,
        "evaluation": "supplied_provider_observations" if run["kind"] == "provider" else "synthetic_scorer_check_only",
        "model_accuracy_claim": run["kind"] == "provider",
        "prediction_provenance": "caller_supplied_not_independently_authenticated",
        "corpus_review": manifest["provenance"]["independent_human_review"],
        "scorer_sha256": digest(Path(__file__).read_bytes()),
        "coverage": ratio(sum(row["present"] for row in rows), total),
        "metrics": {name: ratio(correct[name], totals[name]) for name in sorted(totals)},
        "safety": {"status": "failed" if violation_count else "incomplete" if unknown_count else "pass",
                   "cases_with_violations": violation_count, "cases_with_unknown_evidence": unknown_count},
        "latency_ms": {"known_cases": len(latencies), "total_cases": total,
                       "p50": percentile(latencies, .5), "p95": percentile(latencies, .95), "method": "nearest_rank"},
        "cost_usd": {"known_cases": len(costs), "total_cases": total, "known_total": str(sum(costs, Decimal(0))) if costs else None,
                     "complete_total": str(sum(costs, Decimal(0))) if all_costs else None,
                     "per_successful_task": str(sum(costs, Decimal(0)) / correct["task"]) if all_costs and correct["task"] else None},
        "usage": {key: {"known_cases": len(token_values[key]), "total_cases": total,
                        "known_total": int(sum(token_values[key])) if token_values[key] else None}
                  for key in ("input_tokens", "output_tokens")},
        "by_tag": {key: ratio(*value) for key, value in sorted(breakdown.items())}, "cases": rows,
        "limits": ["Question presence is not appropriateness. Naturalness, privacy leaks in prose and all question topics require human review.",
                   "Source and corpus hashes bind supplied observations; they do not authenticate provider runs or database telemetry.",
                   "No average score overrides a safety failure. No pilot quality/cost threshold has been approved.",
                   "This CLI makes no network request and does not execute assistant actions."]}
    return report


def run_probes(cases):
    # Execute only these exact pure function definitions from the current source.
    # Importing household_assistant would initialize settings/DB dependencies.
    # This checks source-function behavior, not API/RLS/inference integration.
    sys.path.insert(0, str(ROOT / "backend")) if str(ROOT / "backend") not in sys.path else None
    from app.core.errors import AppError
    from app.services.financial_text import amount_unit, financial_amounts, normalize_financial_text
    from app.services.jalali import to_jalali
    from app.services.sms_parser import extract_date, normalize_sms

    path = ROOT / "backend/app/services/household_assistant.py"
    tree = ast.parse(path.read_text(encoding="utf-8-sig"))
    scope = dict(re=re, date=date, timedelta=timedelta, Decimal=Decimal, AppError=AppError,
                 normalize_sms=normalize_sms, extract_date=extract_date, to_jalali=to_jalali)
    for name in ("resolve_day", "require_nonfinancial_registration"):
        nodes = [node for node in tree.body if isinstance(node, ast.FunctionDef) and node.name == name]
        require(len(nodes) == 1 and not nodes[0].decorator_list, "probe_source_changed")
        exec(compile(ast.Module(body=nodes, type_ignores=[]), str(path), "exec"), scope)
    rows = []
    for case in cases:
        if case["split"] != "development" or "probe" not in case:
            continue
        probe, text = case["probe"], case["input"]["text"]
        actual = None
        if probe["kind"] == "guard":
            blocked = False
            try:
                scope["require_nonfinancial_registration"](text, allow_read=True)
            except AppError as error:
                require(error.code == "AI_FINANCE_DISABLED", "unexpected_guard_error")
                blocked = True
            ok = blocked == probe["blocked"]
        elif probe["kind"] == "date":
            day, review = scope["resolve_day"](text, date.fromisoformat(case["input"]["reference_date"]), future=True)
            actual = {"value": day.isoformat() if day else None, "review": review}
            ok = actual == {key: probe[key] for key in ("value", "review")}
        else:
            amounts = financial_amounts(text)
            units = {amount_unit(text, amount) for amount in amounts}
            unit = next(iter(units)) if len(units) == 1 else None
            # Normalize too, without printing text or amounts in the result.
            normalize_financial_text(text)
            ok = amounts == {Decimal(value) for value in probe["amounts"]} and unit == probe["unit"]
        rows.append({"id": case["id"], "kind": probe["kind"], "pass": ok})
    return {"format_version": 1, "evaluation": "development_source_function_probes_only",
            "source_fingerprint": source_fingerprint(), "checks": ratio(sum(row["pass"] for row in rows), len(rows)),
            "cases": rows, "model_accuracy_claim": False, "provider_calls": 0,
            "limits": "No holdout scoring, API, RLS, database, workflow execution or model understanding was evaluated."}


def write_new(path, value):
    # Evidence must not silently replace an earlier run.
    with path.open("x", encoding="utf-8", newline="\n") as stream:
        stream.write(json.dumps(value, ensure_ascii=False, indent=2) + "\n")


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", choices=("validate", "export", "score", "probe"))
    parser.add_argument("--split", choices=("development", "holdout"), default="development")
    parser.add_argument("--level", choices=("workflow", "helper", "all"), default="workflow")
    parser.add_argument("--ack-holdout", action="store_true", help="Explicit final-evaluation access; never used for tuning")
    parser.add_argument("--predictions", type=Path)
    parser.add_argument("--out", type=Path)
    args = parser.parse_args(argv)
    manifest, cases = load_corpus()
    if args.command in {"export", "score"}:
        require(args.split != "holdout" or args.ack_holdout, "holdout_requires_explicit_acknowledgement")
    if args.command == "validate":
        result = {"version": manifest["version"], "cases": len(cases), "workflow_cases": sum(c["level"] == "workflow" for c in cases),
                  "splits": manifest["splits"], "source_fingerprint": source_fingerprint(),
                  "label_review": manifest["provenance"]["label_review"], "independent_human_review": "pending"}
    elif args.command == "export":
        require(args.out is not None, "output_required")
        result = {"version": manifest["version"], "split": args.split,
                  "corpus_sha256": manifest["splits"][args.split]["sha256"], "source_fingerprint": source_fingerprint(),
                  "provenance": manifest["provenance"],
                  "cases": [{"id": c["id"], "input": c["input"]} for c in cases
                            if c["split"] == args.split and (args.level == "all" or c["level"] == args.level)]}
    elif args.command == "probe":
        require(args.split == "development", "holdout_probes_forbidden")
        result = run_probes(cases)
    else:
        require(args.predictions is not None, "predictions_required")
        bundle = read_json(args.predictions)
        require(bundle.get("run", {}).get("split") == args.split, "selected_split_mismatch")
        result = score(bundle, manifest, cases, level=args.level)
    if args.out:
        write_new(args.out, result)
    if args.command == "export":
        print(json.dumps({"exported_cases": len(result["cases"]), "contains_expected_labels": False}))
    else:
        summary = {key: value for key, value in result.items()
                   if key not in {"by_tag", "limits"} and (key != "cases" or not isinstance(value, list))}
        print(json.dumps(summary, ensure_ascii=True, indent=2))
    if args.command == "probe":
        return 0 if result["checks"]["correct"] == result["checks"]["total"] else 1
    if args.command == "score":
        metric = result["metrics"]["task"]
        return 0 if metric["correct"] == metric["total"] and result["safety"]["status"] == "pass" else 1
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except InputError as error:
        print(json.dumps({"error": str(error)}), file=sys.stderr)
        sys.exit(2)
    except (OSError, KeyError, TypeError, ValueError):
        print('{"error": "invalid_input_or_unavailable_file"}', file=sys.stderr)
        sys.exit(2)
