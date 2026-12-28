"""Opt-in introductions between independent households; no membership or rewards."""
from alembic import op

revision = '0051_family_referrals'
down_revision = '0050_weekly_growth'


def upgrade():
    op.execute("""
        CREATE TABLE family_referral_codes (
            member_id uuid PRIMARY KEY,
            family_id uuid NOT NULL,
            code text NOT NULL UNIQUE CHECK (code ~ '^KY-[A-F0-9]{12}$'),
            issued_at timestamptz NOT NULL DEFAULT now(),
            UNIQUE (member_id, family_id),
            FOREIGN KEY (member_id, family_id) REFERENCES members(id, family_id) ON DELETE CASCADE
        );
        CREATE TABLE family_referrals (
            family_id uuid PRIMARY KEY REFERENCES families(id) ON DELETE CASCADE,
            sender_id uuid,
            sender_family_id uuid,
            recorded_at timestamptz NOT NULL DEFAULT now(),
            CHECK (sender_family_id IS DISTINCT FROM family_id),
            FOREIGN KEY (sender_id, sender_family_id) REFERENCES family_referral_codes(member_id, family_id)
                MATCH FULL ON DELETE SET NULL
        );
        CREATE INDEX ix_family_referrals_sender ON family_referrals(sender_id);
        REVOKE ALL ON family_referrals, family_referral_codes FROM PUBLIC;
    """)


def downgrade():
    op.execute('DROP TABLE family_referrals; DROP TABLE family_referral_codes;')
