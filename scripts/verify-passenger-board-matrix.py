"""Exercise the renderer's actual pure UTF-8/paging functions with standalone Luau."""
from pathlib import Path
import json
import subprocess
import sys
import tempfile
import unicodedata

root = Path(__file__).resolve().parents[1]
source = (root / 'roblox/StarterPlayer/StarterPlayerScripts/JopPassengerBoardController.client.lua').read_text()
metrics = json.loads((root / 'roblox/assets/passenger-boards/pragotron-glyphs.json').read_text())
assert metrics['matrixRows'] == 12
alphabet = 'AÁÄBCČDĎEÉFGHCHIÍJKLĹĽMNŇOÓÔPQRŔSŠTŤUÚVWXYÝZŽ'
for character in alphabet + alphabet.lower() + '0123456789':
    assert character in metrics['glyphs'], character
prefix = source[source.index('local matrixRows,'):source.index('local textStates =')]
pure = source[source.index('local function matrixCapacity'):source.index('local function matrixPage(')]
checks = '''
local function check(value, capacity)
 local pages = matrixPages(normalizeText(value), capacity)
 for _, page in ipairs(pages) do assert(textColumns(page) <= capacity, page) end
 assert(table.concat(pages):gsub(" ", "") == normalizeText(value):gsub(" ", ""), value)
 return pages
end
assert(#check("12:10", 28) == 1)
assert(#check("ZSSK", 28) == 1)
assert(#check("Nové Zámky", 59) == 1)
assert(#check("Bratislava hlavná stanica", 59) > 1)
assert(#check("Ľubochňa", 14) > 1)
'''
for char in alphabet + alphabet.lower():
    checks += f'assert(normalizeText({json.dumps(unicodedata.normalize("NFD", char), ensure_ascii=False)}) == {json.dumps(char, ensure_ascii=False)})\n'
checks += 'check('+json.dumps(alphabet + alphabet.lower(),ensure_ascii=False)+', 30)\nprint("PASS: Slovak alphabet, decomposed accents, UTF-8 paging and fixed section capacities")\n'
with tempfile.TemporaryDirectory(prefix='jop-matrix-') as tmp:
    path = Path(tmp) / 'matrix.luau'
    path.write_text('local expressFont = \"italic\"\n' + prefix + pure + checks)
    subprocess.run([sys.argv[1] if len(sys.argv) > 1 else 'luau', str(path)], check=True)
