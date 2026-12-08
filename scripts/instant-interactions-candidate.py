"""KY-037 owner test candidate: current source, fresh local PostgreSQL, fictional data only."""
from __future__ import annotations

import base64
import importlib.util
import json
import os
from pathlib import Path
import secrets
import sys
import uuid

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("instant_candidate_helpers", ROOT / "scripts/family-savings-candidate.py")
helpers = importlib.util.module_from_spec(spec)
spec.loader.exec_module(helpers)
base = helpers.base
helpers.__file__ = __file__
base.__file__ = __file__
base.STORE = ROOT / ".local-test/instant-interactions-candidate"
base.STATE = base.STORE / "state.json"


def state():
    value = base.load(base.STATE)
    if Path(value["directory"]).resolve() != base.STORE.resolve() or value["database"] != "khaneyar_instant_candidate":
        raise RuntimeError("candidate_state_invalid")
    if base.STORE.is_symlink() or base.STORE.resolve().parent != (ROOT / ".local-test").resolve():
        raise RuntimeError("candidate_path_invalid")
    return value


def seed(value):
    status, auth = base.request(value, "/api/v1/auth/login", {"phone": base.PUBLIC_PHONE, "password": base.PUBLIC_PASSWORD})
    if status != 200:
        status, auth = base.request(value, "/api/v1/auth/register", {"family_name": "خانوادهٔ آزمایشی تعامل فوری",
            "member_name": "آزمایش KY-037", "phone": base.PUBLIC_PHONE, "password": base.PUBLIC_PASSWORD})
    if status != 200:
        raise RuntimeError("candidate_registration_failed")
    token = auth["session_token"]
    fixtures = [("/accounts", {"member_id": auth["member"]["id"], "title": title, "kind": "wallet", "initial_balance": "1000000"})
                for title in ("کیف آزمایش یک", "کیف آزمایش دو")]
    fixtures += [("/pets", {"name": "پیشی آزمایش", "species": "گربه"}),
        ("/vehicles", {"title": "خودروی آزمایش", "odometer": 100}),
        ("/equipment", {"title": "وسیلهٔ آزمایش"})]
    for path, payload in fixtures:
        status, _ = base.request(value, "/api/v1" + path, payload, token)
        if status not in (200, 201):
            raise RuntimeError("candidate_fixture_failed_" + path.replace("/", "_"))
    value["seeded"] = True
    base.save(base.STATE, value)


def initialize():
    if base.STORE.exists():
        raise RuntimeError("candidate_directory_already_exists_use_start_or_check")
    base.STORE.mkdir(parents=True)
    value = {"id": "KY037-" + uuid.uuid4().hex[:12], "directory": str(base.STORE),
        "database": "khaneyar_instant_candidate", "pg_port": base.free_port(), "web_port": int(os.environ.get("KY037_CANDIDATE_PORT", "5797")),
        "signing_secret": secrets.token_hex(32), "rate_salt": secrets.token_hex(32),
        "document_key": base64.b64encode(secrets.token_bytes(32)).decode(),
        "preview_access_key": secrets.token_urlsafe(32), "seeded": False}
    base.save(base.STATE, value)
    base.save(base.STORE / "runtime.json", {})
    with (base.STORE / "build.log").open("w", encoding="utf-8") as log:
        base.run(["node", str(ROOT / "node_modules/typescript/bin/tsc"), "-b"], cwd=ROOT, stdout=log, stderr=log)
        base.run(["node", str(ROOT / "node_modules/vite/bin/vite.js"), "build", "--mode", "local-sandbox", "--outDir", str(base.STORE / "site")], cwd=ROOT, stdout=log, stderr=log)
    pg_bin = Path(base.local_configuration()["PgBin"])
    base.run([str(pg_bin / "initdb.exe"), "-D", str(base.STORE / "pgdata"), "-U", "candidate_bootstrap", "--auth=trust", "--encoding=UTF8", "--locale=C"],
             stdout=base.subprocess.DEVNULL, stderr=base.subprocess.PIPE)
    base.pg(value, "start")
    base.run([str(pg_bin / "psql.exe"), "-X", "-w", "-h", "127.0.0.1", "-p", str(value["pg_port"]), "-U", "candidate_bootstrap", "-d", "postgres",
              "-v", "ON_ERROR_STOP=1", "-c", "CREATE ROLE candidate_app LOGIN NOSUPERUSER NOBYPASSRLS;"], stdout=base.subprocess.DEVNULL, stderr=base.subprocess.PIPE)
    base.run([str(pg_bin / "createdb.exe"), "-h", "127.0.0.1", "-p", str(value["pg_port"]), "-U", "candidate_bootstrap", "-O", "candidate_app", value["database"]],
             stdout=base.subprocess.DEVNULL, stderr=base.subprocess.PIPE)
    with (base.STORE / "bootstrap.log").open("w", encoding="utf-8") as log:
        base.run([sys.executable, str(Path(__file__).resolve()), "bootstrap"], cwd=ROOT, stdout=log, stderr=log)
    base.start(value)
    seed(value)
    return value


def refresh():
    value = state()
    import socket
    with socket.socket() as probe:
        running = probe.connect_ex(("127.0.0.1", value["web_port"])) == 0
    if running:
        status, meta = base.request(value, "/__candidate/meta")
        if status != 200 or meta.get("id") != value["id"] or meta.get("pid") != value.get("server_pid"):
            raise RuntimeError("candidate_process_identity_mismatch")
    import os
    import signal
    if running:
        os.kill(value["server_pid"], signal.SIGTERM)
    # Rebuild only this candidate's public site. Its database/uploads are preserved.
    with (base.STORE / "build.log").open("w", encoding="utf-8") as log:
        base.run(["node", str(ROOT / "node_modules/typescript/bin/tsc"), "-b"], cwd=ROOT, stdout=log, stderr=log)
        base.run(["node", str(ROOT / "node_modules/vite/bin/vite.js"), "build", "--mode", "local-sandbox", "--outDir", str(base.STORE / "site")], cwd=ROOT, stdout=log, stderr=log)
    base.start(value)
    base.check(value)


base.seed, base.initialize, base.state = seed, initialize, state
if __name__ == "__main__":
    try:
        if sys.argv[1:] == ["refresh"]:
            refresh()
        else:
            base.main()
    except Exception as error:
        print(json.dumps({"error_type": type(error).__name__, "detail": str(error) if isinstance(error, RuntimeError) else "see_candidate_private_logs"}), file=sys.stderr)
        sys.exit(1)
