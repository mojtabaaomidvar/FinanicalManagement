"""KY-004 real API/PWA candidate, isolated PostgreSQL and fictional money only.

Reuses the existing candidate process/build helpers. No private gateway or API
credentials are read; all inference, SMS and external storage are disabled.
"""
from __future__ import annotations

import base64
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import secrets
import sys
import uuid

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("savings_candidate_base", ROOT / "scripts/assistant-live-candidate.py")
base = importlib.util.module_from_spec(spec)
spec.loader.exec_module(base)
base.__file__ = __file__  # Child bootstrap/serve commands enter this configured launcher.
base.STORE = ROOT / ".local-test/family-savings-candidate"
base.STATE = base.STORE / "state.json"
base.RELEASE_PREVIEW = True


def refresh_source_record(value):
    paths = [path for folder in ("backend/app", "backend/alembic", "src", "public") for path in (ROOT / folder).rglob("*")
             if path.is_file() and "__pycache__" not in path.parts and path.suffix != ".pyc"]
    paths += [ROOT / name for name in ("package.json", "package-lock.json", "release-history.json", "vite.config.ts", "index.html")]
    sources = {path.relative_to(ROOT).as_posix(): hashlib.sha256(path.read_bytes().replace(b"\r\n", b"\n")).hexdigest() for path in sorted(paths)}
    value["source_commit"] = base.subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=ROOT, text=True).strip()
    value["application_fingerprint"] = hashlib.sha256(json.dumps(sources, sort_keys=True).encode()).hexdigest()
    assets = {path.relative_to(base.STORE / "site").as_posix(): hashlib.sha256(path.read_bytes()).hexdigest()
              for path in sorted((base.STORE / "site").rglob("*")) if path.is_file()}
    value["site_sha256"] = hashlib.sha256(json.dumps(assets, sort_keys=True).encode()).hexdigest()
    base.save(base.STORE / "asset-hashes.json", assets)
    base.save(base.STORE / "source-hashes.json", sources)
    base.save(base.STATE, value)


def configure(value):
    sys.path.insert(0, str(ROOT / "backend"))
    environment = {
        "APP_ENV": "local-sandbox", "DEBUG": "false", "PYTHONUTF8": "1",
        "DATABASE_URL": f"postgresql+psycopg://candidate_app@127.0.0.1:{value['pg_port']}/{value['database']}",
        "STORAGE_DIR": str(base.STORE / "uploads"), "KHANEYAR_RUNTIME_FILE": str(base.STORE / "runtime.json"),
        "FILE_SIGNING_SECRET": value["signing_secret"], "RATE_LIMIT_SALT": value["rate_salt"],
        "DOCUMENT_ENCRYPTION_KEY": value["document_key"], "AI_CONNECTION_MODE": "auto",
        "AI_REQUESTS_PER_DAY": "0", "AI_FAMILY_REQUESTS_PER_DAY": "0", "AI_MAX_CONCURRENT": "0",
    }
    for name in ("AI_SMS_GATEWAY_URL", "AI_SMS_GATEWAY_TOKEN", "DEEPSEEK_API_KEY", "OPENROUTER_API_KEY",
                 "SMS_API_KEY", "SMS_PROVIDER", "SMS_SENDER", "SMS_TEMPLATE", "STORAGE_ENDPOINT", "STORAGE_BUCKET",
                 "STORAGE_ACCESS_KEY", "STORAGE_SECRET_KEY", "BRSAPI_KEY", "FILES_BASE_URL", "SUPPORT_USERNAME",
                 "SUPPORT_PASSWORD_HASH", "SUPPORT_ORIGINS", "CORS_ORIGINS"):
        environment[name] = ""
    os.environ.update(environment)
    from app.core.config import Settings, settings
    isolated = Settings(_env_file=None)
    for field in Settings.model_fields:
        setattr(settings, field, getattr(isolated, field))
    return settings


bootstrap_base = base.bootstrap


def bootstrap(value):
    bootstrap_base(value)
    from sqlalchemy import create_engine, text
    engine = create_engine(f"postgresql+psycopg://candidate_bootstrap@127.0.0.1:{value['pg_port']}/{value['database']}", hide_parameters=True)
    signatures = ("savings_viewer()", "savings_goal_access(uuid,boolean)", "savings_wallet_access(uuid,boolean)",
        "savings_hidden_wallets()", "savings_total(uuid,boolean)", "savings_protected_member(uuid)",
        "savings_receipt_goal(uuid)", "savings_forget_private(uuid)", "savings_touch_goal(uuid)", "savings_can_link(uuid,uuid)")
    with engine.begin() as connection:
        for signature in signatures:
            connection.exec_driver_sql("GRANT EXECUTE ON FUNCTION public." + signature + " TO candidate_app")
        assert connection.execute(text("SELECT rolsuper,rolbypassrls FROM pg_roles WHERE rolname='candidate_app'")).one() == (False, False)
    engine.dispose()


def seed(value):
    status, auth = base.request(value, "/api/v1/auth/login", {"phone": base.PUBLIC_PHONE, "password": base.PUBLIC_PASSWORD})
    if status != 200:
        status, auth = base.request(value, "/api/v1/auth/register", {
        "family_name": "خانوادهٔ آزمایشی پس‌انداز", "member_name": "مدیر آزمایش KY-004",
        "phone": base.PUBLIC_PHONE, "password": base.PUBLIC_PASSWORD,
        })
    if status != 200:
        raise RuntimeError("candidate_registration_failed")
    token = auth["session_token"]

    def create(path, payload):
        status, result = base.request(value, "/api/v1" + path, payload, token)
        if status not in (200, 201):
            raise RuntimeError("candidate_fixture_failed_" + path.replace("/", "_"))
        return result

    def command(**body):
        return {"operation_id": str(uuid.uuid4()), "confirmed": True, **body}

    actor = auth["member"]["id"]
    source = create("/accounts", {"member_id": actor, "title": "کیف شخصی آزمایش", "kind": "wallet", "initial_balance": "1000"})
    create("/accounts", {"member_id": actor, "title": "حساب مشارکت آزمایش", "kind": "wallet", "initial_balance": "0"})
    goal = create("/family-savings", command(title="خرید بزرگ آزمایشی", target_amount="100", funding_mode="family_wallet", note="یادداشت مدیریتی آزمایشی"))
    create("/family-wallets/" + goal["wallet_account_id"] + "/transactions", command(base_revision=0, transaction={
        "type": "transfer", "amount": "150.25", "category": "transfer", "date": __import__("datetime").date.today().isoformat(),
        "account_id": source["id"], "to_account_id": goal["wallet_account_id"], "member_id": actor,
    }))
    create("/family-savings", command(title="پس‌انداز با حساب شخصی", target_amount="500", funding_mode="personal_accounts"))
    create("/goals", {"kind": "wish", "title": "آرزوی خصوصی آزمایشی", "status": "active", "reminder_enabled": False})
    value["seeded"] = True
    base.save(base.STATE, value)


def initialize():
    if base.STORE.exists():
        raise RuntimeError("candidate_directory_already_exists_use_start_or_check")
    base.STORE.mkdir(parents=True)
    value = {"id": "KY004-" + uuid.uuid4().hex[:12], "directory": str(base.STORE),
        "database": "khaneyar_assistant_candidate", "pg_port": base.free_port(), "web_port": 5794,
        "signing_secret": secrets.token_hex(32), "rate_salt": secrets.token_hex(32),
        "document_key": base64.b64encode(secrets.token_bytes(32)).decode(),
        "preview_access_key": secrets.token_urlsafe(32), "seeded": False}
    base.save(base.STATE, value)
    base.save(base.STORE / "runtime.json", {})
    with (base.STORE / "build.log").open("w", encoding="utf-8") as log:
        base.run(["node", str(ROOT / "node_modules/typescript/bin/tsc"), "-b"], cwd=ROOT, stdout=log, stderr=log)
        base.run(["node", str(ROOT / "node_modules/vite/bin/vite.js"), "build", "--mode", "local-sandbox", "--outDir", str(base.STORE / "site")], cwd=ROOT, stdout=log, stderr=log)
    pg_bin = Path(base.local_configuration()["PgBin"])
    base.run([str(pg_bin / "initdb.exe"), "-D", str(base.STORE / "pgdata"), "-U", "candidate_bootstrap",
              "--auth=trust", "--encoding=UTF8", "--locale=C"], stdout=base.subprocess.DEVNULL, stderr=base.subprocess.PIPE)
    base.pg(value, "start")
    base.run([str(pg_bin / "psql.exe"), "-X", "-w", "-h", "127.0.0.1", "-p", str(value["pg_port"]),
              "-U", "candidate_bootstrap", "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-c", "CREATE ROLE candidate_app LOGIN NOSUPERUSER NOBYPASSRLS;"], stdout=base.subprocess.DEVNULL, stderr=base.subprocess.PIPE)
    base.run([str(pg_bin / "createdb.exe"), "-h", "127.0.0.1", "-p", str(value["pg_port"]),
              "-U", "candidate_bootstrap", "-O", "candidate_app", value["database"]], stdout=base.subprocess.DEVNULL, stderr=base.subprocess.PIPE)
    with (base.STORE / "bootstrap.log").open("w", encoding="utf-8") as log:
        base.run([sys.executable, str(Path(__file__).resolve()), "bootstrap"], cwd=ROOT, stdout=log, stderr=log)
    base.start(value)
    seed(value)
    return value


def serve(value):
    # The serving shell owns the cluster lifetime on Windows. A detached child
    # from an exited initialization shell can lose its inherited process job.
    import socket
    with socket.socket() as probe:
        connected = probe.connect_ex(("127.0.0.1", value["pg_port"])) == 0
    if not connected:
        base.pg(value, "start")
    refresh_source_record(value)
    configure(value)
    import uvicorn
    from fastapi.responses import JSONResponse, RedirectResponse
    from fastapi.staticfiles import StaticFiles
    from app.main import app

    @app.middleware("http")
    async def preview_access(request, call_next):
        if request.url.hostname in {"127.0.0.1", "localhost"}:
            return await call_next(request)
        supplied = request.query_params.get("preview_key", "")
        if supplied and secrets.compare_digest(supplied, value["preview_access_key"]):
            response = RedirectResponse("/", status_code=303)
            response.set_cookie("ky004_preview", supplied, secure=True, httponly=True, samesite="lax", max_age=86400)
            response.headers["Cache-Control"] = "no-store"
            return response
        if not secrets.compare_digest(request.cookies.get("ky004_preview", ""), value["preview_access_key"]):
            return JSONResponse({"error": "PREVIEW_ACCESS_REQUIRED"}, status_code=403)
        return await call_next(request)

    @app.get("/__candidate/meta")
    def metadata():
        return {"id": value["id"], "pid": os.getpid(), "source_commit": value["source_commit"],
            "application_fingerprint": value["application_fingerprint"], "site_sha256": value.get("site_sha256"),
            "data": "fictional_isolated_postgresql", "production": False, "inference_enabled": False}

    value["server_pid"] = os.getpid()
    base.save(base.STATE, value)
    app.mount("/", StaticFiles(directory=str(base.STORE / "site"), html=True), name="candidate_frontend")
    uvicorn.run(app, host="127.0.0.1", port=value["web_port"], access_log=False)


base.configure, base.bootstrap, base.seed, base.initialize, base.serve = configure, bootstrap, seed, initialize, serve
base.refresh_source_record = refresh_source_record
if __name__ == "__main__":
    try:
        base.main()
    except Exception as error:
        print(json.dumps({"error_type": type(error).__name__, "detail": str(error) if isinstance(error, RuntimeError) else "see_candidate_private_logs"}), file=sys.stderr)
        sys.exit(1)
