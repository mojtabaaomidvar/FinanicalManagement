"""Small, correctable member memory. No prompts, record values, or inferred preferences."""
from __future__ import annotations

import hashlib
from datetime import timedelta

from sqlalchemy import select, text

from app.core.feature_policy import feature_state, require_feature
from app.db.document_scope import bind_member, clear_member
from app.models.assistant_preferences import AssistantPreferences
from app.services.assistant_catalog import CAPABILITIES
from app.services.clock import utcnow
from app.services.member_age import today_tehran


def _default():
    return {"hidden_topics": [], "feedback": {}, "usage": {}}


def _row(db, actor, *, write=False):
    bind_member(db, actor.id)
    if write:
        key = int.from_bytes(hashlib.sha256(
            f"assistant-preferences/{actor.family_id}/{actor.id}".encode(),
        ).digest()[:8], "big", signed=True)
        db.execute(text("SELECT pg_advisory_xact_lock(:key)"), {"key": key})
    query = select(AssistantPreferences).where(
        AssistantPreferences.family_id == actor.family_id,
        AssistantPreferences.member_id == actor.id,
    ).execution_options(populate_existing=True)
    row = db.scalar(query.with_for_update() if write else query)
    if row is None and write:
        row = AssistantPreferences(family_id=actor.family_id, member_id=actor.id, data=_default())
        db.add(row)
    return row


def read(db, actor):
    require_feature("assistant")
    try:
        row = _row(db, actor)
        return {**_default(), **(row.data if row else {})}
    finally:
        clear_member(db)


def update(db, actor, *, hidden_topics=None, reset=False):
    require_feature("assistant", write=True)
    try:
        row = _row(db, actor, write=True)
        data = _default() if reset else {**_default(), **row.data}
        if hidden_topics is not None:
            data["hidden_topics"] = list(dict.fromkeys(hidden_topics))
        row.data = data
        db.commit()
        return {"hidden_topics": data["hidden_topics"]}
    finally:
        clear_member(db)


def feedback(db, actor, key, topic, outcome):
    require_feature("assistant", write=True)
    try:
        row = _row(db, actor, write=True)
        data = {**_default(), **row.data}
        entries = {**data["feedback"]}
        entries.pop(key, None)
        entries[key] = {"topic": topic, "outcome": outcome, "date": today_tehran().isoformat(),
                        "at": utcnow().isoformat()}
        data["feedback"] = dict(sorted(entries.items(), key=lambda item: (
            item[1].get("at", item[1]["date"]), item[0],
        ))[-80:])
        row.data = data
        db.commit()
        return {"status": "saved"}
    finally:
        clear_member(db)


def record_request(db, actor, sections):
    # Read-only assistant mode must not cause a hidden metadata write.
    if feature_state("assistant") != "enabled" or not sections:
        return
    try:
        row = _row(db, actor, write=True)
        data = {**_default(), **row.data}
        usage = {key: value for key, value in data["usage"].items() if key in CAPABILITIES}
        for key in set(sections):
            if key in CAPABILITIES:
                previous = usage.get(key, {})
                count = previous.get("count", 0) if previous.get("date", "") >= (today_tehran() - timedelta(days=90)).isoformat() else 0
                usage[key] = {"count": min(999, count + 1),
                              "date": today_tehran().isoformat()}
        row.data = {**data, "usage": usage}
        db.commit()
    finally:
        clear_member(db)
