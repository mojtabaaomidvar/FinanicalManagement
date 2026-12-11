"""Publish the separate installer correction using the existing verified transport."""
import importlib.util
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("sms_recovery_publisher", ROOT / "scripts/publish-sms-auto-with-node.py")
transport = importlib.util.module_from_spec(spec)
spec.loader.exec_module(transport)
publisher = transport.release.publisher
publisher.common.DIRECTORY = ROOT / ".local-test/sms-recovery"
publisher.common.TAG = "sms-installer-v0.28.0-r1"
publisher.common.ASSETS = ("sms-recovery-0.28.0-r1.tgz", "validation.json", "verification.json", "install.sh", "SHA256SUMS")
publisher.NOTES = ROOT / "docs/deployment-sms-0.28.0-recovery-r1.md"
publisher.TITLE = "KhanehYar PWA 0.28.0 — installer recovery r1"


def request(self, method, url, *, payload=None, **kwargs):
    # This is an installer correction, so keep the software's latest release.
    if payload is not None and "make_latest" in payload:
        payload = payload | {"make_latest": "false"}
    return transport.request(self, method, url, payload=payload, **kwargs)


publisher.common.GitHub.request = request
if __name__ == "__main__":
    publisher.main()
