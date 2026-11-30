"""Store private per-member notification openings, separately from dismissals."""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import UUID

revision = "0043_notification_openings"
down_revision = "0042_meal_inventory_links"
branch_labels = None
depends_on = None

_PREDICATE = (
    "family_id = NULLIF(current_setting('app.family_id', true), '')::uuid "
    "AND member_id = NULLIF(current_setting('app.notification_member_id', true), '')::uuid"
)


def upgrade() -> None:
    op.create_table(
        "notification_openings",
        sa.Column("id", UUID(as_uuid=True), primary_key=True, server_default=sa.text("gen_random_uuid()")),
        sa.Column("family_id", UUID(as_uuid=True), sa.ForeignKey("families.id", ondelete="CASCADE"), nullable=False),
        sa.Column("member_id", UUID(as_uuid=True), sa.ForeignKey("members.id", ondelete="CASCADE"), nullable=False),
        sa.Column("key", sa.Text(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.UniqueConstraint("member_id", "key", name="uq_notification_opening_member_key"),
        sa.CheckConstraint("char_length(key) BETWEEN 1 AND 200", name="ck_notification_opening_key_length"),
    )
    op.create_index("ix_notification_openings_family_id", "notification_openings", ["family_id"])
    op.create_index("ix_notification_openings_member_id", "notification_openings", ["member_id"])
    op.execute("ALTER TABLE notification_openings ENABLE ROW LEVEL SECURITY")
    op.execute("ALTER TABLE notification_openings FORCE ROW LEVEL SECURITY")
    op.execute("CREATE POLICY notification_openings_member_isolation ON notification_openings "
               f"FOR ALL USING ({_PREDICATE}) WITH CHECK ({_PREDICATE})")


def downgrade() -> None:
    op.drop_table("notification_openings")
