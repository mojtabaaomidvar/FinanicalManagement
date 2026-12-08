"""Savings-specific probes; shared lifecycle tests retain Docker/systemd doubles."""
import importlib.util
import io
import json
import os
from pathlib import Path
import sys
import tarfile
from unittest.mock import patch

import pytest


@pytest.fixture
def upgrade():
    spec = importlib.util.spec_from_file_location("savings_upgrade_test", Path(__file__).resolve().parents[1] / "deploy/upgrade-family-savings.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def test_exact_baseline_and_single_revision(upgrade):
    assert upgrade.base.BASELINE_COMMIT == "6e268df32a8708ed70a6eb28abf59ab61f83d01e"
    assert upgrade.base.BASELINE_REVISION == "0044_assistant_preferences"
    assert upgrade.base.REVISION == "0045_family_savings"
    assert upgrade.base.PREVIOUS_STATE.name == "assistant-0.24.0"
    assert upgrade.common.STATE.name == "savings-0.25.1"


@pytest.mark.parametrize("mode", ["source", "database", "migrate", "image", "gateway"])
def test_generated_probe_compiles_and_migration_cannot_run_in_live_service(upgrade, tmp_path, mode):
    source = Path(__file__).resolve().parents[1] / "deploy"
    for name in ("notification-container.py", "assistant-release-container.py", "savings-release-container.py"):
        (tmp_path / name).write_bytes((source / name).read_bytes())
    (tmp_path / "validation.json").write_text('{"container":{}}')
    installer = upgrade.Installer(tmp_path)
    captured = []
    def run(*args, **kwargs):
        compile(kwargs["data"], "savings-container-probe", "exec")
        captured.append(kwargs["data"])
        return b"CHECKED"
    installer.compose = installer.run = run
    assert installer.container(mode, image=mode == "image") == "CHECKED"
    if mode != "gateway":
        assert b"0045_family_savings" in captured[0]
    with pytest.raises(ValueError, match="read-only"):
        installer.container("migrate", running=True)


def test_compose_preserves_exact_environment_gateway_and_runtime_mount(upgrade, tmp_path, monkeypatch):
    deploy, bundle = tmp_path / "deploy", tmp_path / "bundle"
    deploy.mkdir(); bundle.mkdir()
    (bundle / "validation.json").write_text('{}')
    env = b"# fictional unchanged settings\r\nKEY=synthetic-only\r\n"
    (deploy / ".env").write_bytes(env)
    original = {"services": {"api": {"image": "old", "build": {"context": "old"}, "environment": {"KEY": "synthetic"}, "volumes": [{"source": "runtime", "target": "/runtime", "read_only": True}]},
                             "ai-gateway": {"image": "unchanged", "environment": {"KEY": "synthetic"}}}}
    path = deploy / "docker-compose.release.json"
    path.write_text(json.dumps(original))
    monkeypatch.setattr(upgrade.common, "DEPLOY", deploy)
    monkeypatch.setattr(upgrade.common, "STATE", tmp_path / "state")
    installer = upgrade.Installer(bundle)
    installer.config = lambda: json.loads(path.read_bytes())
    installer.prepare_compose()
    changed = installer.config()
    assert changed["services"]["ai-gateway"] == original["services"]["ai-gateway"]
    assert changed["services"]["api"]["environment"] == original["services"]["api"]["environment"]
    assert changed["services"]["api"]["volumes"] == original["services"]["api"]["volumes"]
    assert changed["services"]["api"]["image"] == "khaneyar-api:v0.25.1"
    assert (deploy / ".env").read_bytes() == env


def test_bootstrap_pins_exact_release_and_preserves_modified_retained_files(tmp_path):
    root = Path(__file__).resolve().parents[2]
    spec = importlib.util.spec_from_file_location("savings_package_test", root / "scripts/package-savings-release.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    module.base.TAG, module.base.ARCHIVE, module.base.VERSION = "v0.25.1", "savings-0.25.1.tgz", "0.25.1"
    source = module.base.bootstrap("a" * 64).decode().replace("upgrade-notification.py", "upgrade-family-savings.py").replace("notification-0.25.1", "savings-0.25.1")
    assert "/v0.25.1/savings-0.25.1.tgz" in source and "a" * 64 in source
    assert "set -Eeuo pipefail" in source and "upgrade-family-savings.py" in source
    target = tmp_path / "extracted"
    code = source.split("<<'EXTRACT'\n", 1)[1].split("\nEXTRACT\n", 1)[0]
    code = code.replace("target=pathlib.Path('/opt/khaneyar/releases/savings-0.25.1')", "target=pathlib.Path(" + repr(str(target)) + ")")
    archive = tmp_path / "bundle.tgz"
    with tarfile.open(archive, "w:gz") as stream:
        item = tarfile.TarInfo("pwa/index.html"); item.size = 7
        stream.addfile(item, io.BytesIO(b"checked"))
    with patch.object(sys, "argv", ["extract", str(archive)]):
        exec(compile(code, "local-savings-bootstrap", "exec"), {})
        exec(compile(code, "local-savings-bootstrap", "exec"), {})
        (target / "pwa/index.html").write_bytes(b"owner edit")
        with pytest.raises(SystemExit): exec(compile(code, "local-savings-bootstrap", "exec"), {})
    assert (target / "pwa/index.html").read_bytes() == b"owner edit"


@pytest.mark.skipif(os.name != "posix" or os.geteuid() != 0, reason="Real root-owned POSIX alias/lock semantics")
def test_canonical_lock_accepts_only_exact_alias_and_preserves_contention(upgrade, tmp_path):
    import fcntl
    target = tmp_path / "target"; target.mkdir()
    lock = target / "operation.lock"; lock.touch(mode=0o600)
    alias = tmp_path / "alias"; alias.symlink_to(target, target_is_directory=True)
    assert upgrade.checked_lock(alias / lock.name, {alias: target}) == lock
    for mapping in ({}, {alias: tmp_path}):
        with pytest.raises(ValueError): upgrade.checked_lock(alias / lock.name, mapping)
    lock.chmod(0o666)
    with pytest.raises(ValueError): upgrade.checked_lock(lock, {})
    lock.chmod(0o600)
    with lock.open("a") as first, lock.open("a") as second:
        fcntl.flock(first, fcntl.LOCK_EX | fcntl.LOCK_NB)
        with pytest.raises(BlockingIOError): fcntl.flock(second, fcntl.LOCK_EX | fcntl.LOCK_NB)
