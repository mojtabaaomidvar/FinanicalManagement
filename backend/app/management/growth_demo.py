"""Synthetic growth report. No database, user inputs or persistent identifiers."""

from dataclasses import dataclass
from datetime import date, datetime, time, timedelta

from app.management.analytics import MODULES, TEHRAN, period

OFFSETS = (1, 7, 30, 90)
SAMPLE_MINIMUM = 10  # Illustrative only; not a production privacy policy.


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
            raise ValueError('Invalid example')
        key = item.family, item.member, item.operation
        if unique.setdefault(key, item) != item:
            raise ValueError('Inconsistent replay')
    return [(item.at.astimezone(TEHRAN).date(), item) for item in unique.values()
            if item.action in {'create', 'update', 'complete'}]


def days(start, length):
    return {start + timedelta(days=i) for i in range(length)}


def metric(covered, required, population, count, denominator=None):
    if covered is None:
        return 'not_measured', None
    if not required <= covered:
        return 'partial', None
    if denominator == 0:
        return 'no_denominator', None
    if population < SAMPLE_MINIMUM or (denominator is not None and denominator < SAMPLE_MINIMUM):
        return 'suppressed', None
    return 'measured', count if denominator is None else count / denominator


class SampleWeek:
    """Synthetic source-side calculation for WAF and multi-module share only.

    Input is already authorized and deduplicated by the source. A missing key is
    unseen; None means two different actors (or modules) have already occurred.
    """

    def __init__(self, start: date, eligible):
        if start.weekday() != 5:
            raise ValueError('Expected a Tehran Saturday')
        self.start = start
        self.eligible = set(eligible)
        self.actors: dict[int, int | None] = {}
        self.modules: dict[int, str | None] = {}
        self.closed = False

    def exclude(self, family: int):
        # Removing only one actor could leave an incorrect two-actor flag.
        self.eligible.discard(family)
        self.actors.pop(family, None)
        self.modules.pop(family, None)

    def record(self, event: Example):
        if self.closed:
            raise ValueError('Week already closed')
        if event.family not in self.eligible or event.action not in {'create', 'update', 'complete'}:
            return
        if event.at.utcoffset() is None or event.module not in MODULES or type(event.member) is not int:
            raise ValueError('Invalid weekly sample')
        age = (event.at.astimezone(TEHRAN).date() - self.start).days
        if not 0 <= age < 7:
            return
        key = event.family
        if self.actors.setdefault(key, event.member) != event.member:
            self.actors[key] = None
        if self.modules.setdefault(key, event.module) != event.module:
            self.modules[key] = None

    def finish(self, covered, as_of: datetime):
        if self.closed or as_of.utcoffset() is None:
            raise ValueError('Invalid weekly close')
        self.closed = True
        try:
            required = days(self.start, 7)
            if covered is not None:
                today = as_of.astimezone(TEHRAN).date()
                covered = {day for day in covered if day < today}
            total = len(self.eligible)
            active = sum(actor is None for actor in self.actors.values())
            multiple = sum(actor is None and self.modules[key] is None for key, actor in self.actors.items())
            # Hide small positive counts AND their complements. A derived share
            # must never disclose a suppressed denominator.
            def small(n):
                return 0 < n < SAMPLE_MINIMUM

            population = 0 if small(active) or small(total - active) else total
            waf = metric(covered, required, population, active)
            if waf[0] != 'measured':
                share = (waf[0], None)
            else:
                base = 0 if small(multiple) or small(active - multiple) else total
                share = metric(covered, required, base, multiple, active)
            return {'active': _result(waf), 'multi_module': _result(share)}
        finally:
            self.eligible.clear()
            self.actors.clear()
            self.modules.clear()


def cohort(start, covered, created, events, offset=None, shared=False, *, length=1):
    """Pool distinct families over creation dates, never average daily percentages."""
    if offset is not None and offset not in OFFSETS:
        raise ValueError('Invalid retention day')
    origins = {}
    for family, day in created:
        if origins.setdefault(family, day) != day:
            raise ValueError('Inconsistent creation date')
    window = days(start, length)
    families = {family for family, day in origins.items() if day in window}
    required = days(start, length + (6 if offset is None else offset))
    first, returned = {}, {}
    for day, item in events:
        if item.family not in families:
            continue
        age = (day - origins[item.family]).days
        if age == 0 or (offset is None and 0 <= age <= 6):
            first.setdefault(item.family, set()).add(item.member)
        elif age == offset:
            returned.setdefault(item.family, set()).add(item.member)
    if offset is None:
        base = families
        reached = sum(len(actors) >= 2 for actors in first.values())
    else:
        minimum = 2 if shared else 1
        base = {key for key, actors in first.items() if len(actors) >= minimum}
        reached = sum(len(returned.get(key, ())) >= minimum for key in base)
    return metric(covered, required, len(families), reached, len(base))


@dataclass(frozen=True)
class Invitation:
    family: int
    sender: int
    recipient: int
    sent: datetime
    accepted: datetime | None
    approved: datetime | None = None


def invitation_funnel(start, length, covered, created, invitations, events):
    """One family per step. Day seven must fall in the completed reporting window."""
    first = start - timedelta(days=7)
    required = days(first, length + 7)
    window = days(first, length)
    origins = {}
    for family, day in created:
        if origins.setdefault(family, day) != day:
            raise ValueError('Inconsistent creation date')
    homes = {family: day for family, day in origins.items() if day in window}
    by_family = {}
    for day, event in events:
        if event.family in homes:
            by_family.setdefault(event.family, []).append((day, event))

    sent, accepted, active, returned = set(), set(), set(), set()
    for invite in invitations:
        key = invite.family
        if key not in homes or invite.sender == invite.recipient:
            continue
        if invite.sent.utcoffset() is None or (invite.accepted and invite.accepted.utcoffset() is None):
            raise ValueError('Missing invitation time zone')
        end = homes[key] + timedelta(days=7)
        if not homes[key] <= invite.sent.astimezone(TEHRAN).date() < end:
            continue
        sent.add(key)
        if not invite.accepted or invite.accepted < invite.sent or invite.accepted.astimezone(TEHRAN).date() >= end:
            continue
        accepted.add(key)
        # Link acceptance creates a pending application. Only approved members can act.
        if invite.approved is None:
            continue
        if invite.approved.utcoffset() is None:
            raise ValueError('Missing approval time zone')
        if invite.approved < invite.accepted or invite.approved.astimezone(TEHRAN).date() >= end:
            continue
        # Keep each invite's pair together, even if the same family sent several invitations.
        pair = {invite.sender, invite.recipient}
        initial, again = set(), set()
        for day, event in by_family.get(key, ()):
            if event.at < invite.approved or event.member not in pair:
                continue
            if day < end:
                initial.add(event.member)
            elif day == end:
                again.add(event.member)
        if initial == pair:
            active.add(key)
            if again == pair:
                returned.add(key)

    stages = []
    previous = None
    for stage, group in [('created', homes), ('sent', sent), ('accepted', accepted),
                         ('activated', active), ('returned', returned)]:
        size = len(group)
        # Do not reveal a small non-zero stage indirectly through a conversion rate.
        population = size if size else len(homes)
        total = metric(covered, required, population, size)
        rate = None if previous is None else _result(metric(covered, required, population, size, previous))
        stages.append({'stage': stage, 'families': _result(total), 'conversion': rate})
        previous = size
    return {'created_from': first.isoformat(), 'created_through': max(window).isoformat(), 'stages': stages}


def _sample(covered):
    created, rows, invitations = [], [], []
    for day in sorted(covered):
        seed = day.toordinal()
        for index in range(14 + seed % 7):
            family = seed * 100 + index
            created.append((family, day))
            route = (seed + index * 3) % 10
            if route < 8:
                sent = datetime.combine(day, time(9), TEHRAN)
                accepted = sent + timedelta(hours=1) if route < 6 else None
                approved = sent + timedelta(hours=2) if route < 5 else None
                invitations.append(Invitation(family, 1, 2, sent, accepted, approved))
            # Some homes never act, some start with one participant. The sample
            # depends on the creation date, never on the selected report length.
            for age, limit in ((0, 15), (1, 12), (4, 9), (7, 9), (30, 6), (90, 4)):
                when = day + timedelta(days=age)
                if when not in covered or (index * 7 + seed + age) % 20 >= limit:
                    continue
                at = datetime.combine(when, time(12), TEHRAN)
                rows.append(Example(family, 1, age, at, 'shopping', 'create'))
                if route != 5 and (index + seed + age) % 5 < 3:
                    module = 'tasks' if index % 3 else 'shopping'
                    rows.append(Example(family, 2, age, at, module, 'complete'))
    return created, activities(rows), invitations


def _result(pair):
    status, value = pair
    return {'status': status, 'value': value}


def demo_growth(length: int, checked_at: str) -> dict:
    now = datetime.fromisoformat(checked_at)
    if now.utcoffset() is None:
        raise ValueError('Missing time zone')
    start, _ = period(length, now)
    first = start.date() - timedelta(days=1)
    last = now.astimezone(TEHRAN).date() - timedelta(days=1)
    # A week can start six days before the window; its events may belong to
    # families created 90 days earlier. Keep identical history across selectors.
    history = 90 + 6 + max(OFFSETS)
    covered = days(last - timedelta(days=history - 1), history)
    created, events, invitations = _sample(covered)
    weeks = []
    events_by_day = {}
    for day, event in events:
        events_by_day.setdefault(day, []).append(event)
    for friday in sorted(day for day in days(first, length) if day.weekday() == 4):
        saturday = friday - timedelta(days=6)
        sample = SampleWeek(saturday, (key for key, day in created if day <= friday))
        for day in sorted(days(saturday, 7)):
            for event in events_by_day.get(day, ()):
                sample.record(event)
        summary = sample.finish(covered, now)
        weeks.append({'start': saturday.isoformat(), 'end': friday.isoformat(),
                      'active': summary['active']})
    return {
        'source': 'synthetic', 'days': length, 'from': first.isoformat(), 'through': last.isoformat(),
        'weeks': weeks,
        'funnel': invitation_funnel(first, length, covered, created, invitations, events),
        'multi_module': summary['multi_module'],
        'activation': _result(cohort(first - timedelta(days=6), covered, created, events, length=length)),
        'retention': [
            {'day': n, **{name: _result(cohort(first - timedelta(days=n), covered, created, events,
                                               n, shared, length=length))
                          for name, shared in [('any', False), ('shared', True)]}}
            for n in OFFSETS
        ],
    }
