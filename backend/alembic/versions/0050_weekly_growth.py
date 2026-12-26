"""Personal consent and a single protected, closed weekly summary. No event table."""
from alembic import op

revision = '0050_weekly_growth'
down_revision = '0049_transaction_entry_source'


def upgrade():
    op.execute("""
        ALTER TABLE members ADD COLUMN weekly_growth_from date
          CHECK (extract(isodow FROM weekly_growth_from) = 6);
        CREATE INDEX ix_weekly_growth_participants ON members (weekly_growth_from, family_id)
          WHERE weekly_growth_from IS NOT NULL;
        CREATE FUNCTION public.clear_weekly_consent() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN
          IF ROW(NEW.family_id, NEW.birth_date, NEW.relation, NEW.document_access_not_before,
                 NEW.status, NEW.membership_state, NEW.password_hash IS NULL) IS DISTINCT FROM
             ROW(OLD.family_id, OLD.birth_date, OLD.relation, OLD.document_access_not_before,
                 OLD.status, OLD.membership_state, OLD.password_hash IS NULL) THEN
            NEW.weekly_growth_from := NULL;
          END IF;
          RETURN NEW;
        END $$;
        CREATE TRIGGER clear_weekly_consent BEFORE UPDATE ON members
          FOR EACH ROW WHEN (OLD.weekly_growth_from IS NOT NULL)
          EXECUTE FUNCTION public.clear_weekly_consent();
        CREATE TABLE weekly_growth_summary (
          singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
          week_start date NOT NULL CHECK (extract(isodow FROM week_start) = 6),
          active integer CHECK (active = 0 OR active >= 10),
          multiple integer CHECK (multiple IS NULL OR (active IS NOT NULL AND active > 0
            AND (multiple = 0 OR multiple >= 10) AND (multiple = active OR active - multiple >= 10)))
        );
    """)


def downgrade():
    op.execute('DROP TABLE weekly_growth_summary')
    op.execute('DROP TRIGGER clear_weekly_consent ON members')
    op.execute('DROP FUNCTION public.clear_weekly_consent()')
    op.execute('ALTER TABLE members DROP COLUMN weekly_growth_from')
