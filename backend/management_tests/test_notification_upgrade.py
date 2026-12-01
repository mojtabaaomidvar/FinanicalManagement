"""Actual installer files/journal/swap with explicit Docker/systemd/network doubles."""
from __future__ import annotations

import copy
import importlib.util
import io
import json
import sqlite3
import subprocess
import urllib.error
import urllib.request
from pathlib import Path
from types import SimpleNamespace

import pytest


@pytest.fixture
def installation(tmp_path, monkeypatch):
    deploy_source = Path(__file__).resolve().parents[1] / "deploy"
    spec = importlib.util.spec_from_file_location("notification_upgrade_under_test", deploy_source / "upgrade-notification.py")
    upgrade = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(upgrade)
    common = upgrade.common
    for key, relative in (("BASE", "management"), ("DEPLOY", "deploy"), ("CONFIG", "config.json"),
                          ("STATE", "journal"), ("BACKUPS", "backups"), ("PWA", "pwa")):
        monkeypatch.setattr(common, key, tmp_path / relative)
    monkeypatch.setattr(upgrade, "IDENTITY_STATE", tmp_path / "identity")
    monkeypatch.setattr(upgrade, "PREVIOUS_STATE", tmp_path / "previous-journal")
    bundle = tmp_path / "bundle"
    for path in (common.BASE / "source", common.BASE / "web/assets", common.DEPLOY / "management",
                 common.PWA, upgrade.IDENTITY_STATE, upgrade.PREVIOUS_STATE, bundle / "pwa", bundle / "api",
                 bundle / "management"):
        path.mkdir(parents=True, exist_ok=True)
    (common.BASE / "source/main.py").write_text("preserved management source")
    (common.BASE / "web/version.json").write_text('{"version":"0.4.3"}')
    (common.BASE / "web/management.html").write_text("preserved management page")
    baseline_web = common.tree(common.BASE / "web")
    (common.BASE / "web/assets/retained.js").write_text("retained previous asset")
    (common.PWA / "index.html").write_text("old pwa")
    (common.PWA / "version.json").write_text('{"version":"0.19.0"}')
    (bundle / "pwa/index.html").write_text("new pwa")
    (bundle / "pwa/version.json").write_text('{"version":"0.20.0"}')
    (common.DEPLOY / ".env").write_text("KEY=fictional-preserved-secret\n")
    (common.DEPLOY / "docker-compose.release.json").write_text('{"services":{"api":{"image":"old-api"}}}')
    (common.DEPLOY / "management/runtime.json").write_text('{"maintenance":false}')
    (common.DEPLOY / "uploads").mkdir()
    (common.DEPLOY / "uploads/keep.txt").write_bytes(b"fictional existing upload")
    config = {"mode": "production", "origin": "https://supp.khaanehyar.ir",
              "web_root": str(common.BASE / "web"), "state_dir": str(upgrade.IDENTITY_STATE)}
    common.CONFIG.write_text(json.dumps(config))
    with sqlite3.connect(upgrade.IDENTITY_STATE / "management.sqlite3") as connection:
        connection.executescript("CREATE TABLE jobs(id integer,status text); CREATE TABLE accounts(id integer,value text);"
                                 "CREATE TABLE metadata(id integer,value text);"
                                 "INSERT INTO accounts VALUES (1,'fictional password hash');"
                                 "INSERT INTO metadata VALUES (1,'fictional TOTP identity');")
    for helper in ("notification-container.py", "management/upgrade-management-web.py"):
        (bundle / helper).write_bytes((deploy_source / helper).read_bytes())
    manifest = {
        "tag": "v0.20.0", "software_version": "0.20.0", "api_source_contract": "0.15.0",
        "baseline_manifest_sha256": upgrade.BASELINE_MANIFEST_SHA256,
        "baseline_tag": "v0.19.0", "baseline_commit": upgrade.BASELINE_COMMIT, "baseline_pwa_version": "0.19.0",
        "database_baseline_revision": upgrade.BASELINE_REVISION, "database_revision": upgrade.REVISION,
        "database_migration_required": True, "management_version": "0.4.3",
        "management_source_sha256": common.tree(common.BASE / "source"), "baseline_web_sha256": baseline_web,
        "baseline_pwa_sha256": common.tree(common.PWA), "pwa_sha256": common.tree(bundle / "pwa"), "container": {},
    }
    manifest["files_sha256"] = common.tree(bundle)
    (bundle / "validation.json").write_text(json.dumps(manifest))
    previous = {"phase": "completed", "manifest_sha256": upgrade.BASELINE_MANIFEST_SHA256,
                "new_pwa": manifest["baseline_pwa_sha256"],
                "protected": {"management_web": common.tree(common.BASE / "web")}}
    (upgrade.PREVIOUS_STATE / "journal.json").write_text(json.dumps(previous))
    commands = []
    state = {"revision": upgrade.BASELINE_REVISION, "active_new": False, "restore_failed": False,
             "rehearsal_failed": False, "public_failed": False}

    class DoubledInstaller(upgrade.Installer):
        def run(self, args, **kwargs):
            commands.append(tuple(args))
            if args[:3] == ["docker", "inspect", "--format"]:
                return b"sha256:old-image"
            return b""

        def system(self, operation, *args, **kwargs):
            commands.append(("systemctl", operation))
            return b""

        def config(self):
            value = {"services": {"api": {"image": "old-api", "environment": {"SECRET": "fictional"},
                                           "volumes": [{"type": "bind", "source": str(common.DEPLOY / "management"),
                                                        "target": "/run/khaneyar-management", "read_only": True}]}}}
            override = json.loads((common.DEPLOY / "docker-compose.release.json").read_text())["services"]["api"]
            value["services"]["api"].update(copy.deepcopy(override))
            value["services"]["api"]["environment"] = {"SECRET": "fictional", **override.get("environment", {})}
            return value

        def compose(self, *args, **kwargs):
            commands.append(("compose", *args))
            if args == ("ps", "-q", "api"):
                return b"test-container"
            if args[:3] == ("exec", "-T", "db") and "pg_dump" in args[5]:
                kwargs["output"].write(b"fictional backup dump")
            if args[:2] == ("up", "-d"):
                state["active_new"] = self.config()["services"]["api"]["image"] == upgrade.IMAGE
            return b""

        def container(self, mode, *, running=False, database=None, image=False):
            commands.append(("container", mode, running, database, image))
            if mode == "image":
                return "VERIFIED"
            if mode == "source":
                return "NEW" if not running or state["active_new"] else "BASELINE"
            if mode == "database":
                return upgrade.BASELINE_REVISION if database else state["revision"]
            if mode == "migrate":
                if database:
                    if state["rehearsal_failed"]:
                        raise ValueError("test rehearsal failure")
                else:
                    state["revision"] = upgrade.REVISION
                return "MIGRATED"
            raise AssertionError(mode)

    def fake_restore(args, **kwargs):
        assert args[0] == "docker" and "pg_restore" in args[7]
        commands.append(("restore",))
        return subprocess.CompletedProcess(args, 1 if state["restore_failed"] else 0)

    def fake_urlopen(request, **kwargs):
        url = request if isinstance(request, str) else request.full_url
        commands.append(("http", url))
        if url.endswith("/api/v1/healthz"):
            data = {"status": "ok", "feature_controls": "v1", "ai_controls": "v1"}
        elif "management/api/session" in url:
            data = {"mode": "production", "authenticated": False}
        elif "management/api/state/analytics" in url:
            raise urllib.error.HTTPError(url, 401, "Unauthorized", {}, None)
        elif "management/version.json" in url:
            data = {"version": "0.4.3"}
        elif url.endswith("/version.json"):
            data = {"version": "0.20.0"}
        else:
            if state["public_failed"]:
                raise OSError("test activation health failure")
            return io.BytesIO((bundle / "pwa/index.html").read_bytes())
        return io.BytesIO(json.dumps(data).encode())

    monkeypatch.setattr(upgrade.subprocess, "run", fake_restore)
    monkeypatch.setattr(upgrade, "urlopen", fake_urlopen)
    monkeypatch.setattr(urllib.request, "urlopen", fake_urlopen)
    return SimpleNamespace(upgrade=upgrade, common=common, bundle=bundle, manifest=manifest,
                           installer=DoubledInstaller, commands=commands, state=state)


def test_complete_upgrade_keeps_identity_uploads_retained_assets_and_resumes(installation):
    env = installation
    identity = env.upgrade.IDENTITY_STATE / "management.sqlite3"
    before = identity.read_bytes()
    env.installer(env.bundle).apply()
    journal = json.loads((env.common.STATE / "journal.json").read_text())
    assert journal["phase"] == "completed"
    assert identity.read_bytes() == before
    assert (env.common.DEPLOY / "uploads/keep.txt").read_bytes() == b"fictional existing upload"
    assert (env.common.BASE / "web/assets/retained.js").is_file()
    assert (env.common.PWA / "index.html").read_text() == "new pwa"
    assert (Path(journal["backup"]) / "pwa-before/index.html").read_text() == "old pwa"
    live_migration = next(index for index, item in enumerate(env.commands)
                          if item[:2] == ("container", "migrate") and item[3] is None)
    rehearsal = next(index for index, item in enumerate(env.commands)
                     if item[:2] == ("container", "migrate") and item[3] is not None)
    assert rehearsal < live_migration
    env.installer(env.bundle).apply()
    assert sum(item[:2] == ("container", "migrate") and item[3] is None for item in env.commands) == 1


@pytest.mark.parametrize("failure", ["restore_failed", "rehearsal_failed"])
def test_backup_or_rehearsal_failure_preserves_live_schema_and_recovers_old_services(installation, failure):
    env = installation
    before = (env.common.DEPLOY / ".env").read_bytes(), (env.common.DEPLOY / "docker-compose.release.json").read_bytes()
    env.state[failure] = True
    with pytest.raises(ValueError):
        env.installer(env.bundle).apply()
    assert env.state["revision"] == env.upgrade.BASELINE_REVISION
    assert (env.common.PWA / "index.html").read_text() == "old pwa"
    assert before == ((env.common.DEPLOY / ".env").read_bytes(), (env.common.DEPLOY / "docker-compose.release.json").read_bytes())
    assert not any(item[:2] == ("container", "migrate") and item[3] is None for item in env.commands)
    assert ("systemctl", "start") in env.commands


def test_failed_postactivation_probe_keeps_backups_and_can_resume_same_release(installation):
    env = installation
    env.state["public_failed"] = True
    with pytest.raises(OSError, match="test activation"):
        env.installer(env.bundle).apply()
    assert env.state["revision"] == env.upgrade.REVISION
    assert env.commands[-1] == ("systemctl", "stop")
    journal = json.loads((env.common.STATE / "journal.json").read_text())
    assert journal["phase"] == "activated"
    assert (Path(journal["backup"]) / "database-before.dump").is_file()
    env.state["public_failed"] = False
    env.installer(env.bundle).apply()
    assert json.loads((env.common.STATE / "journal.json").read_text())["phase"] == "completed"
    assert sum(item[:2] == ("container", "migrate") and item[3] is None for item in env.commands) == 1


@pytest.mark.parametrize("target", ["bundle", "pwa", "management", "previous-journal"])
def test_unexpected_baselines_stop_before_build_or_service_mutations(installation, target):
    env = installation
    path = {"bundle": env.bundle / "pwa/index.html", "pwa": env.common.PWA / "index.html",
            "management": env.common.BASE / "web/management.html",
            "previous-journal": env.upgrade.PREVIOUS_STATE / "journal.json"}[target]
    path.write_text("unexpected bytes")
    with pytest.raises((ValueError, json.JSONDecodeError)):
        env.installer(env.bundle).apply()
    assert (env.common.PWA / "index.html").read_text() in {"old pwa", "unexpected bytes"}
    assert not any(item[:2] in {("systemctl", "stop"), ("docker", "build")} for item in env.commands)


def test_real_container_adapter_builds_valid_checked_helper_program(installation, monkeypatch):
    env = installation
    programs = []
    installer = env.upgrade.Installer(env.bundle)
    monkeypatch.setattr(installer, "run", lambda args, **kwargs: programs.append(kwargs["data"]) or b"VERIFIED")
    assert installer.container("image", image=True) == "VERIFIED"
    assert len(programs) == 1
    compile(programs[0], "notification-container-stdin", "exec")
    with pytest.raises(ValueError, match="read-only"):
        installer.container("migrate", running=True)
