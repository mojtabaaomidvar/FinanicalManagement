"""One bounded accumulator in the single API worker. Never persist a household key."""
from datetime import date, datetime, time, timedelta
from hashlib import blake2b
from secrets import token_bytes
from threading import Event, RLock, Thread, Timer
from zoneinfo import ZoneInfo

from sqlalchemy import text

from app.db.session import SessionLocal
from app.services.clock import utcnow

TEHRAN = ZoneInfo('Asia/Tehran')
WEEK = timedelta(days=7)


def saturday(now: datetime) -> date:
    day = now.astimezone(TEHRAN).date()
    return day - timedelta(days=(day.weekday() - 5) % 7)


def eligible(member, day):
    cutoff = day.replace(day=28) if day.month == 2 and day.day == 29 else day
    return bool(member.status == member.membership_state == 'active' and member.password_hash
                and member.relation != 'فرزند' and member.birth_date
                and member.birth_date <= cutoff.replace(year=day.year - 18)
                and (member.document_access_not_before is None or member.document_access_not_before <= day))


def population(start):
    # Enrollment can only decrease within a week. No member identities leave SQL.
    with SessionLocal() as db:
        db.execute(text("SET LOCAL statement_timeout='5s'"))
        return dict(db.execute(text("""
            SELECT family_id, count(*) FROM members
            WHERE weekly_growth_from <= :start AND membership_state = 'active' AND status = 'active'
              AND password_hash IS NOT NULL AND relation <> 'فرزند'
              AND birth_date <= CAST(:start AS date) - interval '18 years'
              AND (document_access_not_before IS NULL OR document_access_not_before <= :start)
            GROUP BY family_id HAVING count(*) >= 2
        """), {'start': start}).all())


def publish(start, active, multiple, expected):
    # Reject a late withdrawal between the final reconciliation and midnight.
    # A missing closed row is always reported as incomplete, never inferred as zero.
    with SessionLocal() as db:
        db.execute(text("""
            INSERT INTO weekly_growth_summary (week_start, active, multiple)
            SELECT :start, :active, :multiple WHERE :expected = (
                SELECT coalesce(sum(n),0) FROM (
                  SELECT count(*) AS n FROM members WHERE weekly_growth_from <= :start
                  GROUP BY family_id HAVING count(*) >= 2
                ) enrolled)
            ON CONFLICT (singleton) DO UPDATE SET week_start=excluded.week_start,
                active=excluded.active, multiple=excluded.multiple
            WHERE weekly_growth_summary.week_start < excluded.week_start
        """), dict(start=start, active=active, multiple=multiple, expected=expected))
        db.commit()


def protected_counts(total, active, multiple):
    def small(count):
        return 0 < count < 10

    if total < 10 or small(active) or small(total - active):
        return None, None
    if not active or small(multiple) or small(active - multiple):
        return active, None
    return active, multiple


class Week:
    def __init__(self, start):
        self.start = start
        self.secret = token_bytes(32)
        self.homes = {}
        self.expected = 0
        self.actors = {}
        self.modules = {}

    def key(self, value):
        return blake2b(value.bytes, key=self.secret, digest_size=16).digest()

    def reconcile(self, counts, initial=False):
        self.expected = sum(counts.values())
        allowed = {self.key(family): n for family, n in counts.items()}
        if initial:
            self.homes = allowed
        else:
            for key, n in list(self.homes.items()):
                if allowed.get(key) != n:
                    self.exclude(key)

    def exclude(self, key):
        self.homes.pop(key, None)
        self.actors.pop(key, None)
        self.modules.pop(key, None)

    def record(self, family, member, module):
        key = self.key(family)
        if key not in self.homes:
            return
        actor = self.key(member)
        if self.actors.setdefault(key, actor) != actor:
            self.actors[key] = None
        if self.modules.setdefault(key, module) != module:
            self.modules[key] = None

    def close(self):
        active = sum(value is None for value in self.actors.values())
        multiple = sum(actor is None and self.modules[key] is None for key, actor in self.actors.items())
        result = protected_counts(len(self.homes), active, multiple)
        self.homes.clear()
        self.actors.clear()
        self.modules.clear()
        self.secret = b''
        return self.start, *result, self.expected


class Collector:
    def __init__(self):
        self.lock = RLock()
        self.week = None
        self.stop = Event()
        self.expiry = None
        self.pending = None
        self.missed = None
        self.thread = Thread(target=self.run, daemon=True, name='weekly-growth')

    def discard(self):
        with self.lock:
            if self.expiry:
                self.expiry.cancel()
                self.expiry = None
            if self.week:
                self.week.close()
                self.week = None

    def exclude(self, family):
        with self.lock:
            if self.week:
                self.week.exclude(self.week.key(family))

    def record(self, start, family, member, modules):
        with self.lock:
            current = saturday(utcnow())
            if start != current:
                return
            if self.week is None or self.week.start != current:
                # A commit raced the enrollment query. Do not publish an
                # incomplete result or queue the identity for later replay.
                self.missed = current
                return
            for module in modules:
                self.week.record(family, member, module)

    def rollover(self, start):
        # The timer only handles expiry. Never wait on a SQL connection with
        # the application lock held, even when the connection pool is exhausted.
        with self.lock:
            if self.week is None or self.week.start != start:
                return
            self.pending = self.week.close()
            self.week = None

    def begin(self, start):
        current = Week(start)
        current.reconcile(population(start), initial=True)
        deadline = datetime.combine(start + WEEK, time.min, TEHRAN)
        with self.lock:
            if self.stop.is_set() or saturday(utcnow()) != start or self.missed == start:
                current.close()
                return
            self.week = current
            self.expiry = Timer((deadline - utcnow()).total_seconds(), self.rollover, args=(start,))
            self.expiry.daemon = True
            self.expiry.start()

    def run(self):
        # Never reconstruct the partial week on startup. No database work during
        # that week. Loss of coverage discards state until the following Saturday.
        previous = utcnow()
        while True:
            start = saturday(previous)
            boundary = datetime.combine(start + WEEK, time.min, TEHRAN)
            if self.stop.wait(min(60, max(0, (boundary - utcnow()).total_seconds()))):
                return
            now = utcnow()
            try:
                if not 0 <= (now - previous).total_seconds() <= 90:
                    self.discard()
                    self.pending = None
                elif saturday(now) != start:
                    self.rollover(start)
                    with self.lock:
                        summary, self.pending = self.pending, None
                    self.begin(saturday(now))
                    if summary:
                        publish(*summary)
                elif self.week and (boundary - now).total_seconds() > 15:
                    counts = population(start)
                    with self.lock:
                        if self.week and self.week.start == start:
                            self.week.reconcile(counts)
                    del counts
            except Exception:
                self.discard()
            previous = now

    def close(self):
        self.stop.set()
        self.discard()
        self.thread.join(timeout=2)
