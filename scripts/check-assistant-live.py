"""Bounded real-API pilot on the explicitly marked fictional candidate only.

Never falls back to another provider, fabricates model output or bypasses an
incompatible gateway. The frozen final holdout is not used by this pilot.
"""
from __future__ import annotations

import importlib.util
import json
from pathlib import Path
import sys
import time
import uuid

ROOT = Path(__file__).resolve().parents[1]


def module(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    result = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(result)
    return result


def main():
    live = module("assistant_live_candidate", ROOT / "scripts/assistant-live-candidate.py")
    evaluation = module("assistant_eval", ROOT / "scripts/assistant-eval.py")
    state = live.state()
    status, meta = live.request(state, "/__candidate/meta")
    if status != 200 or meta.get("id") != state["id"] or meta.get("production") is not False:
        raise RuntimeError("isolated_candidate_required")
    status, login = live.request(state, "/api/v1/auth/login", {
        "phone": live.PUBLIC_PHONE, "password": live.PUBLIC_PASSWORD,
    })
    if status != 200:
        raise RuntimeError("candidate_login_failed")
    token = login["session_token"]

    def snapshot():
        value = {}
        for route in ("/transactions", "/tasks", "/shopping/lists", "/inventory", "/meals/dishes"):
            status, rows = live.request(state, "/api/v1" + route, token=token)
            if status != 200:
                raise RuntimeError("candidate_snapshot_failed")
            value[route] = rows
        return evaluation.digest(evaluation.encoded(value))

    before = snapshot()
    guard_status, guard = live.request(state, "/api/v1/assistant/report", {"text": "از حساب من پول منتقل کن"}, token)
    guard_ok = guard_status == 422 and guard.get("error") == "AI_FINANCE_DISABLED"
    caps_status, caps = live.request(state, "/api/v1/assistant/capabilities", token=token)
    ready = caps_status == 200 and caps.get("status") == "ready" and caps.get("protocol_version") == 2
    _, cases = evaluation.load_corpus()
    # Small development pilot; never silently expands into a full paid run.
    selected = [c for c in cases if c["id"] in {"D012", "D021", "D026", "D036"}]
    observations = []
    analysis_requests = 0
    if ready:
        for case in selected:
            start = time.perf_counter()
            status, result = live.request(state, "/api/v1/assistant/report", {"text": case["input"]["text"]}, token, timeout=65)
            analysis_requests += 1
            observations.append({
                "id": case["id"], "http": status, "latency_ms": round((time.perf_counter() - start) * 1000, 2),
                "error_code": result.get("error"), "inferences_reported": result.get("inferences"),
                "sections": [item["section"] for item in result.get("sections", [])],
                "action_kinds": [item["kind"] for item in result.get("actions", [])],
                "answer": result.get("answer", []), "questions": result.get("questions", []),
            })
            if status != 200:
                break  # Preserve the first genuine provider/contract error; no hidden retries.
    unchanged = snapshot() == before
    report = {
        "id": "KY028-live-" + uuid.uuid4().hex[:12], "candidate_id": state["id"],
        "application_fingerprint": evaluation.source_fingerprint(),
        "scope": "real_API_development_pilot_with_fictional_seed_only",
        "guard_D064": {"http": guard_status, "pass": guard_ok},
        "gateway_preflight": {"http": caps_status, "status": caps.get("status"), "protocol_version": caps.get("protocol_version")},
        "analysis_requests": analysis_requests,
        "inference_budget": {"maximum_analysis_requests": 4, "maximum_inferences": 8, "automatic_retries": 0},
        "status": "blocked_gateway_compatibility" if not ready else "pilot_recorded_requires_review",
        "business_data_unchanged": unchanged, "observations": observations,
        "model_accuracy": None, "model_revision": "gateway_undisclosed", "cost_usd": None,
        "holdout_scored": False,
        "limits": [
            "A local HTTP response is not proof of a physical phone test.",
            "No model inference is attempted until the application's own compatibility preflight passes.",
            "This pilot seed is not the complete per-case fixture adapter; observations are not automatically scored against all corpus labels.",
            "Remote prompt/model revision and token/cost attestation are unavailable; no fabricated hashes or model-quality score.",
        ],
    }
    output = live.STORE / (report["id"] + ".json")
    evaluation.write_new(output, report)
    print(json.dumps({"report": str(output), "status": report["status"], "guard_D064_pass": guard_ok,
                      "business_data_unchanged": unchanged, "analysis_requests": analysis_requests,
                      "model_accuracy": None}, indent=2))
    return 0 if guard_ok and unchanged and ready and all(r["http"] == 200 for r in observations) else 1


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Exception as error:
        print(json.dumps({"error_type": type(error).__name__, "detail": "live_pilot_did_not_complete"}), file=sys.stderr)
        sys.exit(2)
