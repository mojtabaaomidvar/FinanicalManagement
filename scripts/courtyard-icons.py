"""Run after node scripts/render-courtyard.mjs, with Pillow installed."""
from pathlib import Path
from PIL import Image, ImageDraw

mark = Image.open('.local-test/courtyard.png').convert('RGBA')
background = '#fffaf0'

def icon(size, ratio, fill=background):
    w, h = size
    side = round(min(size) * ratio)
    image = Image.new('RGBA', size, fill)
    image.alpha_composite(mark.resize((side, side), Image.Resampling.LANCZOS), ((w-side)//2, (h-side)//2))
    return image

mark.resize((512,512), Image.Resampling.LANCZOS).save('public/khaneyar-mark.png')
for name, side, ratio in [('icon-192',192,.84), ('icon-512',512,.84), ('icon-maskable-512',512,.74)]:
    icon((side,side),ratio).save(f'public/icons/{name}.png')

res = Path('android/app/src/main/res')
for file in res.glob('mipmap-*/ic_launcher*.png'):
    with Image.open(file) as old:
        size = old.size
    if file.stem.endswith('foreground'):
        image = icon(size,.58,(0,0,0,0))
    else:
        image = icon(size,.8)
        if file.stem.endswith('round'):
            mask = Image.new('L',size)
            ImageDraw.Draw(mask).ellipse((0,0,size[0]-1,size[1]-1),fill=255)
            image.putalpha(mask)
    image.save(file)
for file in res.glob('drawable*/splash.png'):
    with Image.open(file) as old:
        size = old.size
    icon(size,.33).convert('RGB').save(file)

brand = Path('site/assets/brand')
brand.mkdir(exist_ok=True)
for name in ['mark','mark-inverse']:
    mark.save(brand / (name+'.png'))
icon((192,192),.84).save(brand/'app-icon.png')
mark.resize((64,64),Image.Resampling.LANCZOS).save(brand/'favicon.png')
mark.save(brand/'favicon.ico',sizes=[(16,16),(32,32),(48,48),(64,64)])
