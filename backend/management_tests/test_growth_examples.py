"""Executable examples for docs/growth-measurement.md. No data source or telemetry."""

from dataclasses import dataclass, replace
from datetime import date, datetime, timedelta

import pytest

from app.management.analytics import MODULES, TEHRAN


@dataclass(frozen=True)
class Example:
    family: int
    member: int
    operation: int
    at: datetime
    module: str
    action: str


def activities(examples):
    unique = {}
    for item in examples:
        if item.at.utcoffset() is None or item.module not in MODULES:
            raise ValueError("Invalid example")
        if item.action not in {"create", "update", "complete"}:
            continue
        key = item.family, item.member, item.operation
        if unique.setdefault(key, item) != item:
            raise ValueError("Inconsistent replay")
    return [(item.at.astimezone(TEHRAN).date(), item) for item in unique.values()]


def days(start, length):
    return {start + timedelta(days=i) for i in range(length)}


def metric(covered, required, population, count, denominator=None):
    # This threshold is illustrative only. Never expose identifiers or small groups.
    if covered is None:
        return "not_measured", None
    if not required <= covered:
        return "partial", None
    if denominator == 0:
        return "no_denominator", None
    if population < 10 or (denominator is not None and denominator < 10):
        return "suppressed", None
    return "measured", count if denominator is None else count / denominator


def weekly(start, covered, families, examples, module=None, multiple=False):
    if start.weekday() != 5 or (module is not None and module not in MODULES):
        raise ValueError("Invalid week or module")
    week = days(start, 7)
    members, sections = {}, {}
    for day, item in activities(examples):
        if day in week and item.family in families:
            members.setdefault(item.family, set()).add(item.member)
            sections.setdefault(item.family, set()).add(item.module)
    active = {key for key, actors in members.items() if len(actors) >= 2}
    if multiple or module is not None:
        count = sum(len(sections[key]) >= 2 if multiple else module in sections[key] for key in active)
        return metric(covered, week, len(families), count, len(active))
    return metric(covered, week, len(families), len(active))


def cohort(start, covered, created, examples, offset=None, shared=False):
    families = {family for family, day in created if day == start}
    required = days(start, 7 if offset is None else offset + 1)
    events = activities(examples)

    def participants(period, minimum):
        by_family = {}
        for day, item in events:
            if day in period and item.family in families:
                by_family.setdefault(item.family, set()).add(item.member)
        return {key for key, actors in by_family.items() if len(actors) >= minimum}

    if offset is None:
        base = families
        reached = participants(required, 2)
    else:
        if offset not in {1, 7, 30, 90}:
            raise ValueError("Invalid retention day")
        base = participants({start}, 2 if shared else 1)
        reached = base & participants({start + timedelta(days=offset)}, 2 if shared else 1)
    return metric(covered, required, len(families), len(reached), len(base))


SATURDAY = date(2026, 12, 26)
WEEK = days(SATURDAY, 7)
FAMILIES = set(range(12))
CREATED = [(family, SATURDAY) for family in FAMILIES]
FIRST = Example(0, 1, 1, datetime.fromisoformat("2026-12-25T20:30:00+00:00"), "shopping", "create")
SECOND = replace(FIRST, member=2, module="tasks", action="complete")


def test_tehran_start_inclusive_end_exclusive():
    last = replace(SECOND, at=SECOND.at + timedelta(days=7, microseconds=-1))
    assert weekly(SATURDAY, WEEK, FAMILIES, [FIRST, last]) == ("measured", 1)
    for other in (FIRST.at - timedelta(microseconds=1), FIRST.at + timedelta(days=7)):
        assert weekly(SATURDAY, WEEK, FAMILIES, [FIRST, replace(SECOND, at=other)]) == ("measured", 0)


@pytest.mark.parametrize("action", ["open", "login", "delete", "automatic", "noop", "failed", "suggestion"])
def test_only_distinct_participants_in_one_family_count(action):
    rows = [FIRST, FIRST, replace(FIRST, operation=2, module="tasks"), replace(SECOND, family=1),
            replace(SECOND, action=action)]
    assert weekly(SATURDAY, WEEK, FAMILIES, rows) == ("measured", 0)
    assert weekly(SATURDAY, WEEK, FAMILIES, rows + [SECOND, SECOND]) == ("measured", 1)


def test_coverage_and_small_population_are_not_silently_zero():
    assert weekly(SATURDAY, None, FAMILIES, []) == ("not_measured", None)
    assert weekly(SATURDAY, WEEK - {SATURDAY}, FAMILIES, []) == ("partial", None)
    assert weekly(SATURDAY, WEEK, {1, 2}, []) == ("suppressed", None)
    assert weekly(SATURDAY, WEEK, FAMILIES, [], module="tasks") == ("no_denominator", None)
    assert weekly(SATURDAY, WEEK, FAMILIES, []) == ("measured", 0)


def test_shares_use_active_families_only_and_never_export_rows():
    rows = [replace(item, family=f, module="shopping" if f < 5 else item.module)
            for f in range(10) for item in [FIRST, SECOND]]
    rows.append(replace(SECOND, family=11))
    assert weekly(SATURDAY, WEEK, FAMILIES, rows) == ("measured", 10)
    assert weekly(SATURDAY, WEEK, FAMILIES, rows, module="tasks") == ("measured", .5)
    assert weekly(SATURDAY, WEEK, FAMILIES, rows, multiple=True) == ("measured", .5)
    assert cohort(SATURDAY, WEEK, CREATED + CREATED, rows) == ("measured", 10 / 12)


@pytest.mark.parametrize("offset", [1, 7, 30, 90])
def test_retention_requires_the_exact_mature_day(offset):
    rows = [replace(item, family=f) for f in range(10) for item in [FIRST, SECOND]]
    rows += [replace(FIRST, family=f, operation=2, at=FIRST.at + timedelta(days=offset)) for f in FAMILIES]
    coverage = days(SATURDAY, offset + 1)
    assert cohort(SATURDAY, coverage, CREATED, rows, offset) == ("measured", 1)
    assert cohort(SATURDAY, coverage, CREATED, rows, offset, shared=True) == ("measured", 0)
    assert cohort(SATURDAY, days(SATURDAY, offset), CREATED, rows, offset) == ("partial", None)


def test_ambiguous_inputs_are_rejected():
    for invalid in [replace(FIRST, module="unknown"), replace(FIRST, at=FIRST.at.replace(tzinfo=None)),
                    replace(FIRST, action="complete")]:
        with pytest.raises(ValueError):
            activities([FIRST, invalid])
    with pytest.raises(ValueError):
        weekly(SATURDAY + timedelta(days=1), WEEK, FAMILIES, [])
