"""One fixed, completed Tehran week. The caller must be the system owner."""
import json
from datetime import datetime, timedelta

from app.management.analytics import TEHRAN
from app.management.contracts import ManagementError


def read_closed(sql):
    data = sql("""BEGIN TRANSACTION READ ONLY;
        SET LOCAL statement_timeout='3s';
        SELECT json_build_object('start', week_start, 'active', active, 'multiple', multiple)
        FROM public.weekly_growth_summary WHERE singleton;
        COMMIT;""", {})
    return json.loads(data) if data else None


def owner_week(driver, checked_at):
    day = datetime.fromisoformat(checked_at).astimezone(TEHRAN).date()
    start = day - timedelta(days=7 + (day.weekday() - 5) % 7)
    report = {'start': start.isoformat(), 'end': (start + timedelta(days=6)).isoformat()}

    def metric(status, value=None):
        return {'status': status, 'value': value}

    def unavailable(status):
        return dict(report, active=metric(status), multi_module=metric(status))

    try:
        raw = driver.read('weekly-growth', {})
    except ManagementError:
        return unavailable('not_measured')
    if raw is None:
        return unavailable('partial')
    if type(raw) is not dict or raw.keys() != {'start', 'active', 'multiple'}:
        return unavailable('not_measured')
    if raw['start'] != report['start']:
        return unavailable('partial')
    active, multiple = raw['active'], raw['multiple']

    def safe(n):
        return type(n) is int and (n == 0 or 10 <= n <= 2147483647)

    if active is None:
        return unavailable('suppressed')
    if not safe(active):
        return unavailable('not_measured')
    if not active:
        share = metric('no_denominator')
    elif multiple is None:
        share = metric('suppressed')
    elif safe(multiple) and safe(active - multiple):
        share = metric('measured', multiple / active)
    else:
        return unavailable('not_measured')
    return dict(report, active=metric('measured', active), multi_module=share)
