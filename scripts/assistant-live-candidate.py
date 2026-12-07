"""Isolated real API + built PWA, fictional data, separate PostgreSQL cluster.

No production deployment, manual sandbox migration or provider substitution.
The existing private gateway configuration is read in memory, never copied into
the served directory. Model compatibility is checked before any inference.
"""
from __future__ import annotations

import argparse
import base64
from datetime import date
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import secrets
import socket
import subprocess
import sys
import time
import urllib.error
import urllib.request
import uuid

ROOT = Path(__file__).resolve().parents[1]
RELEASE_PREVIEW = os.environ.get("KHANEYAR_RELEASE_PREVIEW") == "0.24.0"
STORE = ROOT / (".local-test/assistant-release-live-0240" if RELEASE_PREVIEW else ".local-test/assistant-live-20261207")
STATE = STORE / "state.json"
PUBLIC_PHONE = "09000000001"
PUBLIC_PASSWORD = "Test12345!"
FLAGS = getattr(subprocess, "CREATE_NO_WINDOW", 0)


def save(path, value):
    path.write_text(json.dumps(value, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def load(path):
    return json.loads(path.read_text(encoding="utf-8-sig"))


def common_root():
    common = subprocess.check_output(["git", "rev-parse", "--path-format=absolute", "--git-common-dir"], cwd=ROOT, text=True).strip()
    return Path(common).parent


def local_configuration():
    return load(common_root() / ".local-test/config.json")


def state():
    value = load(STATE)
    if Path(value["directory"]).resolve() != STORE.resolve() or value["database"] != "khaneyar_assistant_candidate":
        raise RuntimeError("candidate_state_invalid")
    if STORE.is_symlink() or STORE.resolve().parent != (ROOT / ".local-test").resolve():
        raise RuntimeError("candidate_path_invalid")
    return value


def free_port():
    with socket.socket() as listener:
        listener.bind(("127.0.0.1", 0))
        return listener.getsockname()[1]


def refresh_source_record(value):
    spec = importlib.util.spec_from_file_location("assistant_eval", ROOT / "scripts/assistant-eval.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    value["source_commit"] = subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=ROOT, text=True).strip()
    value["application_fingerprint"] = module.source_fingerprint()
    assets = {}
    for path in sorted((STORE / "site").rglob("*")):
        if path.is_symlink():
            raise RuntimeError("candidate_site_symlink_refused")
        if path.is_file():
            assets[path.relative_to(STORE / "site").as_posix()] = hashlib.sha256(path.read_bytes()).hexdigest()
    value["site_sha256"] = module.digest(module.encoded(assets))
    save(STORE / "asset-hashes.json", assets)
    save(STATE, value)


def run(args, **kwargs):
    return subprocess.run(args, check=True, creationflags=FLAGS, **kwargs)


def pg(value, operation):
    args = [str(Path(local_configuration()["PgBin"]) / "pg_ctl.exe"), "-D", str(STORE / "pgdata"), "-w", "-t", "30"]
    if operation == "start":
        args += ["-l", str(STORE / "postgres.log"), "-o", f"-h 127.0.0.1 -p {value['pg_port']} -c timezone=UTC", "start"]
    else:
        args += ["-m", "fast", "stop"]
    # A background postmaster can inherit the Windows stderr pipe even with
    # -l logging; PIPE would keep communicate() waiting after pg_ctl exits.
    run(args, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)


def configure(value):
    sys.path.insert(0, str(ROOT / "backend"))
    cfg = local_configuration()
    if RELEASE_PREVIEW:
        # Same private token, forwarded only to the separate candidate gateway.
        cfg = {**cfg, "AiSmsGatewayUrl": "http://127.0.0.1:5812"}
    # An explicit fresh Settings(_env_file=None) prevents dotenv fallback.
    environment = {
        "APP_ENV": "local-sandbox", "DEBUG": "false", "PYTHONUTF8": "1",
        "DATABASE_URL": f"postgresql+psycopg://candidate_app@127.0.0.1:{value['pg_port']}/{value['database']}",
        "STORAGE_DIR": str(STORE / "uploads"), "KHANEYAR_RUNTIME_FILE": str(STORE / "runtime.json"),
        "FILE_SIGNING_SECRET": value["signing_secret"], "RATE_LIMIT_SALT": value["rate_salt"],
        "DOCUMENT_ENCRYPTION_KEY": value["document_key"],
        "AI_SMS_GATEWAY_URL": cfg.get("AiSmsGatewayUrl", ""), "AI_SMS_GATEWAY_TOKEN": cfg.get("AiSmsGatewayToken", ""),
        "DEEPSEEK_API_KEY": "", "OPENROUTER_API_KEY": "", "AI_CONNECTION_MODE": "gateway",
        "AI_REQUESTS_PER_DAY": "20", "AI_FAMILY_REQUESTS_PER_DAY": "20", "AI_MAX_CONCURRENT": "1",
        "SUPPORT_USERNAME": "", "SUPPORT_PASSWORD_HASH": "", "SUPPORT_ORIGINS": "", "CORS_ORIGINS": "",
    }
    for key in ("SMS_API_KEY", "SMS_PROVIDER", "SMS_SENDER", "SMS_TEMPLATE", "STORAGE_ENDPOINT", "STORAGE_BUCKET",
                "STORAGE_ACCESS_KEY", "STORAGE_SECRET_KEY", "BRSAPI_KEY", "FILES_BASE_URL"):
        environment[key] = ""
    os.environ.update(environment)
    from app.core.config import Settings, settings
    isolated = Settings(_env_file=None)
    for field in Settings.model_fields:
        setattr(settings, field, getattr(isolated, field))
    return settings


def bootstrap(value):
    configure(value)
    from alembic import command
    from alembic.config import Config
    from sqlalchemy import create_engine, text
    admin_url = f"postgresql+psycopg://candidate_bootstrap@127.0.0.1:{value['pg_port']}/{value['database']}"
    cfg = Config(str(ROOT / "backend/alembic.ini"))
    cfg.set_main_option("script_location", str(ROOT / "backend/alembic"))
    cfg.attributes["migration_url"] = admin_url
    command.upgrade(cfg, "head")
    engine = create_engine(admin_url, hide_parameters=True)
    with engine.begin() as connection:
        connection.execute(text("GRANT USAGE ON SCHEMA public TO candidate_app"))
        connection.execute(text("GRANT SELECT,INSERT,UPDATE,DELETE ON ALL TABLES IN SCHEMA public TO candidate_app"))
        connection.execute(text("GRANT USAGE,SELECT ON ALL SEQUENCES IN SCHEMA public TO candidate_app"))
        connection.execute(text("GRANT EXECUTE ON FUNCTION public.wallet_ledger_balance(uuid,uuid) TO candidate_app"))
        connection.execute(text("GRANT EXECUTE ON FUNCTION public.wallet_account_has_transactions(uuid) TO candidate_app"))
        connection.execute(text("UPDATE app_settings SET otp_enabled=false,dev_mode=false WHERE id=1"))
        # Seed settings only if migrations did not insert the singleton.
        connection.execute(text("INSERT INTO app_settings (id,otp_enabled,dev_mode) VALUES (1,false,false) ON CONFLICT (id) DO NOTHING"))
    engine.dispose()


def request(value, path, payload=None, token=None, *, timeout=30):
    headers = {"Content-Type": "application/json", "X-Khaneyar-Money-Contract": "decimal-v1"}
    if token:
        headers["Authorization"] = "Bearer " + token
    data = json.dumps(payload, ensure_ascii=False).encode("utf-8") if payload is not None else None
    req = urllib.request.Request(f"http://127.0.0.1:{value['web_port']}" + path, data=data, headers=headers)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as response:
            return response.status, json.load(response)
    except urllib.error.HTTPError as error:
        try:
            body = json.load(error)
        except ValueError:
            body = {"error": "NON_JSON_RESPONSE"}
        return error.code, body


def seed(value):
    status, auth = request(value, "/api/v1/auth/register", {
        "family_name": "خانوادهٔ ساختگی — تست دستیار KY-026", "member_name": "مدیر آزمایشی",
        "phone": PUBLIC_PHONE, "password": PUBLIC_PASSWORD,
    })
    if status != 200:
        raise RuntimeError("candidate_registration_failed")
    token = auth["session_token"]
    def create(path, payload):
        status, result = request(value, "/api/v1" + path, payload, token)
        if status not in (200, 201, 204):
            raise RuntimeError("candidate_fixture_failed_" + path.replace("/", "_"))
        return result
    for title, quantity, unit in (("نان", "1", "عدد"), ("پنیر", "100", "گرم"), ("گردو", "100", "گرم"), ("تخم مرغ", "0", "عدد")):
        create("/inventory", {"title": title, "quantity": quantity, "unit": unit})
    create("/shopping/lists", {"title": "خرید آزمایشی"})
    create("/tasks", {"title": "جارو کردن", "due_date": date.today().isoformat()})
    create("/meals/dishes", {"title": "نان و پنیر", "ingredients": [
        {"title": "نان", "qty": "1", "unit": "عدد"}, {"title": "پنیر", "qty": "50", "unit": "گرم"}]})
    value["seeded"] = True
    save(STATE, value)


def serve(value):
    configure(value)
    import uvicorn
    from fastapi.staticfiles import StaticFiles
    from app.main import app

    if RELEASE_PREVIEW:
        from fastapi.responses import JSONResponse, RedirectResponse

        @app.middleware("http")
        async def preview_access(request, call_next):
            if request.url.hostname in {"127.0.0.1", "localhost"}:
                return await call_next(request)
            supplied = request.query_params.get("preview_key", "")
            if supplied and secrets.compare_digest(supplied, value["preview_access_key"]):
                response = RedirectResponse("/", status_code=303)
                response.set_cookie("ky024_preview", supplied, secure=True, httponly=True,
                                    samesite="lax", max_age=86400)
                response.headers["Cache-Control"] = "no-store"
                return response
            if not secrets.compare_digest(request.cookies.get("ky024_preview", ""), value["preview_access_key"]):
                return JSONResponse({"error": "PREVIEW_ACCESS_REQUIRED"}, status_code=403)
            return await call_next(request)

    @app.get("/__candidate/meta")
    def metadata():
        return {"id": value["id"], "pid": os.getpid(), "source_commit": value["source_commit"],
                "application_fingerprint": value["application_fingerprint"], "site_sha256": value.get("site_sha256"),
                "data": "fictional_isolated_postgresql",
                "production": False, "model_mode": "configured_gateway_no_substitution"}

    app.mount("/", StaticFiles(directory=str(STORE / "site"), html=True), name="candidate_frontend")
    uvicorn.run(app, host="0.0.0.0", port=value["web_port"], access_log=False)


def start(value):
    # The cluster must already belong to this candidate; never adopt a port/PID.
    if not (STORE / "pgdata/postmaster.pid").exists():
        pg(value, "start")
    with socket.socket() as listener:
        listener.bind(("0.0.0.0", value["web_port"]))
    refresh_source_record(value)
    output = (STORE / "server.log").open("ab")
    detached = getattr(subprocess, "DETACHED_PROCESS", 0) | getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0)
    child = subprocess.Popen([sys.executable, str(Path(__file__).resolve()), "serve"], cwd=ROOT,
                             stdin=subprocess.DEVNULL, stdout=output, stderr=output, creationflags=detached)
    value["server_pid"] = child.pid
    save(STATE, value)
    for _ in range(40):
        if child.poll() is not None:
            raise RuntimeError("candidate_server_failed_see_private_log")
        try:
            status, meta = request(value, "/__candidate/meta", timeout=1)
            if status == 200 and meta["id"] == value["id"] and meta["pid"] == child.pid:
                return
        except (OSError, ValueError):
            pass
        time.sleep(.5)
    raise RuntimeError("candidate_start_timeout")


def initialize():
    if STORE.exists():
        raise RuntimeError("candidate_directory_already_exists_use_start_or_check")
    STORE.mkdir(parents=True)
    cfg = local_configuration()
    spec = importlib.util.spec_from_file_location("assistant_eval", ROOT / "scripts/assistant-eval.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    value = {"id": "KY026-live-" + uuid.uuid4().hex[:12], "directory": str(STORE),
              "database": "khaneyar_assistant_candidate", "pg_port": free_port(), "web_port": 5792 if RELEASE_PREVIEW else 5790,
             "source_commit": subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=ROOT, text=True).strip(),
             "application_fingerprint": module.source_fingerprint(), "signing_secret": secrets.token_hex(32),
             "rate_salt": secrets.token_hex(32), "document_key": base64.b64encode(secrets.token_bytes(32)).decode(),
              "seeded": False}
    if RELEASE_PREVIEW:
        value["preview_access_key"] = secrets.token_urlsafe(32)
    save(STATE, value)
    save(STORE / "runtime.json", {})
    with (STORE / "build.log").open("w", encoding="utf-8") as log:
        run(["node", str(ROOT / "node_modules/typescript/bin/tsc"), "-b"], cwd=ROOT, stdout=log, stderr=log)
        run(["node", str(ROOT / "node_modules/vite/bin/vite.js"), "build", "--mode", "local-sandbox", "--outDir", str(STORE / "site")], cwd=ROOT, stdout=log, stderr=log)
    run([str(Path(cfg["PgBin"]) / "initdb.exe"), "-D", str(STORE / "pgdata"), "-U", "candidate_bootstrap",
         "--auth=trust", "--encoding=UTF8", "--locale=C"], stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)
    pg(value, "start")
    run([str(Path(cfg["PgBin"]) / "psql.exe"), "-X", "-w", "-h", "127.0.0.1", "-p", str(value["pg_port"]),
         "-U", "candidate_bootstrap", "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-c", "CREATE ROLE candidate_app LOGIN NOSUPERUSER NOBYPASSRLS;"], stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)
    run([str(Path(cfg["PgBin"]) / "createdb.exe"), "-h", "127.0.0.1", "-p", str(value["pg_port"]),
         "-U", "candidate_bootstrap", "-O", "candidate_app", value["database"]], stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)
    with (STORE / "bootstrap.log").open("w", encoding="utf-8") as log:
        run([sys.executable, str(Path(__file__).resolve()), "bootstrap"], cwd=ROOT, stdout=log, stderr=log)
    start(value)
    seed(value)
    return value


def check(value):
    status, meta = request(value, "/__candidate/meta")
    if status != 200 or meta["id"] != value["id"]:
        raise RuntimeError("candidate_identity_check_failed")
    status, auth = request(value, "/api/v1/auth/login", {"phone": PUBLIC_PHONE, "password": PUBLIC_PASSWORD})
    if status != 200:
        raise RuntimeError("candidate_login_failed")
    status, caps = request(value, "/api/v1/assistant/capabilities", token=auth["session_token"])
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as route:
        try:
            route.connect(("192.0.2.1", 9))  # Local route selection; sends no packet.
            lan = route.getsockname()[0]
        except OSError:
            lan = None
    result = {**meta, "loopback_url": f"http://127.0.0.1:{value['web_port']}",
              "lan_url": f"http://{lan}:{value['web_port']}" if lan else None,
              "login_phone": PUBLIC_PHONE, "login_password": PUBLIC_PASSWORD,
              "assistant_capabilities_http": status, "assistant_status": caps.get("status"),
              "real_phone_access": "not_observed", "check_inference_calls": 0}
    save(STORE / "delivery.json", result)
    print(json.dumps(result, ensure_ascii=True, indent=2))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", choices=("init", "start", "serve", "bootstrap", "check", "stop"))
    args = parser.parse_args()
    if args.command == "init":
        check(initialize())
        return
    value = state()
    if args.command == "serve":
        serve(value)
    elif args.command == "bootstrap":
        bootstrap(value)
    elif args.command == "start":
        start(value)
        if not value["seeded"]:
            seed(value)
        check(value)
    elif args.command == "check":
        check(value)
    else:
        status, meta = request(value, "/__candidate/meta")
        if status != 200 or meta.get("id") != value["id"] or meta.get("pid") != value.get("server_pid"):
            raise RuntimeError("candidate_process_identity_mismatch")
        import signal
        os.kill(value["server_pid"], signal.SIGTERM)
        pg(value, "stop")
        print("Candidate stopped; its fictional data is preserved.")


if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        # No credential-bearing subprocess command/environment or HTTP body.
        print(json.dumps({"error_type": type(error).__name__, "detail": str(error) if isinstance(error, RuntimeError) else "see_candidate_private_logs"}), file=sys.stderr)
        sys.exit(1)
