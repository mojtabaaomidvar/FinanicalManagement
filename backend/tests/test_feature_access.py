import json

import pytest

from app.core.feature_policy import FEATURES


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
