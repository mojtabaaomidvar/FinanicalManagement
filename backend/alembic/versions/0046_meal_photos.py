"""Family-only dish pictures."""
from alembic import op

revision = '0046_meal_photos'
down_revision = '0045_family_savings'
branch_labels = depends_on = None


def upgrade():
    op.execute('''CREATE TABLE meal_photos (
        family_id uuid REFERENCES families(id) ON DELETE CASCADE,
        food text CHECK (length(food) BETWEEN 1 AND 64),
        owner_id uuid NOT NULL REFERENCES members(id) ON DELETE CASCADE,
        dish_id uuid,
        revision uuid NOT NULL DEFAULT gen_random_uuid(),
        image bytea NOT NULL CHECK (octet_length(image) BETWEEN 1 AND 524288),
        PRIMARY KEY (family_id, food),
        FOREIGN KEY (dish_id, family_id) REFERENCES meal_dishes(id, family_id) ON DELETE CASCADE
    )''')
    op.execute('ALTER TABLE meal_photos ENABLE ROW LEVEL SECURITY')
    op.execute('ALTER TABLE meal_photos FORCE ROW LEVEL SECURITY')
    op.execute("CREATE POLICY meal_photo_family ON meal_photos USING (family_id = NULLIF(current_setting('app.family_id',true),'')::uuid)")


def downgrade():
    op.drop_table('meal_photos')
