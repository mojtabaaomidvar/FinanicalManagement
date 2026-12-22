"""Explicit expense shares across vehicles/equipment with historical snapshots."""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import UUID

from alembic import op

revision: str = "0048_transaction_allocations"
down_revision: str | None = "0047_meal_images"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_FAMILY = "family_id = NULLIF(current_setting('app.family_id', true), '')::uuid"
_ADULT = """EXISTS (SELECT 1 FROM members m
    WHERE m.id = NULLIF(current_setting('app.document_member_id', true), '')::uuid
      AND m.family_id = transaction_allocations.family_id
      AND m.status = 'active' AND m.membership_state = 'active'
      AND (m.document_access_not_before IS NULL OR
           m.document_access_not_before <= (now() AT TIME ZONE 'Asia/Tehran')::date)
      AND ((m.birth_date IS NOT NULL AND m.birth_date <=
            ((now() AT TIME ZONE 'Asia/Tehran')::date - interval '18 years')::date)
           OR (m.birth_date IS NULL AND m.relation <> 'فرزند')))"""


def upgrade() -> None:
    # NULL means pre-0048: consult existing source links without updating the ledger
    # (even a metadata-only UPDATE would advance wallet balance revisions).
    op.add_column("transactions", sa.Column("allocation_excluded", sa.Boolean()))
    op.alter_column("transactions", "allocation_excluded", server_default=sa.false())
    op.create_table(
        "transaction_allocations",
        sa.Column(
            "id", UUID(as_uuid=True), primary_key=True, server_default=sa.text("gen_random_uuid()")
        ),
        sa.Column(
            "family_id",
            UUID(as_uuid=True),
            sa.ForeignKey("families.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("transaction_id", UUID(as_uuid=True), nullable=False),
        sa.Column("asset_kind", sa.Text(), nullable=False),
        sa.Column("asset_id", UUID(as_uuid=True), nullable=False),
        sa.Column("asset_title", sa.Text(), nullable=False),
        sa.Column("amount", sa.Numeric(15, 2), nullable=False),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
        ),
        sa.UniqueConstraint(
            "transaction_id",
            "asset_kind",
            "asset_id",
            name="uq_transaction_allocations_destination",
        ),
        sa.ForeignKeyConstraint(
            ["transaction_id", "family_id"],
            ["transactions.id", "transactions.family_id"],
            ondelete="CASCADE",
            name="fk_transaction_allocations_transaction_family",
        ),
        sa.CheckConstraint(
            "asset_kind IN ('vehicle','equipment')", name="transaction_allocation_kind"
        ),
        sa.CheckConstraint(
            "char_length(asset_title) BETWEEN 1 AND 120",
            name="transaction_allocation_title_length",
        ),
        sa.CheckConstraint(
            "amount > 0 AND amount = round(amount, 2)",
            name="transaction_allocation_amount_valid",
        ),
    )
    op.create_index(
        "ix_transaction_allocations_family_asset",
        "transaction_allocations",
        ["family_id", "asset_kind", "asset_id"],
    )
    op.create_index(
        "ix_transaction_allocations_transaction_id",
        "transaction_allocations",
        ["transaction_id"],
    )

    op.execute(
        """
        CREATE FUNCTION public.transaction_allocations_guard() RETURNS trigger
        LANGUAGE plpgsql SECURITY DEFINER
        SET search_path = pg_catalog, public SET row_security = off AS $$
        DECLARE
            tx public.transactions%ROWTYPE;
        BEGIN
            IF TG_OP = 'DELETE' THEN
                SELECT * INTO tx FROM public.transactions t
                 WHERE t.id = OLD.transaction_id AND t.family_id = OLD.family_id;
                -- Family and transaction cascades may run in either order.
                IF FOUND AND tx.source_kind = 'vehicle_service'
                   AND EXISTS (SELECT 1 FROM public.families f WHERE f.id = OLD.family_id) THEN
                    RAISE EXCEPTION 'Vehicle service allocation is locked'
                        USING ERRCODE = '23514';
                END IF;
                RETURN OLD;
            END IF;
            IF TG_OP = 'UPDATE' THEN
                IF NEW.transaction_id IS DISTINCT FROM OLD.transaction_id
                   OR NEW.family_id IS DISTINCT FROM OLD.family_id THEN
                    RAISE EXCEPTION 'Allocation transaction cannot change'
                        USING ERRCODE = '23514';
                END IF;
                IF NEW.asset_kind IS DISTINCT FROM OLD.asset_kind
                   OR NEW.asset_id IS DISTINCT FROM OLD.asset_id THEN
                    SELECT * INTO tx FROM public.transactions t
                     WHERE t.id = OLD.transaction_id AND t.family_id = OLD.family_id;
                    IF FOUND AND tx.source_kind = 'vehicle_service' THEN
                        RAISE EXCEPTION 'Vehicle service allocation destination is locked'
                            USING ERRCODE = '23514';
                    END IF;
                END IF;
            END IF;
            SELECT * INTO tx FROM public.transactions t
             WHERE t.id = NEW.transaction_id AND t.family_id = NEW.family_id;
            IF NOT FOUND THEN
                RAISE EXCEPTION 'Allocation transaction not found' USING ERRCODE = '23503';
            END IF;
            IF tx.type <> 'expense' OR tx.repeat <> 'none' OR tx.allocation_excluded IS TRUE THEN
                RAISE EXCEPTION 'Allocations require an expense transaction'
                    USING ERRCODE = '23514';
            END IF;
            IF tx.source_kind IS NOT NULL AND tx.source_kind <> 'vehicle_service' THEN
                RAISE EXCEPTION 'This transaction source cannot carry allocations'
                    USING ERRCODE = '23514';
            END IF;
            IF tx.source_kind = 'vehicle_service' THEN
                IF NEW.asset_kind <> 'vehicle' THEN
                    RAISE EXCEPTION 'Vehicle service allocation must target a vehicle'
                        USING ERRCODE = '23514';
                END IF;
                IF NEW.amount <> tx.amount THEN
                    RAISE EXCEPTION 'Vehicle service allocation must match the expense amount'
                        USING ERRCODE = '23514';
                END IF;
            END IF;
            RETURN NEW;
        END;
        $$
        """
    )
    op.execute(
        """
        CREATE FUNCTION public.transaction_allocations_balance() RETURNS trigger
        LANGUAGE plpgsql SECURITY DEFINER
        SET search_path = pg_catalog, public SET row_security = off AS $$
        DECLARE
            tx public.transactions%ROWTYPE;
            tx_id uuid;
            allocation_count integer;
            allocation_total numeric;
        BEGIN
            IF TG_TABLE_NAME = 'transactions' THEN
                tx_id := NEW.id;
            ELSE
                tx_id := COALESCE(NEW.transaction_id, OLD.transaction_id);
            END IF;
            SELECT * INTO tx FROM public.transactions t WHERE t.id = tx_id;
            IF NOT FOUND THEN
                RETURN NULL;
            END IF;
            SELECT count(*), COALESCE(sum(a.amount), 0)
              INTO allocation_count, allocation_total
              FROM public.transaction_allocations a
             WHERE a.transaction_id = tx_id;
            IF allocation_count = 0 THEN
                RETURN NULL;
            END IF;
            IF tx.type <> 'expense' OR tx.repeat <> 'none' OR tx.allocation_excluded IS TRUE THEN
                RAISE EXCEPTION 'Allocations require an expense transaction'
                    USING ERRCODE = '23514';
            END IF;
            IF tx.source_kind IS NULL THEN
                IF allocation_total <> tx.amount THEN
                    RAISE EXCEPTION 'Allocation shares must equal the transaction amount'
                        USING ERRCODE = '23514';
                END IF;
                RETURN NULL;
            END IF;
            IF tx.source_kind <> 'vehicle_service' THEN
                RAISE EXCEPTION 'This transaction source cannot carry allocations'
                    USING ERRCODE = '23514';
            END IF;
            IF allocation_count <> 1 THEN
                RAISE EXCEPTION 'Vehicle service expense requires exactly one locked allocation'
                    USING ERRCODE = '23514';
            END IF;
            IF allocation_total <> tx.amount THEN
                RAISE EXCEPTION 'Vehicle service allocation must match the expense amount'
                    USING ERRCODE = '23514';
            END IF;
            IF EXISTS (
                SELECT 1 FROM public.transaction_allocations a
                 WHERE a.transaction_id = tx_id AND a.asset_kind <> 'vehicle'
            ) THEN
                RAISE EXCEPTION 'Vehicle service allocation must target a vehicle'
                    USING ERRCODE = '23514';
            END IF;
            IF EXISTS (
                SELECT 1 FROM public.maintenance_records m
                  JOIN public.transaction_allocations a
                    ON a.transaction_id = m.transaction_id
                   AND a.family_id = m.family_id
                 WHERE m.transaction_id = tx_id AND m.vehicle_id IS NOT NULL
                   AND a.asset_id <> m.vehicle_id
            ) THEN
                RAISE EXCEPTION 'Vehicle service allocation must match the serviced vehicle'
                    USING ERRCODE = '23514';
            END IF;
            RETURN NULL;
        END;
        $$
        """
    )
    op.execute(
        """
        CREATE FUNCTION public.transaction_has_allocations(p_transaction_id uuid, p_family_id uuid)
        RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
        SET search_path = pg_catalog, public SET row_security = off AS $$
            SELECT EXISTS (
                SELECT 1 FROM public.transaction_allocations a
                 WHERE a.transaction_id = p_transaction_id AND a.family_id = p_family_id
                   AND p_family_id = NULLIF(current_setting('app.family_id', true), '')::uuid
                   AND EXISTS (SELECT 1 FROM public.members m JOIN public.transactions t
                       ON t.family_id=m.family_id AND t.id=p_transaction_id
                       WHERE m.id = NULLIF(current_setting('app.document_member_id', true), '')::uuid
                         AND m.family_id=p_family_id AND m.status='active' AND m.membership_state='active'
                         AND (m.id=t.member_id OR m.role IN ('admin','owner')))
            )
        $$
        """
    )
    op.execute(
        """
        CREATE TRIGGER transaction_allocations_guard
        BEFORE INSERT OR UPDATE OR DELETE ON transaction_allocations
        FOR EACH ROW EXECUTE FUNCTION public.transaction_allocations_guard()
        """
    )
    op.execute(
        """
        CREATE CONSTRAINT TRIGGER transaction_allocations_balance
        AFTER INSERT OR UPDATE OR DELETE ON transaction_allocations
        DEFERRABLE INITIALLY DEFERRED
        FOR EACH ROW EXECUTE FUNCTION public.transaction_allocations_balance()
        """
    )
    op.execute(
        """
        CREATE CONSTRAINT TRIGGER transactions_allocations_balance
        AFTER UPDATE OF amount, type, source_kind, repeat, allocation_excluded ON transactions
        DEFERRABLE INITIALLY DEFERRED
        FOR EACH ROW EXECUTE FUNCTION public.transaction_allocations_balance()
        """
    )
    op.execute(
        """
        INSERT INTO transaction_allocations
            (family_id, transaction_id, asset_kind, asset_id, asset_title, amount)
        SELECT m.family_id, m.transaction_id, 'vehicle', m.vehicle_id, v.title, t.amount
          FROM maintenance_records m
          JOIN transactions t
            ON t.id = m.transaction_id AND t.family_id = m.family_id
          JOIN vehicles v
            ON v.id = m.vehicle_id AND v.family_id = m.family_id
         WHERE m.vehicle_id IS NOT NULL AND m.transaction_id IS NOT NULL
           AND t.type = 'expense' AND t.source_kind = 'vehicle_service'
         ORDER BY m.created_at, m.id
        ON CONFLICT (transaction_id, asset_kind, asset_id) DO NOTHING
        """
    )
    # Drain backfill checks before changing the table's RLS metadata.
    op.execute("SET CONSTRAINTS transaction_allocations_balance IMMEDIATE")
    op.execute("ALTER TABLE transaction_allocations ENABLE ROW LEVEL SECURITY")
    op.execute("ALTER TABLE transaction_allocations FORCE ROW LEVEL SECURITY")
    op.execute(
        "CREATE POLICY transaction_allocations_family_isolation ON transaction_allocations "
        f"FOR ALL USING ({_FAMILY}) WITH CHECK ({_FAMILY})"
    )
    op.execute(
        "CREATE POLICY transaction_allocations_adult ON transaction_allocations "
        f"AS RESTRICTIVE FOR ALL USING ({_ADULT}) WITH CHECK ({_ADULT})"
    )


def downgrade() -> None:
    op.execute("DROP TRIGGER IF EXISTS transactions_allocations_balance ON transactions")
    op.execute("DROP TABLE transaction_allocations")
    op.execute("DROP FUNCTION IF EXISTS public.transaction_allocations_balance()")
    op.execute("DROP FUNCTION IF EXISTS public.transaction_allocations_guard()")
    op.execute("DROP FUNCTION IF EXISTS public.transaction_has_allocations(uuid, uuid)")
    op.drop_column('transactions', 'allocation_excluded')
