# Passenger-board text rendering

The active client renderer uses native Roblox RobotoMono TextLabels at every
viewing distance. It creates no dot glyphs or unlit lamp grids and has no
camera-dependent rendering threshold. The five-step text transition, yellow
colour, category underline, timetable paging and authored fixed fields remain.

The bitmap assets and generator in this directory are retained as historical
artwork; the active renderer does not load them. Glyph width metadata still
provides the established paging capacities.
