"""Build authored coarse bitmap lettering on a fixed 12-row lamp matrix.

These are a reconstruction for the game, not recovered manufacturer font ROMs.
Source rows and added diacritics are explicit; no outline-font rasterization.
"""
from pathlib import Path
from PIL import Image, ImageDraw
import json
import math
import unicodedata

FOLDER = Path(__file__).resolve().parent
CHARACTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789abcdefghijklmnopqrstuvwxyz :.,-–—/?!()+%&\'"=°ÁÄČĎÉÍĹĽŇÓÔÖŔŘŠŤÚŮÜÝŽáäčďéíĺľňóôöŕřšťúůüýž'
COLUMNS, CELL, PITCH = 20, 12, 4
STYLE_ROWS = math.ceil(len(CHARACTERS) / COLUMNS)
patterns = dict(line.split(' ', 1) for line in (FOLDER / 'bitmap-patterns.txt').read_text().splitlines())
patterns[' '] = '000/000/000/000/000/000/000'
patterns['–'] = patterns['—'] = patterns['-']
accents = {'\u0301': [(2, 0), (1, 1)], '\u0308': [(0, 1), (2, 1)],
           '\u030c': [(0, 0), (2, 0), (1, 1)], '\u0302': [(1, 0), (0, 1), (2, 1)],
           '\u030a': [(1, 0), (0, 1), (2, 1), (1, 2)]}
size = (COLUMNS * CELL * PITCH, STYLE_ROWS * CELL * PITCH * 3)
dotted = Image.new('RGBA', size, (0, 0, 0, 0))
filled = Image.new('RGBA', size, (0, 0, 0, 0))
dot_draw, fill_draw = ImageDraw.Draw(dotted), ImageDraw.Draw(filled)
metrics = {}
bitmaps = {}
for index, character in enumerate(CHARACTERS):
    decomposed = unicodedata.normalize('NFD', character)
    base, accent = decomposed[0], decomposed[1:]
    rows = patterns[base].split('/')
    base_width = len(rows[0])
    # Descenders occupy the reserved bottom two rows.
    baseline_offset = 5 if base in 'gjpqy' else 3
    cells = {(x, y + baseline_offset) for y, row in enumerate(rows) for x, bit in enumerate(row) if bit == '1'}
    if accent:
        assert accent in accents, character
        if character in 'ĎĽŤďľť':
            cells.update({(base_width, 2), (base_width, 3)})
            base_width += 1
        else:
            # Keep lowercase i's acute distinct from its usual dot.
            if base == 'i': cells.discard((0, 3))
            offset = max(0, (base_width - 3) // 2)
            if base_width < 3:
                cells = {(x + 1, y) for x, y in cells}
                base_width = 3
            accent_top = max(0, min(y for _, y in cells) - 2 - max(y for _, y in accents[accent]))
            cells.update((x + offset, y + accent_top) for x, y in accents[accent])
    styles = []
    for style in range(3):
        pattern = set(cells)
        if style == 1:
            # A second lamp in broad vertical strokes gives destinations a heavier face.
            pattern |= {(x + 1, y) for x, y in cells if y >= 3 and x + 1 < base_width and (x, y - 1) in cells and (x, y + 1) in cells}
        if style == 2:
            pattern = {(x + (2 if y < 5 else 1 if y < 8 else 0), y) for x, y in cells}
        assert all(0 <= x < CELL and 0 <= y < CELL for x, y in pattern), character
        styles.append(pattern)
        ox = index % COLUMNS * CELL * PITCH
        oy = (index // COLUMNS + style * STYLE_ROWS) * CELL * PITCH
        for x, y in pattern:
            px, py = ox + x * PITCH, oy + y * PITCH
            dot_draw.ellipse((px, py, px + PITCH - 1, py + PITCH - 1), fill='white')
            fill_draw.rectangle((px, py, px + PITCH - 1, py + PITCH - 1), fill='white')
    # Upright letters share advances; italic categories get two reserved slant columns.
    metrics[character] = {'index': index, 'width': base_width + 1, 'italicWidth': base_width + 3}
    bitmaps[character] = styles
for character in CHARACTERS:
    decomposed = unicodedata.normalize('NFD', character)
    if len(decomposed) > 1:
        assert all(bitmaps[character][style] != bitmaps[decomposed[0]][style] for style in range(3)), character
lamp = Image.new('RGBA', (PITCH, PITCH), (0, 0, 0, 0))
ImageDraw.Draw(lamp).ellipse((0, 0, PITCH - 1, PITCH - 1), fill='white')
lamp.save(FOLDER / 'pragotron-unlit-lamp.png')
dotted.save(FOLDER / 'pragotron-glyphs.png')
filled.save(FOLDER / 'pragotron-glyphs-filled.png')
(FOLDER / 'pragotron-glyphs.json').write_text(json.dumps({
    'columns': COLUMNS, 'tileWidth': CELL * PITCH, 'tileHeight': CELL * PITCH,
    'matrixRows': CELL, 'lampPitch': PITCH, 'styleRows': STYLE_ROWS, 'glyphs': metrics,
}, ensure_ascii=False, indent=2))
print(f'Validated {len(CHARACTERS)} glyphs × 3 styles on 12 rows, atlas {size}')
