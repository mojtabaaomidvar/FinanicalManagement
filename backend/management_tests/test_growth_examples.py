"""Executable examples for docs/growth-measurement.md. No data source or telemetry."""

from dataclasses import replace
from datetime import date, datetime, timedelta

import pytest

from app.management.growth_demo import (
    Example, Invitation, SampleWeek, _sample, activities, cohort, days, demo_growth, invitation_funnel, metric,
)
from app.management.analytics import MODULES


SATURDAY = date(2026, 12, 26)
WEEK = days(SATURDAY, 7)
FAMILIES = set(range(12))
CREATED = [(family, SATURDAY) for family in FAMILIES]
FIRST = Example(0, 1, 1, datetime.fromisoformat("2026-12-25T20:30:00+00:00"), "shopping", "create")
SECOND = replace(FIRST, member=2, module="tasks", action="complete")


def weekly(start, covered, families, events, module=None, multiple=False):
    """Original set-based reference, only for checking synthetic results before suppression."""
    if start.weekday() != 5 or (module is not None and module not in MODULES):
        raise ValueError('Invalid week or module')
    week = days(start, 7)
    members, sections = {}, {}
    for day, item in events:
        if day in week and item.family in families:
            members.setdefault(item.family, set()).add(item.member)
            sections.setdefault(item.family, set()).add(item.module)
    active = {key for key, actors in members.items() if len(actors) >= 2}
    if multiple or module is not None:
        count = sum(len(sections[key]) >= 2 if multiple else module in sections[key] for key in active)
        return metric(covered, week, len(families), count, len(active))
    return metric(covered, week, len(families), len(active))


@pytest.mark.parametrize('length', [7, 30, 90])
def test_compact_week_matches_reference_on_complete_demo_windows(length):
    covered = days(SATURDAY - timedelta(days=186), 186)
    created, events, _ = _sample(covered)
    result = demo_growth(length, FIRST.at.isoformat())
    for entry in result['weeks']:
        start = date.fromisoformat(entry['start'])
        families = {key for key, day in created if day <= date.fromisoformat(entry['end'])}
        assert weekly(start, covered, families, events) == ('measured', entry['active']['value'])
    assert weekly(start, covered, families, events, multiple=True) == ('measured', result['multi_module']['value'])


def sample_week(active, multiple=0, population=40):
    sample = SampleWeek(SATURDAY, range(population))
    for family in range(active):
        first = replace(FIRST, family=family)
        second = replace(SECOND, family=family, module='tasks' if family < multiple else 'shopping')
        for item in (second, first, second, first):
            sample.record(item)
    return sample


def test_source_week_forgets_actor_and_erases_all_intermediate_state():
    sample = sample_week(20, 10)
    assert all(value is None for value in sample.actors.values())
    assert sample.modules[0] is None
    sample.record(replace(FIRST, family=37, operation=31))
    sample.record(replace(FIRST, family=37, operation=32, module='tasks'))
    for event in (replace(SECOND, action='open'), replace(SECOND, action='automatic'),
                  replace(SECOND, at=FIRST.at - timedelta(microseconds=1)),
                  replace(SECOND, at=FIRST.at + timedelta(days=7))):
        sample.record(replace(event, family=37))
    result = sample.finish(WEEK, FIRST.at + timedelta(days=7))
    assert result == {'active': {'status': 'measured', 'value': 20},
                      'multi_module': {'status': 'measured', 'value': .5}}
    assert not (sample.actors or sample.modules or sample.eligible)
    with pytest.raises(ValueError):
        sample.record(FIRST)
    with pytest.raises(ValueError):
        sample.finish(WEEK, FIRST.at + timedelta(days=7))


def test_source_week_withdrawal_excludes_home_even_after_replay():
    sample = sample_week(21, 11)
    sample.exclude(0)
    sample.record(FIRST)
    sample.record(SECOND)
    assert 0 not in sample.actors and 0 not in sample.modules
    assert sample.finish(WEEK, FIRST.at + timedelta(days=7))['active']['value'] == 20


@pytest.mark.parametrize('active,multiple,count_status,share_status', [
    (0, 0, 'measured', 'no_denominator'), (9, 0, 'suppressed', 'suppressed'),
    (31, 11, 'suppressed', 'suppressed'), (20, 9, 'measured', 'suppressed'),
    (20, 11, 'measured', 'suppressed'), (20, 10, 'measured', 'measured'),
])
def test_source_week_protects_rare_groups_and_complements(active, multiple, count_status, share_status):
    result = sample_week(active, multiple).finish(WEEK, FIRST.at + timedelta(days=7))
    for field, status in [('active', count_status), ('multi_module', share_status)]:
        assert result[field]['status'] == status
        assert (result[field]['value'] is None) == (status != 'measured')


@pytest.mark.parametrize('coverage,age,status', [(None, 7, 'not_measured'), (WEEK, 6, 'partial'),
                                               (WEEK - {SATURDAY}, 7, 'partial')])
def test_source_week_requires_closed_days(coverage, age, status):
    result = sample_week(20, 10).finish(coverage, FIRST.at + timedelta(days=age))
    assert all(metric == {'status': status, 'value': None} for metric in result.values())


def test_tehran_start_inclusive_end_exclusive():
    last = replace(SECOND, at=SECOND.at + timedelta(days=7, microseconds=-1))
    assert weekly(SATURDAY, WEEK, FAMILIES, activities([FIRST, last])) == ("measured", 1)
    for other in (FIRST.at - timedelta(microseconds=1), FIRST.at + timedelta(days=7)):
        assert weekly(SATURDAY, WEEK, FAMILIES, activities([FIRST, replace(SECOND, at=other)])) == ("measured", 0)


@pytest.mark.parametrize("action", ["open", "login", "delete", "automatic", "noop", "failed", "suggestion"])
def test_only_distinct_participants_in_one_family_count(action):
    rows = [FIRST, FIRST, replace(FIRST, operation=2, module="tasks"), replace(SECOND, family=1),
             replace(SECOND, action=action, operation=3)]
    assert weekly(SATURDAY, WEEK, FAMILIES, activities(rows)) == ("measured", 0)
    assert weekly(SATURDAY, WEEK, FAMILIES, activities(rows + [SECOND, SECOND])) == ("measured", 1)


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
    rows = activities(rows)
    assert weekly(SATURDAY, WEEK, FAMILIES, rows) == ("measured", 10)
    assert weekly(SATURDAY, WEEK, FAMILIES, rows, module="tasks") == ("measured", .5)
    assert weekly(SATURDAY, WEEK, FAMILIES, rows, multiple=True) == ("measured", .5)
    assert cohort(SATURDAY, WEEK, CREATED + CREATED, rows) == ("measured", 10 / 12)


@pytest.mark.parametrize("offset", [1, 7, 30, 90])
def test_retention_requires_the_exact_mature_day(offset):
    rows = [replace(item, family=f) for f in range(10) for item in [FIRST, SECOND]]
    rows += [replace(FIRST, family=f, operation=2, at=FIRST.at + timedelta(days=offset)) for f in FAMILIES]
    coverage = days(SATURDAY, offset + 1)
    rows = activities(rows)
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


@pytest.mark.parametrize('length', [7, 30, 90])
def test_period_ends_on_last_complete_tehran_day(length):
    result = demo_growth(length, FIRST.at.isoformat())
    assert result['source'] == 'synthetic' and result['days'] == length
    assert result['through'] == '2026-12-25'
    assert result['from'] == (SATURDAY - timedelta(days=length)).isoformat()
    assert len(result['weeks']) == (length + 6) // 7
    assert result['weeks'][-1]['end'] == result['through']
    assert [row['day'] for row in result['retention']] == [1, 7, 30, 90]
    for row in result['retention']:
        for key in ('any', 'shared'):
            assert row[key]['status'] == 'measured' and 0 <= row[key]['value'] <= 1


def test_completed_weeks_are_stable_across_periods_and_exclude_today():
    friday = (FIRST.at - timedelta(seconds=1)).isoformat()
    week = demo_growth(7, friday)
    quarter = demo_growth(90, friday)
    assert week['weeks'] == quarter['weeks'][-1:]
    assert week['weeks'][0]['end'] == '2026-12-18'
    assert week['multi_module'] == quarter['multi_module']


def test_pool_by_eligible_family_not_daily_average_and_do_not_guess_gaps():
    tomorrow = SATURDAY + timedelta(days=1)
    created = CREATED + [(12, tomorrow)]
    events = activities([replace(row, family=i) for row in (FIRST, SECOND) for i in FAMILIES])
    coverage = days(SATURDAY, 8)
    assert cohort(SATURDAY, coverage, created, events, length=2) == ('measured', 12 / 13)
    assert cohort(SATURDAY, WEEK, created, events, length=2) == ('partial', None)
    with pytest.raises(ValueError):
        cohort(SATURDAY, coverage, created + [(0, tomorrow)], events)


def funnel(invites, actions, coverage=days(SATURDAY, 8)):
    return invitation_funnel(SATURDAY + timedelta(days=7), 1, coverage, CREATED + CREATED,
                             invites, activities(actions))['stages']


INVITES = [Invitation(i, 1, 2, FIRST.at, FIRST.at + timedelta(minutes=30),
                      FIRST.at + timedelta(minutes=45)) for i in FAMILIES]
PAIRS = [replace(item, family=i, at=FIRST.at + timedelta(hours=1))
         for i in FAMILIES for item in (FIRST, SECOND)]
RETURN = [replace(item, at=FIRST.at + timedelta(days=7), operation=2) for item in PAIRS]


def test_funnel_requires_order_deduplicates_and_uses_previous_stage_denominator():
    invites = INVITES[:10] + [replace(INVITES[10], accepted=None)]
    rows = funnel(invites * 2, (RETURN + PAIRS) * 2)
    assert [row['families']['value'] for row in rows] == [12, 11, 10, 10, 10]
    assert rows[0]['conversion'] is None
    assert [row['conversion']['value'] for row in rows[1:]] == [11 / 12, 10 / 11, 1, 1]
    invalid = [replace(i, accepted=i.sent - timedelta(seconds=1)) for i in INVITES]
    assert funnel(invalid, PAIRS + RETURN)[2]['families']['value'] == 0
    assert funnel([replace(i, recipient=1) for i in INVITES], PAIRS)[1]['families']['value'] == 0


def test_funnel_ignores_pre_acceptance_and_non_matching_participants():
    pending = [replace(i, approved=None) for i in INVITES]
    assert [s['families']['value'] for s in funnel(pending, PAIRS + RETURN)] == [12, 12, 12, 0, 0]
    early = [replace(e, at=FIRST.at) for e in PAIRS]
    assert funnel(INVITES, early + RETURN)[3]['families']['value'] == 0
    unrelated = [replace(e, member=3) if e.member == 2 else e for e in RETURN]
    other_invites = [replace(i, recipient=3) for i in INVITES]
    rows = funnel(INVITES + other_invites, PAIRS + unrelated)
    assert rows[3]['families']['value'] == 12 and rows[4]['families']['value'] == 0
    late = [replace(e, at=e.at + timedelta(days=1)) for e in RETURN]
    assert funnel(INVITES, PAIRS + late)[4]['families']['value'] == 0


def test_funnel_protects_small_groups_and_unfinished_windows():
    assert funnel([], [])[2]['conversion'] == {'status': 'no_denominator', 'value': None}
    rows = funnel(INVITES[:3], PAIRS)
    assert rows[1]['families'] == rows[1]['conversion'] == {'status': 'suppressed', 'value': None}
    assert rows[2]['conversion']['status'] == 'suppressed'
    for coverage, status in [(WEEK, 'partial'), (None, 'not_measured')]:
        assert all(r['families'] == {'status': status, 'value': None} for r in funnel(INVITES, PAIRS, coverage))


@pytest.mark.parametrize('length', [7, 30, 90])
def test_funnel_mature_creation_dates_only(length):
    sample = demo_growth(length, FIRST.at.isoformat())
    path = sample['funnel']
    assert date.fromisoformat(path['created_from']) == SATURDAY - timedelta(days=length + 7)
    assert date.fromisoformat(path['created_through']) == SATURDAY - timedelta(days=8)
    assert [row['stage'] for row in path['stages']] == ['created', 'sent', 'accepted', 'activated', 'returned']
    counts = [row['families']['value'] for row in path['stages'] if row['families']['status'] == 'measured']
    assert counts == sorted(counts, reverse=True) and len(counts) >= 4
    if length == 7:
        assert path['stages'][-1]['families'] == {'status': 'suppressed', 'value': None}
    else:
        assert len(counts) == 5 and counts[-1] > 0
