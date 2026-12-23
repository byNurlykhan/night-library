"""Логотиптен барлық белгішелерді жасайды: python scripts/make-icons.py (Pillow мен numpy керек).
Бастапқы сурет: design/logo-source.png. Белгіше ауысса, sw.js ішіндегі VERSION мәнін де өзгертіңіз."""
from pathlib import Path
import re
import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
ICONS = ROOT / 'frontend' / 'icons'
V = '?v=2'   # логотип ауысқанда санын өсіріңіз: телефон мен мессенджер ескі суретті ұстап қалмайды
NAVY, CREAM = (13, 21, 54), (248, 234, 207)
src = Image.open(ROOT / 'design' / 'logo-source.png').convert('RGB')

# Қызыл арна фонда ~13, кілегей мен алтын түсте ~246: сол бойынша фон таза бөлінеді
alpha = src.getchannel('R').point(lambda r: max(0, min(255, round((r - 30) * 255 / 195))))
# Жиектегі көк реңкті шегереміз: сызық алтын болса алтын, қағаз болса кілегей күйінде қалады
px, a = np.asarray(src, dtype=float), np.asarray(alpha, dtype=float)[..., None] / 255
rgb = np.where(a > .05, (px - (1 - a) * np.array(NAVY)) / np.maximum(a, .05), np.array(CREAM))
art = Image.fromarray(rgb.clip(0, 255).round().astype('uint8'), 'RGB')
art.putalpha(alpha)
box = alpha.point(lambda a: 255 if a > 128 else 0).getbbox()
art = art.crop(box)

def fit(height):
    return art.resize((round(art.width * height / art.height), height), Image.LANCZOS)

def tile(w, h, logo_h):
    im = Image.new('RGB', (w, h), NAVY)
    a = fit(round(logo_h))
    im.paste(a, ((w - a.width) // 2, (h - a.height) // 2), a)
    return im

def save(im, path, colors=None):
    if colors: im = im.quantize(colors, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.NONE)
    im.save(path, optimize=True)

art.save(ROOT / 'design' / 'logo-transparent.png', optimize=True)
save(tile(1024, 1024, 778), ROOT / 'design' / 'logo-1024.png')
for s in (32, 48): save(tile(s, s, s * .84), ICONS / f'logo-{s}.png')
for s in (180, 192, 512): save(tile(s, s, s * .74), ICONS / f'logo-{s}.png')
save(tile(512, 512, 512 * .60), ICONS / 'logo-maskable-512.png')        # Android дөңгелек қиса да шетіне тимейді
save(fit(420), ICONS / 'logo-mark.png')                                  # ашылу экраны
save(tile(1200, 630, 470), ICONS / 'share.png')                          # сілтеме суреті
# Android күй жолағындағы белгіше: тек ақ пішін
b = Image.new('RGBA', (96, 96), (255, 255, 255, 0)); m = fit(80).getchannel('A')
b.paste(Image.new('RGBA', m.size, (255, 255, 255, 255)), ((96 - m.width) // 2, 8), m); b.save(ICONS / 'badge.png', optimize=True)

# iPhone/iPad ашылу экрандары: ені, биіктігі, тығыздығы
DEVICES = [(320, 568, 2), (375, 667, 2), (414, 736, 3), (375, 812, 3), (414, 896, 2), (414, 896, 3), (390, 844, 3), (428, 926, 3),
           (393, 852, 3), (430, 932, 3), (402, 874, 3), (420, 912, 3), (440, 956, 3),
           (768, 1024, 2), (810, 1080, 2), (820, 1180, 2), (834, 1194, 2), (1024, 1366, 2)]
links = []
for w, h, d in DEVICES:
    name = f'{w * d}x{h * d}.png'
    save(tile(w * d, h * d, 170 * d), ICONS / 'splash' / name, 64)
    links.append(f'  <link rel="apple-touch-startup-image" href="icons/splash/{name}{V}" media="(device-width: {w}px) and (device-height: {h}px) and (-webkit-device-pixel-ratio: {d}) and (orientation: portrait)">')
page = ROOT / 'frontend' / 'index.html'
html = page.read_text(encoding='utf-8')
html = re.sub(r'(<!-- splash:start -->).*?(\s*<!-- splash:end -->)', lambda m: m[1] + '\n' + '\n'.join(links) + '\n  <!-- splash:end -->', html, flags=re.S)
html = re.sub(r'(icons/(?:logo-(?:32|48|180)|share)\.png)(?:\?v=\d+)?', lambda m: m[1] + V, html)
page.write_text(html, encoding='utf-8', newline='\n')
man = ROOT / 'frontend' / 'manifest.json'
man.write_text(re.sub(r'(icons/logo-[\w-]+\.png)(?:\?v=\d+)?', lambda m: m[1] + V, man.read_text(encoding='utf-8')), encoding='utf-8', newline='\n')
print('logo', art.size, 'ok')
