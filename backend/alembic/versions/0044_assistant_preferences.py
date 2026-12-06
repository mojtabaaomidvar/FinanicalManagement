"""Private bounded assistant feedback and explicit topic choices, no transcript."""
import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB, UUID

revision = "0044_assistant_preferences"
down_revision = "0043_notification_openings"
branch_labels = None
depends_on = None

_PREDICATE = (
    "family_id = NULLIF(current_setting('app.family_id', true), '')::uuid "
    "AND member_id = NULLIF(current_setting('app.document_member_id', true), '')::uuid"
)


def upgrade():
    op.create_table(
        "assistant_preferences",
        sa.Column("family_id", UUID(as_uuid=True), sa.ForeignKey("families.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("member_id", UUID(as_uuid=True), sa.ForeignKey("members.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("data", JSONB(), nullable=False, server_default=sa.text("'{}'::jsonb")),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.CheckConstraint("jsonb_typeof(data) = 'object' AND octet_length(data::text) <= 32768",
                           name="assistant_preferences_bounded"),
    )
    op.execute("ALTER TABLE assistant_preferences ENABLE ROW LEVEL SECURITY")
    op.execute("ALTER TABLE assistant_preferences FORCE ROW LEVEL SECURITY")
    op.execute("CREATE POLICY assistant_preferences_member_isolation ON assistant_preferences "
               f"FOR ALL USING ({_PREDICATE}) WITH CHECK ({_PREDICATE})")


def downgrade():
    op.drop_table("assistant_preferences")
