"""Access-key protected HTTPS tunnel for only the fictional KY004 candidate."""
import importlib.util
import json
import os
from pathlib import Path
import secrets
import sys
from urllib.parse import urlencode
from urllib.request import build_opener, HTTPCookieProcessor
import http.cookiejar

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("savings_preview_base", ROOT / "scripts/assistant-preview-link.py")
base = importlib.util.module_from_spec(spec)
spec.loader.exec_module(base)
base.DIRECTORY = ROOT / ".local-test/family-savings-candidate"
base.RECORD = base.DIRECTORY / "tunnel.json"
# Use the native Windows resolver; the earlier Go resolver reported NXDOMAIN
# while Resolve-DnsName returned both official A records.
os.environ["GODEBUG"] = "netdns=cgo"


def check(value, candidate):
    public_url = value.get("url", "")
    if not base.re.fullmatch(r"https://[a-z0-9-]+\.trycloudflare\.com", public_url):
        raise RuntimeError("no_verified_preview_url")
    opener = build_opener(HTTPCookieProcessor(http.cookiejar.CookieJar()))
    link = public_url + "/?" + urlencode({"preview_key": candidate["preview_access_key"]})
    with opener.open(link, timeout=30) as response:
        index_hash = base.hashlib.sha256(response.read()).hexdigest()
    with opener.open(public_url + "/__candidate/meta", timeout=30) as response:
        meta = json.load(response)
    if meta["id"] != candidate["id"] or meta["production"] is not False:
        raise RuntimeError("public_candidate_identity_mismatch")
    if index_hash != base.hashlib.sha256((base.DIRECTORY / "site/index.html").read_bytes()).hexdigest():
        raise RuntimeError("public_candidate_build_mismatch")
    value.update(verified=True, index_sha256=index_hash, application_fingerprint=meta["application_fingerprint"])
    base.write(value)
    delivery = {"candidate": candidate["id"], "url": link, "verified": True, "temporary": True,
                "source_commit": meta["source_commit"], "site_sha256": meta["site_sha256"],
                "login_phone": "09000000001", "login_password": "Test12345!", "physical_phone_observed": False}
    (base.DIRECTORY / "public-delivery.json").write_text(json.dumps(delivery, indent=2), encoding="utf-8")
    print(json.dumps(delivery))


base.check = check
if __name__ == "__main__":
    try:
        base.main()
    except Exception as error:
        print(json.dumps({"error_type": type(error).__name__, "detail": str(error) if isinstance(error, RuntimeError) else "public_link_not_verified"}))
        sys.exit(1)
