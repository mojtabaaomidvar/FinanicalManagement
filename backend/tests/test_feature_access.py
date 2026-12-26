import json
import uuid

import pytest

from app.core.feature_policy import FEATURES


def test_attachments_obey_transaction_policy_and_leave_avatars_independent(client, home_a, tmp_path, monkeypatch):
    from app.core.config import settings
    from app.services import storage

    path = tmp_path / "runtime.json"
    path.write_text(json.dumps({"feature_transactions": "restricted", "feature_tasks": "premium"}))
    monkeypatch.setenv("KHANEYAR_RUNTIME_FILE", str(path))
    for method, endpoint in [("post", "/uploads/photo"), ("patch", "/photos/example"), ("delete", "/photos/example")]:
        result = client.request(method, "/api/v1" + endpoint, headers=home_a.h)
        assert result.status_code == 503 and result.json()["access"]["feature"] == "transactions"
    assert client.post("/api/v1/uploads/avatar", headers=home_a.h, json={}).status_code == 400
    for bucket, feature in ((settings.storage_bucket_photos, "transactions"), ("task-photos", "tasks")):
        result = client.get(storage.build_url(bucket + "/example.png"))
        assert result.status_code == 503 and result.json()["access"]["feature"] == feature


def test_replay_after_restriction_is_private_and_does_not_duplicate_data(client, home_a, tmp_path, monkeypatch):
    from tests.test_shopping_offline import mutation, send
    from tests.test_resource_sync import command, send as send_resource

    path = tmp_path / "runtime.json"
    path.write_text("{}")
    monkeypatch.setenv("KHANEYAR_RUNTIME_FILE", str(path))
    request = mutation("list.create", str(uuid.uuid4()), None, title="sample")
    event = command("events", {"title": "sample", "date": "2026-12-09"})
    assert not send(client, home_a, request)["replayed"]
    assert not send_resource(client, home_a, event).json()["replayed"]
    path.write_text(json.dumps({"feature_shopping": "premium", "feature_calendar": "restricted"}))
    # The outbox needs the acknowledgement of a previously committed operation,
    # but the accompanying snapshot must not return the blocked list.
    replay = send(client, home_a, request)
    assert replay["replayed"] and replay["snapshot"]["lists"] == []
    fresh = mutation("list.create", str(uuid.uuid4()), None, title="denied")
    assert send(client, home_a, fresh, 503)["access"]["state"] == "premium"
    assert send_resource(client, home_a, event, 503).json()["access"]["state"] == "restricted"
    path.write_text("{}")
    assert send(client, home_a, request)["replayed"]
    assert len(send_resource(client, home_a, event).json()["value"]) == 1


def test_authenticated_catalog_is_scoped_and_omits_future_copy(client, home_a, tmp_path, monkeypatch):
    path = tmp_path / "runtime.json"
    path.write_text(json.dumps({
        "feature_bills": "restricted", "feature_shopping": "premium", "feature_tasks": "read_only",
        "notice_bills": json.dumps({"starts_at": "2099-01-01T00:00Z", "message": "future"}),
        "notice_shopping": json.dumps({"message": "sample"}),
    }))
    monkeypatch.setenv("KHANEYAR_RUNTIME_FILE", str(path))
    url = "/api/v1/auth/feature-access"
    assert client.get(url).status_code == 401
    result = client.get(url, headers=home_a.h)
    assert result.status_code == 200 and "no-store" in result.headers["cache-control"]
    data = result.json()
    assert data["version"] == 1 and data["next_change"].startswith("2099-01-01")
    catalog = {row["feature"]: row for row in data["features"]}
    assert set(catalog) == set(FEATURES)
    assert catalog["bills"]["state"] == "enabled" and "future" not in result.text
    assert catalog["tasks"]["state"] == "read_only"
    assert catalog["shopping"]["state"] == "premium"
    assert client.get("/api/v1/shopping/lists", headers=home_a.h).json()["access"] == catalog["shopping"]


@pytest.mark.parametrize("state", ["restricted", "premium"])
def test_hidden_shopping_data_stays_out_of_shared_offline_snapshot(client, home_a, tmp_path, monkeypatch, state):
    from tests.test_shopping import new_list

    shopping = new_list(client, home_a)
    path = tmp_path / "runtime.json"
    path.write_text(json.dumps({"feature_shopping": state}))
    monkeypatch.setenv("KHANEYAR_RUNTIME_FILE", str(path))
    response = client.get("/api/v1/shopping/offline", headers=home_a.h)
    assert response.status_code == 200 and shopping["id"] not in response.text
    path.write_text("{}")
    assert shopping["id"] in client.get("/api/v1/shopping/offline", headers=home_a.h).text
