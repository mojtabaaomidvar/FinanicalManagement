import base64
import io
import uuid

from PIL import Image
from sqlalchemy import text

from app.core.errors import AppError
from app.services.meals import _get_dish
from app.services.storage import decode_data_url


def prepare(image):
    blob = decode_data_url(image, 786432)
    try:
        with Image.open(io.BytesIO(blob.data), formats=['JPEG']) as src:
            if max(src.size) > 1600:
                raise ValueError
            picture = src.convert('RGB')
            picture.info.clear()
            picture.thumbnail((1200, 1200))
            output = io.BytesIO()
            picture.save(output, 'JPEG', quality=83, optimize=True)
    except (OSError, ValueError, Image.DecompressionBombError) as exc:
        raise AppError('INVALID_IMAGE', 'عکس غذا معتبر نیست.', 422) from exc
    if output.tell() > 524288:
        raise AppError('IMAGE_TOO_LARGE', 'عکس کوچک‌تری انتخاب کنید.', 422)
    return output.getvalue()


def inventory(db, actor):
    rows = db.execute(text('SELECT food,revision FROM meal_photos WHERE family_id=:family'),
                      dict(family=actor.family_id))
    return {key: str(revision) for key, revision in rows}


def read(db, actor, food):
    row = db.execute(text('SELECT owner_id,revision,image FROM meal_photos WHERE family_id=:family AND food=:food'),
                     dict(family=actor.family_id, food=food)).first()
    if not row:
        return None
    return dict(revision=str(row.revision), mine=row.owner_id == actor.id,
                image='data:image/jpeg;base64,' + base64.b64encode(row.image).decode())


def change(db, actor, food, revision, image=None):
    values = dict(family=actor.family_id, food=food, owner=actor.id, revision=uuid.uuid4())
    if image is not None:
        values['image'] = prepare(image)
    dish_id = None if food.startswith('recipe_') else uuid.UUID(food)
    if dish_id:
        _get_dish(db, actor, dish_id, lock=True)
    row = db.execute(text('SELECT owner_id,revision FROM meal_photos WHERE family_id=:family AND food=:food FOR UPDATE'), values).first()
    if row and row.owner_id != actor.id:
        raise AppError('MEAL_FORBIDDEN', 'فقط فرستنده می‌تواند عکس را تغییر دهد.', 403)
    conflict = AppError('SYNC_CONFLICT', 'عکس تغییر کرده است. دوباره بررسی کنید.', 409)
    if (row.revision if row else None) != revision:
        raise conflict
    if image is None:
        db.execute(text('DELETE FROM meal_photos WHERE family_id=:family AND food=:food AND owner_id=:owner'), values)
    elif row:
        db.execute(text('UPDATE meal_photos SET image=:image,revision=:revision WHERE family_id=:family AND food=:food AND owner_id=:owner'), values)
    else:
        if not dish_id:
            from app.services.meal_photo_catalog import RECIPES
            if food not in RECIPES:
                raise AppError('NOT_FOUND', 'غذا یافت نشد.', 404)
        values['dish'] = dish_id
        inserted = db.scalar(text('''INSERT INTO meal_photos(family_id,food,owner_id,dish_id,revision,image)
            VALUES (:family,:food,:owner,:dish,:revision,:image) ON CONFLICT DO NOTHING RETURNING revision'''), values)
        if not inserted:
            raise conflict
    result = read(db, actor, food)
    db.commit()
    return result
