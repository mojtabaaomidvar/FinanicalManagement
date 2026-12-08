"""Access-key protected HTTPS preview for the fictional KY-037 candidate."""
import importlib.util
import json
import os
from pathlib import Path
import sys
import time

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("instant_preview_helpers", ROOT / "scripts/family-savings-preview-link.py")
helpers = importlib.util.module_from_spec(spec)
spec.loader.exec_module(helpers)
helpers.base.DIRECTORY = ROOT / ".local-test/instant-interactions-candidate"
helpers.base.RECORD = helpers.base.DIRECTORY / "tunnel.json"


def serve():
    """Own the tunnel for this long-running tool job instead of an exited shell."""
    base = helpers.base
    candidate = json.loads((base.DIRECTORY / "state.json").read_text(encoding="utf-8"))
    with base.urllib.request.urlopen(f"http://127.0.0.1:{candidate['web_port']}/__candidate/meta", timeout=5) as response:
        meta = json.load(response)
    if meta.get("id") != candidate["id"] or meta.get("production") is not False:
        raise RuntimeError("isolated_candidate_required")
    if base.RECORD.exists():
        old = json.loads(base.RECORD.read_text(encoding="utf-8"))
        actual = base.identity(old["pid"])
        if actual is not None and actual.get("StartTicks") == old.get("start_ticks"):
            raise RuntimeError("candidate_tunnel_already_running_use_check")
        (base.DIRECTORY / f"tunnel-history-{time.time_ns()}.json").write_text(json.dumps(old, indent=2), encoding="utf-8")
    if base.hashlib.sha256(base.BINARY.read_bytes()).hexdigest() != base.SHA256:
        raise RuntimeError("verified_portable_cloudflared_required")
    logfile = base.DIRECTORY / f"tunnel-owned-{time.time_ns()}.log"
    with logfile.open("ab") as log:
        child = base.subprocess.Popen([str(base.BINARY), "tunnel", "--no-autoupdate", "--url", f"http://127.0.0.1:{candidate['web_port']}"],
            stdin=base.subprocess.DEVNULL, stdout=log, stderr=log,
            env={**os.environ, "TUNNEL_TRANSPORT_PROTOCOL": "http2"})
    actual = base.identity(child.pid)
    if actual is None:
        raise RuntimeError("tunnel_start_failed")
    value = {"pid": child.pid, "path": actual["Path"], "start_ticks": actual["StartTicks"], "binary_sha256": base.SHA256,
        "candidate": candidate["id"], "temporary": True, "verified": False, "log": str(logfile), "protocol": "http2"}
    base.write(value)
    try:
        for _ in range(80):
            if child.poll() is not None:
                raise RuntimeError("tunnel_exited_see_its_private_log")
            match = base.re.search(r"https://[a-z0-9-]+\.trycloudflare\.com", logfile.read_text(encoding="utf-8", errors="replace"))
            if match:
                value["url"] = match[0]
                base.write(value)
                print(json.dumps({"candidate": candidate["id"], "url": value["url"], "status": "awaiting_access_verification"}), flush=True)
                break
            time.sleep(.5)
        else:
            raise RuntimeError("temporary_https_link_not_ready")
        child.wait()
    finally:
        if child.poll() is None:
            base.stop(value)


if __name__ == "__main__":
    try:
        if sys.argv[1:] == ["serve"]:
            serve()
        else:
            helpers.base.main()
    except Exception as error:
        print(json.dumps({"error_type": type(error).__name__,
            "detail": str(error) if isinstance(error, RuntimeError) else "public_link_not_verified"}))
        sys.exit(1)
