"""Import the packaged image originals without network access."""
import base64
import hashlib
import json
from pathlib import Path

import sqlalchemy as sa
from alembic import op

revision = '0047_meal_images'
down_revision = '0046_meal_photos'
branch_labels = depends_on = None


def upgrade():
    op.execute('ALTER TABLE meal_dishes ADD COLUMN recipe_id text')
    op.execute('CREATE TABLE meal_system_images (filename text PRIMARY KEY, image bytea NOT NULL)')
    source = Path(__file__).resolve().parents[2] / 'app/services/meal_images_0047.json'
    for name, record in json.loads(source.read_bytes()).items():
        data = base64.b64decode(record['bytes'], validate=True)
        if hashlib.sha256(data).hexdigest() != record['sha256']:
            raise ValueError(f'Unexpected image content: {name}')
        op.get_bind().execute(sa.text('INSERT INTO meal_system_images VALUES (:name,:data)'),
                              {'name': name, 'data': data})


def downgrade():
    op.drop_table('meal_system_images')
    op.drop_column('meal_dishes', 'recipe_id')
