import io
import base64
from PIL import Image
from tests.conftest import API, add_active_member
from tests.test_meals import create_dish
from pathlib import Path
from sqlalchemy import text


def test_system_image_bytes(raw_sql):
    public = Path(__file__).resolve().parents[2] / 'src/features/meals/ui'
    originals = {p.name: p.read_bytes() for p in public.iterdir() if p.suffix in ('.webp', '.jpg')}
    assert len(originals) >= 28
    assert dict(raw_sql.execute(text('SELECT filename,image FROM meal_system_images')).all()) == originals


def test_recipe_survives_rename(client, home_a):
    from tests.test_meals import edit_dish
    recipe = 'recipe_6efc9f2a8bfb9e14a1f4'
    dish = create_dish(client, home_a, recipe_id=recipe)
    assert edit_dish(client, home_a, dish, title='غذای جدید').json()['recipe_id'] == recipe


def test_private_pictures(client, home_a, home_b):
    other = add_active_member(client, home_a, 'عضو')
    buf = io.BytesIO()
    Image.new('RGB', (16, 16), 'red').save(buf, 'JPEG')
    body = {'image': 'data:image/jpeg;base64,' + base64.b64encode(buf.getvalue()).decode()}
    dish = create_dish(client, home_a)
    for key in ['recipe_6efc9f2a8bfb9e14a1f4', dish['id']]:
        url = f'{API}/meals/photos/{key}'
        assert client.post(url, headers=home_a.h, json={'image':'data:image/jpeg;base64,YQ=='}).status_code == 422
        saved = client.post(url, headers=home_a.h, json=body)
        assert saved.status_code == 200, saved.text
        assert saved.json()['mine']
        rev = saved.json()['revision']
        assert client.get(f'{API}/meals/photos', headers=other.h).json() == {key: rev}
        assert client.get(f'{API}/meals/photos', headers=home_b.h).json() == {}
        shared = client.get(url, headers=other.h)
        assert shared.json()['image'] == saved.json()['image'] and not shared.json()['mine']
        assert 'no-store' in shared.headers['cache-control']
        assert client.get(url, headers=home_b.h).json() is None
        assert client.delete(url, headers=home_b.h, params={'revision':rev}).status_code in (404,409)
        assert client.post(url, headers=other.h, json={**body,'revision':rev}).status_code == 403
        assert client.delete(url, headers=other.h, params={'revision':rev}).status_code == 403
        changed = client.post(url, headers=home_a.h, json={**body,'revision':rev}).json()
        assert changed['revision'] != rev
        assert client.delete(url, headers=home_a.h, params={'revision':rev}).status_code == 409
        assert client.delete(url, headers=home_a.h, params={'revision':changed['revision']}).status_code == 204
        assert client.get(url, headers=home_a.h).json() is None
