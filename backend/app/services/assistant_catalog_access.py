"""Application-only policy around database-free gateway catalog metadata."""
from app.core.feature_policy import FEATURES
from app.services.assistant_catalog import CAPABILITIES, TOOLS


def available(actor, *, flags=None):
    from app.core.feature_policy import feature_state
    from app.services.member_age import document_age_restricted

    return [item for item in CAPABILITIES.values()
            if feature_state(item.feature, flags) != "disabled"
            and not (item.access == "adult_and_document_service" and document_age_restricted(actor))]


def require_capability(section):
    from app.core.errors import AppError
    from app.core.feature_policy import require_feature

    item = CAPABILITIES.get(section)
    if item is None:
        raise AppError("AI_INVALID_RESULT", "این بخش برای دستیار شناخته‌شده نیست.", 502)
    require_feature(item.feature)
    return item


def validate_catalog(readers):
    assert set(readers) == set(CAPABILITIES), "Every capability needs exactly one registered reader"
    for key, item in CAPABILITIES.items():
        assert key == item.id and item.version > 0 and callable(readers[key])
        assert item.feature in FEATURES and item.route and item.source and item.fields
        assert all(related in CAPABILITIES for related in item.related)
    for key, tool in TOOLS.items():
        assert key == tool.id and tool.capability in CAPABILITIES and tool.feature in FEATURES
        assert not set(tool.required).intersection(tool.optional)
