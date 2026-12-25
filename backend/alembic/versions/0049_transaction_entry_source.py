"""Record the trusted origin of a transaction separately from system source_kind."""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0049_transaction_entry_source"
down_revision: str | None = "0048_transaction_allocations"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "transactions",
        sa.Column("entry_source", sa.Text(), nullable=False, server_default=sa.text("'unknown'")),
    )
    op.create_check_constraint(
        "transaction_entry_source",
        "transactions",
        "entry_source IN ('manual','bank_sms','system','imported','unknown')",
    )


def downgrade() -> None:
    op.drop_constraint("transaction_entry_source", "transactions", type_="check")
    op.drop_column("transactions", "entry_source")
