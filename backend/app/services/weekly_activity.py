"""Observe effective writes only in consenting, authenticated household sessions."""
from sqlalchemy import event, inspect
from sqlalchemy.orm.attributes import flag_modified

from app.services import weekly_growth as growth

# The request resource AND the affected row have to qualify. A related mutation
# (e.g. inventory changed during checkout) is not another intentional module.
TABLES = {
    'tasks': 'tasks', 'shopping_lists': 'shopping', 'shopping_items': 'shopping',
    'inventory_items': 'inventory', 'meal_entries': 'meals', 'meal_dishes': 'meals',
    'family_events': 'events', 'pets': 'pets', 'home_equipment': 'equipment', 'vehicles': 'vehicles',
}
METADATA = {'revision', 'updated_at', 'created_at', 'created_by'}


def ensure_revision(row, field):
    # Preserve the original value history on real edits. Existing services force
    # a revision on acknowledged no-ops; those have no deleted (old) value.
    if not inspect(row).attrs[field].history.has_changes():
        flag_modified(row, field)


def observe(request, db, member):
    path = request.url.path.removeprefix('/api/v1/')
    resource = path.partition('/')[0]
    if path == 'household/mutations':
        resource = 'sync'
    routed = path in {'assistant/execute', 'shopping/offline/mutations'}
    if not routed and resource != 'sync' and (resource not in TABLES.values() or path == 'events/sync-birthdays'):
        return
    now = growth.utcnow()
    start = growth.saturday(now)
    if member.weekly_growth_from > start or not growth.eligible(member, start):
        return
    collector = getattr(request.app.state, 'weekly_growth', None)
    if collector is None:
        return
    family, actor = member.family_id, member.id
    changes = {}

    @event.listens_for(db, 'after_flush')
    def changed(session, context):
        try:
            transaction = db.get_nested_transaction() or db.get_transaction()
            for row in session.new.union(session.dirty):
                module = TABLES.get(getattr(row, '__tablename__', None))
                if not module or (module != session.info.get('weekly_resource', resource) and not routed) or row.family_id != family:
                    continue
                if row in session.new or any(attr.key not in METADATA and attr.history.deleted
                                             for attr in inspect(row).attrs):
                    changes.setdefault(transaction, set()).add(module)
        except Exception:
            collector.discard()

    if resource == 'sync':
        def watch_inner(work, name):
            if name in TABLES.values():
                work.info['weekly_resource'] = name
                event.listen(work, 'after_flush', changed)

        db.info['weekly_inner'] = watch_inner

    @event.listens_for(db, 'after_rollback')
    def rollback(session):
        nested = session.get_nested_transaction()
        if nested:
            changes.pop(nested, None)
        else:
            changes.clear()

    @event.listens_for(db, 'after_commit')
    def committed(session):
        try:
            nested = session.get_nested_transaction()
            if nested:
                changes.setdefault(nested.parent, set()).update(changes.pop(nested, ()))
                return
            modules = changes.pop(session.get_transaction(), set())
            if modules:
                collector.record(start, family, actor, modules)
        except Exception:
            collector.discard()
