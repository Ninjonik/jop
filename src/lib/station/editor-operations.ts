import {
  createId,
  createPieceRecord,
  getConnectionPieceId,
  parseCellRef,
  type GridCellRef,
  type StationLayout,
} from './layout';
import type { StateGroupRegistry, TileCatalog } from './tile-types';

export type Cell = [number, number];
export function selectedEditorPieces(layout: StationLayout, cells: Cell[]) {
  return [...new Set(cells.map(([x, y]) => parseCellRef(layout.map[y]?.[x] ?? '').pieceId))].filter(
    (id) => layout.pieces[id] && layout.pieces[id].type !== 'filler',
  );
}
export function wholeEditorSelection(layout: StationLayout, cells: Cell[]): Cell[] {
  const ids = new Set(cells.map(([x, y]) => parseCellRef(layout.map[y]?.[x] ?? '').pieceId));
  return layout.map.flatMap((row, y) =>
    row.flatMap((ref, x) => (ids.has(parseCellRef(ref).pieceId) ? [[x, y] as Cell] : [])),
  );
}
function locations(layout: StationLayout, ids: string[]) {
  const selected = new Set(ids);
  return layout.map.flatMap((row, y) =>
    row.flatMap((ref, x) => (selected.has(parseCellRef(ref).pieceId) ? [{ x, y, ref }] : [])),
  );
}
export function canMoveEditorPieces(layout: StationLayout, ids: string[], dx: number, dy: number) {
  if (!Number.isInteger(dx) || !Number.isInteger(dy)) return false;
  const selected = new Set(ids);
  return locations(layout, ids).every(({ x, y }) => {
    const ref = layout.map[y + dy]?.[x + dx];
    if (!ref) return false;
    const id = parseCellRef(ref).pieceId;
    return selected.has(id) || layout.pieces[id]?.type === 'filler';
  });
}
/** A move changes map positions only: every authored record and link retains its identity. */
export function moveEditorPieces(
  layout: StationLayout,
  ids: string[],
  dx: number,
  dy: number,
  tiles: TileCatalog,
  groups: StateGroupRegistry,
): StationLayout {
  if ((!dx && !dy) || !ids.length) return layout;
  if (!canMoveEditorPieces(layout, ids, dx, dy))
    throw new Error('Výber sa nezmestí alebo prekrýva iný prvok.');
  const cells = locations(layout, ids),
    map = layout.map.map((row) => [...row]),
    pieces = { ...layout.pieces };
  const destinations = new Set(cells.map((c) => `${c.x + dx},${c.y + dy}`));
  for (const { x, y } of cells)
    if (!destinations.has(`${x},${y}`)) {
      let id = createId();
      while (pieces[id]) id = createId();
      pieces[id] = createPieceRecord('filler', tiles.filler, groups);
      map[y][x] = `${id}.0`;
    }
  for (const { x, y, ref } of cells) {
    const previous = parseCellRef(layout.map[y + dy][x + dx]).pieceId;
    if (pieces[previous]?.type === 'filler') delete pieces[previous];
    map[y + dy][x + dx] = ref;
  }
  return { ...layout, map, pieces };
}
export type EditorClipboard = {
  cells: { x: number; y: number; ref: GridCellRef }[];
  pieces: StationLayout['pieces'];
  connections: StationLayout['connections'];
};
export function copyEditorPieces(layout: StationLayout, ids: string[]): EditorClipboard | null {
  const cells = locations(layout, ids);
  if (!cells.length) return null;
  const x = Math.min(...cells.map((c) => c.x)),
    y = Math.min(...cells.map((c) => c.y)),
    selected = new Set(ids);
  return structuredClone({
    cells: cells.map((c) => ({ ...c, x: c.x - x, y: c.y - y })),
    pieces: Object.fromEntries(ids.map((id) => [id, layout.pieces[id]])),
    connections: Object.fromEntries(
      Object.entries(layout.connections).filter(
        ([a, b]) => selected.has(getConnectionPieceId(a)) && selected.has(getConnectionPieceId(b)),
      ),
    ),
  });
}
export function pasteEditorPieces(
  layout: StationLayout,
  clipboard: EditorClipboard,
  x: number,
  y: number,
) {
  for (const cell of clipboard.cells) {
    const ref = layout.map[y + cell.y]?.[x + cell.x];
    if (!ref || layout.pieces[parseCellRef(ref).pieceId]?.type !== 'filler')
      throw new Error('Výber sa nezmestí alebo prekrýva iný prvok.');
  }
  const pieces = { ...layout.pieces },
    map = layout.map.map((row) => [...row]),
    connections = { ...layout.connections },
    ids: Record<string, string> = {};
  for (const old of Object.keys(clipboard.pieces)) {
    let id = createId();
    while (pieces[id] || Object.values(ids).includes(id)) id = createId();
    ids[old] = id;
  }
  for (const [old, piece] of Object.entries(clipboard.pieces)) {
    const next = structuredClone(piece);
    if (next.lineblockDetection)
      next.lineblockDetection = {
        linePieceIds: next.lineblockDetection.linePieceIds.flatMap((id) =>
          ids[id] ? [ids[id]] : [],
        ),
        arrivalPieceIds: next.lineblockDetection.arrivalPieceIds.flatMap((id) =>
          ids[id] ? [ids[id]] : [],
        ),
      };
    if (next.ah?.entrySignalPieceId) {
      const target = ids[next.ah.entrySignalPieceId];
      if (target) next.ah.entrySignalPieceId = target;
      else delete next.ah.entrySignalPieceId;
    }
    pieces[ids[old]] = next;
  }
  for (const c of clipboard.cells) {
    delete pieces[parseCellRef(map[y + c.y][x + c.x]).pieceId];
    const ref = parseCellRef(c.ref);
    map[y + c.y][x + c.x] = `${ids[ref.pieceId]}.${ref.part}`;
  }
  const remap = (key: string) =>
    key
      .split(':')
      .map((part) => ids[part] ?? part)
      .join(':');
  for (const [a, b] of Object.entries(clipboard.connections)) connections[remap(a)] = remap(b);
  return {
    layout: { ...layout, map, pieces, connections },
    cells: clipboard.cells.map((c) => [c.x + x, c.y + y] as Cell),
  };
}
export function deleteEditorPieces(
  layout: StationLayout,
  ids: string[],
  tiles: TileCatalog,
  groups: StateGroupRegistry,
): StationLayout {
  if (!ids.length) return layout;
  const removed = new Set(ids),
    pieces = { ...layout.pieces },
    map = layout.map.map((row) => [...row]);
  for (const { x, y } of locations(layout, ids)) {
    let id = createId();
    while (pieces[id]) id = createId();
    pieces[id] = createPieceRecord('filler', tiles.filler, groups);
    map[y][x] = `${id}.0`;
  }
  for (const id of ids) delete pieces[id];
  for (const [id, p] of Object.entries(pieces)) {
    if (p.lineblockDetection)
      pieces[id] = {
        ...pieces[id],
        lineblockDetection: {
          linePieceIds: p.lineblockDetection.linePieceIds.filter((x) => !removed.has(x)),
          arrivalPieceIds: p.lineblockDetection.arrivalPieceIds.filter((x) => !removed.has(x)),
        },
      };
    if (p.ah?.entrySignalPieceId && removed.has(p.ah.entrySignalPieceId)) {
      const ah = { ...p.ah };
      delete ah.entrySignalPieceId;
      pieces[id] = { ...pieces[id], ah };
    }
  }
  return {
    ...layout,
    map,
    pieces,
    connections: Object.fromEntries(
      Object.entries(layout.connections).filter(
        ([a, b]) =>
          !a.split(':').some((id) => removed.has(id)) &&
          !b.split(':').some((id) => removed.has(id)),
      ),
    ),
  };
}
export function editorLayoutIssues(layout: StationLayout) {
  const issues: { pieceId: string; message: string }[] = [];
  for (const [from, to] of Object.entries(layout.connections)) {
    const id = getConnectionPieceId(from),
      target = getConnectionPieceId(to);
    if (!layout.pieces[id] || !layout.pieces[target] || layout.connections[to] !== from)
      issues.push({
        pieceId: layout.pieces[id] ? id : target,
        message: 'Neplatné alebo neúplné prepojenie.',
      });
  }
  for (const [id, p] of Object.entries(layout.pieces)) {
    const refs = [
      ...(p.lineblockDetection?.linePieceIds ?? []),
      ...(p.lineblockDetection?.arrivalPieceIds ?? []),
      ...(p.ah?.entrySignalPieceId ? [p.ah.entrySignalPieceId] : []),
    ];
    if (refs.some((ref) => !layout.pieces[ref]))
      issues.push({ pieceId: id, message: 'Odkaz na odstránený prvok.' });
  }
  return issues;
}

/** Validate imported/recovered grids before replacing the open draft. No changes are made. */
export function assertEditorGrid(layout: StationLayout, tiles: TileCatalog) {
  if (
    layout.width * layout.height > 1000000 ||
    layout.map.length !== layout.height ||
    layout.map.some((row) => row.length !== layout.width)
  )
    throw new Error('Neplatné rozmery alebo obsah plánu.');
  for (const row of layout.map)
    for (const ref of row) {
      const { pieceId, part } = parseCellRef(ref),
        piece = layout.pieces[pieceId];
      if (
        !piece ||
        !tiles[piece.type] ||
        !Number.isInteger(part) ||
        part < 0 ||
        part >= tiles[piece.type].usedSpace.length
      )
        throw new Error('Neplatné rozmery alebo obsah plánu.');
    }
}
