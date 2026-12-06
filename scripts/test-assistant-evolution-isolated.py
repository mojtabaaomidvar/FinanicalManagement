"""Run this worktree's tests in a new disposable PG cluster. Never use a sandbox DB."""
from __future__ import annotations

import json
import os
import socket
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
REPORT = Path(os.environ["LOCALAPPDATA"]) / "Temp/opencode"
sys.stdout.reconfigure(encoding="utf-8", errors="replace")
common = subprocess.check_output(["git", "rev-parse", "--path-format=absolute", "--git-common-dir"],
                                 cwd=ROOT, text=True).strip()
# Read the executable directory only. Runtime credentials/config are never copied.
config = json.loads((Path(common).parent / ".local-test/config.json").read_text(encoding="utf-8-sig"))
pg_bin = Path(config["PgBin"])
cluster = Path(tempfile.mkdtemp(prefix="ky026-tests-", dir=REPORT))
with socket.socket() as listener:
    listener.bind(("127.0.0.1", 0))
    port = listener.getsockname()[1]
flags = getattr(subprocess, "CREATE_NO_WINDOW", 0)


def run(args, **kwargs):
    return subprocess.run(args, creationflags=flags, check=True, **kwargs)


started = False
try:
    run([str(pg_bin / "initdb.exe"), "-D", str(cluster / "data"), "-U", "test_bootstrap", "--auth=trust", "--encoding=UTF8", "--locale=C"], stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)
    run([str(pg_bin / "pg_ctl.exe"), "-D", str(cluster / "data"), "-l", str(cluster / "postgres.log"), "-o", f"-h 127.0.0.1 -p {port} -c timezone=UTC", "-w", "-t", "30", "start"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    started = True
    base = [str(pg_bin / "psql.exe"), "-X", "-w", "-h", "127.0.0.1", "-p", str(port), "-U", "test_bootstrap", "-d", "postgres", "-v", "ON_ERROR_STOP=1"]
    run(base + ["-c", "CREATE ROLE test_app LOGIN NOSUPERUSER NOBYPASSRLS;"], stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)
    run(base + ["-c", "CREATE DATABASE khaneyar_evolution_test OWNER test_app;"], stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)
    (cluster / "runtime.json").write_text("{}", encoding="utf-8")
    environment = {**os.environ, "APP_ENV": "test", "DEBUG": "false", "PYTHONUTF8": "1",
        "TEMP": str(REPORT), "TMP": str(REPORT), "KHANEYAR_RUNTIME_FILE": str(cluster / "runtime.json"),
        "DATABASE_URL": f"postgresql+psycopg://test_app@127.0.0.1:{port}/unused",
        "TEST_DATABASE_URL": f"postgresql+psycopg://test_app@127.0.0.1:{port}/khaneyar_evolution_test",
        "TEST_MIGRATION_DATABASE_URL": f"postgresql+psycopg://test_bootstrap@127.0.0.1:{port}/khaneyar_evolution_test",
        "STORAGE_ENDPOINT": "", "STORAGE_BUCKET": "", "SMS_API_KEY": "", "SMS_PROVIDER": "",
        "BRSAPI_KEY": "", "OPENROUTER_API_KEY": "", "AI_SMS_GATEWAY_URL": "", "AI_SMS_GATEWAY_TOKEN": "",
        "DEEPSEEK_API_KEY": "", "FILE_SIGNING_SECRET": "test-signing-secret", "RATE_LIMIT_SALT": "test-rate-salt",
        "AI_CONNECTION_MODE": "auto", "AI_REQUESTS_PER_DAY": "0", "AI_FAMILY_REQUESTS_PER_DAY": "0", "AI_MAX_CONCURRENT": "0"}
    selected = sys.argv[1:] or ["tests/test_assistant_evolution.py", "tests/test_household_context.py",
        "tests/test_household_assistant.py", "tests/test_household_transport_integration.py",
        "tests/test_ai_controls.py", "tests/test_sms_integrity.py::test_ai_finance_scope_is_rejected_before_inference",
        "tests/test_shopping.py", "tests/test_tasks.py", "tests/test_meals.py", "ai_gateway/tests"]
    print("Fresh PostgreSQL, NOSUPERUSER/NOBYPASSRLS application; synthetic inference only.", flush=True)
    with (cluster / "pytest.log").open("w", encoding="utf-8") as log:
        result = subprocess.run([sys.executable, "-u", "-m", "pytest", *selected, "--tb=short"],
            cwd=ROOT / "backend", env=environment, creationflags=flags,
            stdin=subprocess.DEVNULL, stdout=log, stderr=subprocess.STDOUT)
    print((cluster / "pytest.log").read_text(encoding="utf-8"), flush=True)
    (cluster / "result.json").write_text(json.dumps({"exit_code": result.returncode,
        "isolated_postgres": True, "billed_inference": 0, "manual_data_writes": 0}), encoding="utf-8")
    print("Evidence:", cluster, flush=True)
    sys.exit(result.returncode)
finally:
    if started:
        subprocess.run([str(pg_bin / "pg_ctl.exe"), "-D", str(cluster / "data"), "-m", "fast", "-w", "-t", "30", "stop"], stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, creationflags=flags)
    print("Temporary PostgreSQL stopped; manual data preserved.", flush=True)
