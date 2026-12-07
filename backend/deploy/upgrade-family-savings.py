"""Install0.25.0 using the existing backup/restore/rehearsal/activation journal."""
from __future__ import annotations
import importlib.util
import json
from pathlib import Path

HERE = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location("savings_installer_base", HERE / "upgrade-assistant-evolution.py")
previous = importlib.util.module_from_spec(spec)
spec.loader.exec_module(previous)
base, common = previous.base, previous.common
base.VERSION, base.API_CONTRACT, base.MANAGEMENT_VERSION = "0.25.0", "0.17.0", "0.4.4"
base.BASELINE_VERSION = "0.24.0"
base.BASELINE_COMMIT = "6e268df32a8708ed70a6eb28abf59ab61f83d01e"
base.BASELINE_MANIFEST_SHA256 = "5a59c898c5d41364ec62c17d4355ce9c5a32fc0ed4f48e9a5862af546e274bd3"
base.BASELINE_REVISION, base.REVISION = "0044_assistant_preferences", "0045_family_savings"
base.IMAGE = "khaneyar-api:v0.25.0"
base.PREVIOUS_STATE = Path("/var/lib/khaneyar/releases/assistant-0.24.0")
common.STATE, common.BACKUPS = Path("/var/lib/khaneyar/releases/savings-0.25.0"), Path("/var/backups/khaneyar/savings-0.25.0")
common.IMAGE, base.home.REVISION = base.IMAGE, base.REVISION


class Installer(previous.Installer):
    software_version, baseline_revision, baseline_pwa_version = "0.25.0", base.BASELINE_REVISION, "0.24.0"
    release_label, staging_suffix = "Family savings", ".savings0250"

    def container(self, mode, *, running=False, database=None, image=False):
        if running and mode not in {"source", "database", "gateway"}:
            raise ValueError("Live verification must be read-only")
        if mode == "gateway":
            return super().container(mode, running=running, database=database, image=image)
        code = (self.bundle / "notification-container.py").read_text(encoding="utf-8").split('\nif __name__ == "__main__":', 1)[0]
        helper = (self.bundle / "savings-release-container.py").read_text(encoding="utf-8").replace("from __future__ import annotations\n", "")
        code += "\n" + helper + "\ntry:\n main(" + repr(mode) + ",json.loads(" + repr(json.dumps(self.manifest["container"])) + ")," + repr(database) + ")\n"
        code += "except Exception:\n raise SystemExit('Savings release probe failed; private diagnostics withheld.') from None\n"
        if image:
            return self.run(["docker", "run", "--rm", "--network", "none", "-i", "--entrypoint", "python", base.IMAGE, "-"], data=code.encode(), timeout=600).decode().strip()
        args = ("exec", "-T", "api", "python", "-") if running else ("run", "--rm", "--no-deps", "-T", "--entrypoint", "python", "api", "-")
        return self.compose(*args, data=code.encode(), timeout=600).decode().strip()

    def prepare_compose(self):
        gateway_before = self.config().get("services", {}).get("ai-gateway")
        super().prepare_compose()
        if self.config().get("services", {}).get("ai-gateway") != gateway_before:
            raise ValueError("Existing AI gateway configuration changed")


def main():
    previous.Installer = Installer
    previous.main()


if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        print("Savings upgrade stopped: " + type(error).__name__ + "; inspect protected log.", flush=True)
        raise SystemExit(1) from None
