# Coarse passenger-board matrix

The game reconstructs the older coarse display style. It is not a recovered
manufacturer font ROM or a claim that every historical board had this resolution.
Each train-information band uses 12 physical lamp rows. Five-train boards have
five separated bands. Column capacities derive from the authored section sizes
and a shared pitch; the earlier approximate 144-column photo count is not forced
onto differently proportioned models. Big-board sections share one column origin.
Static headings, station names, track markings and clock appearance are preserved.

`bitmap-patterns.txt` contains explicitly authored base character rows.
`generate-glyph-atlas.py` adds Slovak/Czech diacritics in reserved matrix rows,
regular/bold/italic patterns, and validates every glyph fits. All Slovak letters
(including ä, ô, ĺ, ľ and ŕ), upper/lower case, digits and ordinary timetable
punctuation are included: 123 codepoints, three styles. Ch, dz and dž render as
character sequences. UTF-8 is decoded by codepoint; common decomposed accents
are composed before layout. Unknown characters display a question mark.

Runtime image assets (white artwork, tinted #E4D70CFF):

- Round lamps: `rbxassetid://136460140753043`.
- Matching filled silhouette: `rbxassetid://98193815321687`.
- Tiled unlit lamp: `rbxassetid://114976165959980`.

Glyph atlases are 960×1008, below 1024 on both axes to avoid upload downscaling.
Tiles are 48×48 (12×12 lamp cells); each cell is four texture pixels wide.
One ImageLabel per non-space character and one tiled background per field avoid
per-lamp GUI instances or 3D lights. Stable fields do not rebuild. Transitions
keep at most two character layers and overlap in five 65 ms brightness steps.

Lamp spacing does not depend on word length. Long names page at word boundaries;
an oversized individual word splits only at UTF-8 boundaries. Destinations page
every three seconds; via pages advance every 1.5 seconds, with every page of a
station shown before advancing to the next station. Time and ZSSK fit intact.

When projected lamp pitch falls below 2.5 screen pixels the renderer uses the
matching filled silhouette with normal filtering. It never uses nearest-neighbour
sampling on distant lamps, which could drop entire rows. Faint unlit lamps hide
below 1.8 screen pixels. Camera sampling reuses glyphs and reacts to significant
camera movement, FOV/viewport changes and the shared half-second presentation
loop. Before the matrix becomes hard to read, at a projected lamp pitch below
3.6 screen pixels, the same field switches to a native `TextLabel`. This keeps
the old/new five-step overlap transition and section geometry while using
Roblox's sharper text renderer at normal viewing distance. RGB and transition
opacity are independent of distance. Train SurfaceGuis ignore world lighting and
retain normal occlusion and authored distance limits.

Regenerate and verify:

```sh
python3 roblox/assets/passenger-boards/generate-glyph-atlas.py
python3 scripts/verify-passenger-board-matrix.py /path/to/luau
```

After changing glyph order/advances, update the matching renderer tables and
upload new images with the Studio image tool. The destination place needs no
HTTP image host, external font, EditableImage access or per-dot instances.
