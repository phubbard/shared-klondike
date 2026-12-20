"""Generate the PWA icons procedurally (no art assets). python3 scripts/make-icons.py"""
from PIL import Image, ImageDraw, ImageFont
import os

OUT = os.path.join(os.path.dirname(__file__), '..', 'public')
BG = (11, 13, 16)
FACE = (248, 246, 240)
RED = (192, 38, 45)
BLACK = (21, 23, 28)

def card(size, maskable=False):
    img = Image.new('RGBA', (size, size), BG + (255,))
    d = ImageDraw.Draw(img)
    pad = size * (0.22 if maskable else 0.12)
    w = size - 2 * pad
    h = w * 1.4
    if h > size - 2 * pad:
        h = size - 2 * pad
        w = h / 1.4
    x0 = (size - w) / 2
    y0 = (size - h) / 2
    r = w * 0.09
    d.rounded_rectangle([x0 + w * 0.08, y0 + h * 0.06, x0 + w * 1.08, y0 + h * 1.06], radius=r, fill=(42, 78, 138, 255))
    d.rounded_rectangle([x0, y0, x0 + w, y0 + h], radius=r, fill=FACE + (255,), outline=(0, 0, 0, 90), width=max(1, size // 128))
    try:
        font = ImageFont.truetype('/System/Library/Fonts/Supplemental/Arial Unicode.ttf', int(w * 0.62))
        small = ImageFont.truetype('/System/Library/Fonts/Supplemental/Arial Bold.ttf', int(w * 0.26))
    except OSError:
        font = ImageFont.load_default()
        small = font
    d.text((x0 + w * 0.5, y0 + h * 0.55), '♠', font=font, fill=BLACK + (255,), anchor='mm')
    d.text((x0 + w * 0.1, y0 + h * 0.06), 'A', font=small, fill=BLACK + (255,), anchor='la')
    return img

for name, size, mask in [('icon-192-v1.png', 192, False), ('icon-512-v1.png', 512, False), ('icon-512-maskable-v1.png', 512, True), ('apple-touch-icon-v1.png', 180, False), ('favicon-32-v1.png', 32, False)]:
    card(size, mask).convert('RGB' if not name.startswith('icon') else 'RGBA').save(os.path.join(OUT, name))
    print('wrote', name)
