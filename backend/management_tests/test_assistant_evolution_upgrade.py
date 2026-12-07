"""Exercise the release-specific contract, exact env preservation and generated probes."""
import importlib.util
import json
from pathlib import Path

import pytest


@pytest.fixture
def upgrade():
    path = Path(__file__).resolve().parents[1] / "deploy/upgrade-assistant-evolution.py"
    spec = importlib.util.spec_from_file_location("assistant_evolution_upgrade_test", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def test_current_official_baseline_and_one_additive_revision(upgrade):
    assert upgrade.base.BASELINE_COMMIT == "bd584d1b58190c87f4e0bf942dac6441b0bd2b62"
    assert upgrade.base.PREVIOUS_STATE.name == "robot-0.23.0"
    assert upgrade.base.BASELINE_REVISION == "0043_notification_openings"
    assert upgrade.base.REVISION == "0044_assistant_preferences"
    assert upgrade.base.MANAGEMENT_VERSION == "0.4.4"
    assert upgrade.common.STATE.name == "assistant-0.24.0"
    assert upgrade.Installer.staging_suffix == ".assistant0240"


def test_missing_gateway_catalog_stops_before_any_install_mutation(upgrade, tmp_path):
    (tmp_path / "validation.json").write_text("{}")
    installer = upgrade.Installer(tmp_path)
    with pytest.raises(ValueError, match="catalog"):
        installer.preflight()
    assert not (tmp_path / "journal.json").exists()


def test_incompatible_gateway_leaves_no_resume_journal(upgrade, tmp_path, monkeypatch):
    (tmp_path / "validation.json").write_text('{"gateway_catalog_version":1}')
    monkeypatch.setattr(upgrade.common, "STATE", tmp_path / "journal")
    installer = upgrade.Installer(tmp_path)
    installer.container = lambda *args, **kwargs: "UPGRADE_REQUIRED"
    with pytest.raises(ValueError, match="Compatible gateway"):
        installer.preflight()
    assert not (tmp_path / "journal").exists()


@pytest.mark.parametrize("newline", [b"\n", b"\r\n"])
def test_api_image_switch_preserves_private_environment_and_settings(upgrade, tmp_path, monkeypatch, newline):
    deploy = tmp_path / "deploy"
    deploy.mkdir()
    env = newline.join([b"# manual comment", b"SECRET=synthetic-private", b"COMPOSE_FILE=old.yml:docker-compose.release.json", b""])
    (deploy / ".env").write_bytes(env)
    override = {"services": {"api": {"image": "old-image", "build": {"context": "/old"},
                    "environment": {"AI_SMS_GATEWAY_TOKEN": "synthetic-token", "KHANEYAR_RUNTIME_FILE": "/run/khaneyar-management/runtime.json"},
                    "volumes": [{"target": "/run/khaneyar-management", "source": "/old/mount", "read_only": True}]}}}
    path = deploy / "docker-compose.release.json"
    path.write_text(json.dumps(override))
    bundle = tmp_path / "bundle"
    bundle.mkdir()
    (bundle / "validation.json").write_text("{}")
    monkeypatch.setattr(upgrade.common, "DEPLOY", deploy)
    monkeypatch.setattr(upgrade.common, "STATE", tmp_path / "state")
    installer = upgrade.Installer(bundle)
    installer.config = lambda: json.loads(path.read_bytes())
    installer.prepare_compose()
    after = json.loads(path.read_bytes())
    assert (deploy / ".env").read_bytes() == env
    assert after["services"]["api"]["environment"] == override["services"]["api"]["environment"]
    assert after["services"]["api"]["volumes"] == override["services"]["api"]["volumes"]
    assert after["services"]["api"]["image"] == "khaneyar-api:v0.24.0"
    assert after["services"]["api"]["build"] == {"context": str(bundle / "api")}
    assert installer.journal["env_after_sha256"] == upgrade.common.digest(deploy / ".env")


def test_generated_container_verification_compiles_and_never_prints_settings(upgrade, tmp_path):
    source = Path(__file__).resolve().parents[1] / "deploy"
    for name in ("notification-container.py", "assistant-release-container.py"):
        (tmp_path / name).write_bytes((source / name).read_bytes())
    (tmp_path / "validation.json").write_text('{"container": {}}')
    installer = upgrade.Installer(tmp_path)
    captured = []
    def compose(*args, **kwargs):
        compile(kwargs["data"], "container-probe", "exec")
        captured.append(kwargs["data"])
        return b"READY"
    installer.compose = compose
    assert installer.container("gateway", running=True) == "READY"
    assert b"catalog_version" in captured[0]
    assert b"print(config" not in captured[0]
    with pytest.raises(ValueError, match="read-only"):
        installer.container("migrate", running=True)
