"""Reviewed purchases. No uploaded files or raw OCR strings are persisted."""
from alembic import op

revision = '0052_purchase_receipts'
down_revision = '0051_family_referrals'


def upgrade():
    op.execute('''CREATE TABLE purchase_receipts (
        family_id uuid NOT NULL REFERENCES families(id) ON DELETE CASCADE,
        image_key text NOT NULL,
        actor_id uuid REFERENCES members(id) ON DELETE SET NULL,
        transaction_id uuid UNIQUE REFERENCES transactions(id) ON DELETE SET NULL,
        request_hash text NOT NULL,
        reviewed jsonb NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY (family_id, image_key)
    )''')
    op.execute('ALTER TABLE purchase_receipts ENABLE ROW LEVEL SECURITY')
    op.execute('ALTER TABLE purchase_receipts FORCE ROW LEVEL SECURITY')
    scope = "family_id = NULLIF(current_setting('app.family_id', true), '')::uuid"
    op.execute(f'CREATE POLICY purchase_receipt_family ON purchase_receipts USING ({scope}) WITH CHECK ({scope})')


def downgrade():
    op.drop_table('purchase_receipts')
