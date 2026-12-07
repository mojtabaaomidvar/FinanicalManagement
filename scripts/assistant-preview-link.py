"""Temporary HTTPS link for the fictional candidate; no DNS/firewall changes."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import signal
import subprocess
import sys
import time
import urllib.request

ROOT = Path(__file__).resolve().parents[1]
BINARY = Path(os.environ["LOCALAPPDATA"]) / "Temp/opencode/preview-tools/cloudflared-2026.12.0-windows-amd64.exe"
SHA256 = "d0e5ea55d46d0d28e5b55029f5a960b08751594634eb75e43652aeeb0082bcba"
DIRECTORY = ROOT / ".local-test/assistant-live-20261207"
RECORD = DIRECTORY / "tunnel.json"


def identity(pid):
    result = subprocess.run(["powershell", "-NoProfile", "-Command",
        f"Get-Process -Id {int(pid)} -ErrorAction Stop | Select-Object Path,@{{Name='StartTicks';Expression={{$_.StartTime.ToUniversalTime().Ticks.ToString()}}}} | ConvertTo-Json -Compress"],
        capture_output=True, text=True, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    return json.loads(result.stdout) if result.returncode == 0 else None


def stop(value):
    actual = identity(value["pid"])
    if actual is None:
        return
    if (Path(actual["Path"]).resolve() != BINARY.resolve() or actual["StartTicks"] != value["start_ticks"]
            or value["binary_sha256"] != SHA256):
        raise RuntimeError("tunnel_process_identity_mismatch")
    os.kill(value["pid"], signal.SIGTERM)


def write(value):
    RECORD.write_text(json.dumps(value, indent=2) + "\n", encoding="utf-8")


def check(value, candidate):
    public_url = value.get("url", "")
    if not re.fullmatch(r"https://[a-z0-9-]+\.trycloudflare\.com", public_url):
        raise RuntimeError("no_verified_preview_url")
    with urllib.request.urlopen(public_url + "/__candidate/meta", timeout=20) as response:
        meta = json.load(response)
    if meta.get("id") != candidate["id"] or meta.get("production") is not False:
        raise RuntimeError("public_candidate_identity_mismatch")
    with urllib.request.urlopen(public_url + "/", timeout=20) as response:
        actual = hashlib.sha256(response.read()).hexdigest()
    expected = hashlib.sha256((DIRECTORY / "site/index.html").read_bytes()).hexdigest()
    if actual != expected:
        raise RuntimeError("public_preview_body_hash_mismatch")
    value.update(verified=True, index_sha256=actual, application_fingerprint=meta["application_fingerprint"])
    value.pop("verification_failure_type", None)
    write(value)
    print(json.dumps({key: value.get(key) for key in ("candidate", "url", "verified", "temporary", "index_sha256")}))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", choices=("start", "check", "stop", "restart"))
    args = parser.parse_args()
    candidate = json.loads((DIRECTORY / "state.json").read_text(encoding="utf-8"))
    with urllib.request.urlopen(f"http://127.0.0.1:{candidate['web_port']}/__candidate/meta", timeout=5) as response:
        local = json.load(response)
    if local.get("id") != candidate["id"] or local.get("production") is not False:
        raise RuntimeError("isolated_candidate_required")
    old = json.loads(RECORD.read_text(encoding="utf-8")) if RECORD.exists() else None
    if old and args.command in {"stop", "restart"}:
        stop(old)
        history = DIRECTORY / ("tunnel-history-" + str(time.time_ns()) + ".json")
        history.write_text(json.dumps(old, indent=2) + "\n", encoding="utf-8")
        if args.command == "stop":
            old.update(verified=False, stopped=True)
            write(old)
            print("Owned temporary tunnel stopped; candidate and data preserved.")
            return
    elif old:
        check(old, candidate)
        return
    if args.command in {"check", "stop"}:
        raise RuntimeError("no_tunnel_record")
    if hashlib.sha256(BINARY.read_bytes()).hexdigest() != SHA256:
        raise RuntimeError("verified_portable_cloudflared_required")
    logfile = DIRECTORY / ("tunnel-http2-" + str(time.time_ns()) + ".log")
    with logfile.open("ab") as log:
        child = subprocess.Popen([str(BINARY), "tunnel", "--no-autoupdate", "--url", f"http://127.0.0.1:{candidate['web_port']}"],
            stdin=subprocess.DEVNULL, stdout=log, stderr=log,
            env={**os.environ, "TUNNEL_TRANSPORT_PROTOCOL": "http2"},
            creationflags=getattr(subprocess, "DETACHED_PROCESS", 0) | getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0))
    actual = identity(child.pid)
    if actual is None:
        raise RuntimeError("tunnel_start_failed")
    value = {"pid": child.pid, "path": actual["Path"], "start_ticks": actual["StartTicks"], "binary_sha256": SHA256,
             "candidate": candidate["id"], "temporary": True, "verified": False, "log": str(logfile), "protocol": "http2"}
    write(value)
    for _ in range(80):
        if child.poll() is not None:
            raise RuntimeError("tunnel_exited_see_its_private_log")
        match = re.search(r"https://[a-z0-9-]+\.trycloudflare\.com", logfile.read_text(encoding="utf-8", errors="replace"))
        if match:
            value["url"] = match[0]
            write(value)
            check(value, candidate)
            return
        time.sleep(.5)
    raise RuntimeError("temporary_https_link_not_ready")


if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        print(json.dumps({"error_type": type(error).__name__, "detail": str(error) if isinstance(error, RuntimeError) else "temporary_link_not_verified"}))
        sys.exit(1)
