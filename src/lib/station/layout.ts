import { getDefaultTextValues, getInitialGroupSelections } from './tile-state';
import type {
  GroupSelection,
  PieceOrientation,
  StateGroupRegistry,
  TileCatalog,
  TileData,
} from './tile-types';

export const FILLER_TILE_KEY = 'filler';

const SWITCH_TILE_KEYS = new Set([
  'crossoverSwitchNoOcp',
  'crossoverSwitch',
  'extendedSwitchNoOcp',
  'extendedSwitch',
  'singleExtendedSwitchNoOcp',
  'singleExtendedSwitch',
  'singleMegaSwitchNoOcp',
  'singleMegaSwitch',
  'singleSwitchNoOcp',
  'singleSwitch',
]);

const SWITCH_BUTTON_TILE_KEYS = new Set(['switchButton']);
const LINEBLOCK_TILE_KEYS = new Set(['lineblock', 'lineblockAhNoSig', 'lineblockAhSig']);
const AH_LINEBLOCK_TILE_KEYS = new Set(['lineblockAhNoSig', 'lineblockAhSig']);
const BLOCK_SIGNAL_TILE_KEYS = new Set(['blockSignal']);
const PREMAIN_SIGNAL_TILE_KEYS = new Set(['premainSignal', 'premainSignalNoOcp']);
const PRIVOLAVACIA_COUNTER_TILE_KEYS = new Set(['signButtonSealedCounter']);
const PRIVOLAVACIA_SIGNAL_TILE_KEYS = new Set([
  'entrySignal',
  'entrySignalNoOcp',
  'departureSignal',
  'departureSignalNoOcp',
  'blockSignal',
]);
const TRACK_CROSSING_TILE_KEYS = new Set(['trackCrossing', 'trackCrossingNoOcp']);

export function isTrackCrossingPieceType(tileKey: string) {
  return TRACK_CROSSING_TILE_KEYS.has(tileKey);
}

export function isTrackPieceType(tileKey: string) {
  return tileKey.startsWith('track') && !isTrackCrossingPieceType(tileKey);
}

export type GridCellRef = `${string}.${number}`;

export interface PieceRecord {
  type: string;
  rotation: 0 | 180;
  mirrored: boolean;
  /** Maximum speed through the diverging route; omitted remains the legacy 40 km/h. */
  switchSpeed?: 40 | 60 | 80 | 100;
  routeControlMode?: 'shunt' | 'train';
  /** Cestové uses the existing departure-symbol artwork and physical lamp contract. */
  signalRole?: 'departure' | 'route';
  signalAnnouncesNext?: boolean;
  signalBrakingDistance?: 'normal' | 'short' | 'repeated';
  /** Optional authoring metadata; never controls railway movement. */
  trackLabel?: string;
  /** Explicit detector groups for this lineblock; absent preserves legacy geometry. */
  lineblockDetection?: { linePieceIds: string[]; arrivalPieceIds: string[] };
  ah?: import('./automatic-block').AhConfiguration;
  /** Unspecified keeps legacy reservation-based operation on older boards. */
  crossingMode?: 'line' | 'station' | 'disabled';
  levelCrossingTimings?: {
    approachSeconds?: number;
    warningSeconds?: number;
    lowerSeconds?: number;
    raiseSeconds?: number;
    whiteDelaySeconds?: number;
    bellContinuesAfterLowering?: boolean;
  };
  state: {
    groups: Record<string, GroupSelection>;
    texts: Record<string, string>;
  };
}

export interface StationLayout {
  width: number;
  height: number;
  pieces: Record<string, PieceRecord>;
  map: GridCellRef[][];
  connections: Record<string, string>;
}

export interface PlacementVariant {
  tileKey: string;
  orientation: PieceOrientation;
  usedSpace: [number, number][];
  partsByKey: Record<string, number>;
}

export type LayoutExpansionDirection = 'left' | 'right' | 'top' | 'bottom';

export function createId() {
  return Math.random().toString(36).slice(2, 12);
}

export function toCellKey(x: number, y: number) {
  return `${x},${y}`;
}

export function parseCellRef(value: string) {
  const lastDot = value.lastIndexOf('.');
  return {
    pieceId: value.slice(0, lastDot),
    part: Number(value.slice(lastDot + 1)),
  };
}

export function sortCells(cells: [number, number][]) {
  return [...cells].sort(([ax, ay], [bx, by]) => (ay - by === 0 ? ax - bx : ay - by));
}

export function getSelectionSignature(cells: [number, number][]) {
  const minX = Math.min(...cells.map(([x]) => x));
  const minY = Math.min(...cells.map(([, y]) => y));

  return sortCells(cells)
    .map(([x, y]) => `${x - minX},${y - minY}`)
    .join('|');
}

function getTransformedPoint(
  x: number,
  y: number,
  space: { x: number; y: number },
  orientation: PieceOrientation,
): [number, number] {
  let nextX = x;
  let nextY = y;

  if (orientation.mirrored) {
    nextX = space.x - 1 - nextX;
  }

  if (orientation.rotation === 180) {
    nextX = space.x - 1 - nextX;
    nextY = space.y - 1 - nextY;
  }

  return [nextX, nextY];
}

export function transformPoint(
  x: number,
  y: number,
  space: { x: number; y: number },
  orientation: PieceOrientation,
) {
  return getTransformedPoint(x, y, space, orientation);
}

function normalizeUsedSpace(points: [number, number][]) {
  const minX = Math.min(...points.map(([x]) => x));
  const minY = Math.min(...points.map(([, y]) => y));

  return points.map(([x, y]) => [x - minX, y - minY] as [number, number]);
}

export function buildPlacementVariants(tiles: TileCatalog) {
  const variants: PlacementVariant[] = [];
  const seen = new Set<string>();
  const orientations: PieceOrientation[] = [
    { rotation: 0, mirrored: false },
    { rotation: 180, mirrored: false },
    { rotation: 0, mirrored: true },
    { rotation: 180, mirrored: true },
  ];

  Object.entries(tiles).forEach(([tileKey, tile]) => {
    if (tileKey === 'blockSignal') return;
    (tile.orientations ?? orientations).forEach((orientation) => {
      const normalized = normalizeUsedSpace(
        tile.usedSpace.map(([x, y]) => getTransformedPoint(x, y, tile.space, orientation)),
      );
      const signature = sortCells(normalized)
        .map(([x, y]) => `${x},${y}`)
        .join('|');
      // Switch orientation changes traversal endpoints even when its occupied
      // cells have the same footprint (for example a 1×2 single switch).
      // Preserve every switch orientation for editor placement.
      const dedupeKey =
        SWITCH_TILE_KEYS.has(tileKey) || tile.orientations
          ? `${tileKey}:${orientation.rotation}:${orientation.mirrored}`
          : `${tileKey}:${signature}`;

      if (seen.has(dedupeKey)) {
        return;
      }

      seen.add(dedupeKey);

      variants.push({
        tileKey,
        orientation,
        usedSpace: normalized,
        partsByKey: Object.fromEntries(normalized.map(([x, y], index) => [toCellKey(x, y), index])),
      });
    });
  });

  return variants;
}

export function canPieceUseInPlaceOrientation(tile: TileData) {
  const orientations: PieceOrientation[] = [
    { rotation: 0, mirrored: false },
    { rotation: 180, mirrored: false },
    { rotation: 0, mirrored: true },
    { rotation: 180, mirrored: true },
  ];

  const signatures = new Set(
    (tile.orientations ?? orientations).map((orientation) =>
      sortCells(
        normalizeUsedSpace(
          tile.usedSpace.map(([x, y]) => getTransformedPoint(x, y, tile.space, orientation)),
        ),
      )
        .map(([x, y]) => `${x},${y}`)
        .join('|'),
    ),
  );

  return signatures.size === 1;
}

/** AH faceplates face the neighbouring station: left end mirrored, right end normal. */
export function getAhPanelOrientation(stationSide: 'left' | 'right'): PieceOrientation {
  return { rotation: 0, mirrored: stationSide === 'left' };
}

export function createPieceRecord(
  tileKey: string,
  tile: TileData,
  stateGroups: StateGroupRegistry,
): PieceRecord {
  return {
    type: tileKey,
    ...(tileKey === 'lineblockAhSig' || tileKey === 'lineblockAhNoSig'
      ? getAhPanelOrientation('left')
      : { rotation: 0 as const, mirrored: false }),
    state: {
      groups: getInitialGroupSelections(tile, stateGroups),
      texts: getDefaultTextValues(tile),
    },
  };
}

export function cloneStationLayout(layout: StationLayout): StationLayout {
  return {
    width: layout.width,
    height: layout.height,
    connections: { ...layout.connections },
    map: layout.map.map((row) => [...row]),
    pieces: Object.fromEntries(
      Object.entries(layout.pieces).map(([pieceId, piece]) => [
        pieceId,
        {
          ...piece,
          state: {
            groups: Object.fromEntries(
              Object.entries(piece.state.groups).map(([groupKey, selection]) => [
                groupKey,
                { ...selection },
              ]),
            ),
            texts: { ...piece.state.texts },
          },
        },
      ]),
    ),
  };
}

export function placePieceAt(
  layout: StationLayout,
  tileKey: string,
  anchorX: number,
  anchorY: number,
  tiles: TileCatalog,
  stateGroups: StateGroupRegistry,
  orientation?: PieceOrientation,
) {
  const tile = tiles[tileKey];
  orientation ??=
    tileKey === 'lineblockAhSig' || tileKey === 'lineblockAhNoSig'
      ? getAhPanelOrientation('left')
      : { rotation: 0, mirrored: false };
  const pieceId = createId();

  layout.pieces[pieceId] = {
    ...createPieceRecord(tileKey, tile, stateGroups),
    rotation: orientation.rotation,
    mirrored: orientation.mirrored,
  };

  const normalizedUsedSpace = buildPlacementVariants({ [tileKey]: tile }).find(
    (variant) =>
      variant.tileKey === tileKey &&
      variant.orientation.rotation === orientation.rotation &&
      variant.orientation.mirrored === orientation.mirrored,
  )?.usedSpace;

  const usedSpace = normalizedUsedSpace ?? tile.usedSpace;

  usedSpace.forEach(([dx, dy], index) => {
    layout.map[anchorY + dy][anchorX + dx] = `${pieceId}.${index}`;
  });

  return pieceId;
}

export function createInitialStationLayout(
  width: number,
  height: number,
  tiles: TileCatalog,
  stateGroups: StateGroupRegistry,
): StationLayout {
  const pieces: Record<string, PieceRecord> = {};
  const map: GridCellRef[][] = Array.from({ length: height }, () =>
    Array.from({ length: width }, () => '' as GridCellRef),
  );
  const fillerTile = tiles[FILLER_TILE_KEY];

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const pieceId = createId();
      pieces[pieceId] = createPieceRecord(FILLER_TILE_KEY, fillerTile, stateGroups);
      map[y][x] = `${pieceId}.0`;
    }
  }

  return { width, height, pieces, map, connections: {} };
}

/**
 * Adds one or more empty cells at a board edge without changing any existing
 * piece IDs or connections. Adding left/top naturally shifts every piece's
 * rendered position because the map gains cells before the existing map.
 */
export function expandStationLayout(
  layout: StationLayout,
  direction: LayoutExpansionDirection,
  amount: number,
  tiles: TileCatalog,
  stateGroups: StateGroupRegistry,
): StationLayout {
  if (!Number.isInteger(amount) || amount < 1) {
    return layout;
  }

  const fillerTile = tiles[FILLER_TILE_KEY];
  if (!fillerTile) {
    throw new Error(`Missing required filler tile "${FILLER_TILE_KEY}".`);
  }

  const pieces = { ...layout.pieces };
  const createFillerCell = () => {
    const pieceId = createId();
    pieces[pieceId] = createPieceRecord(FILLER_TILE_KEY, fillerTile, stateGroups);
    return `${pieceId}.0` as GridCellRef;
  };
  const createFillerRow = (width: number) =>
    Array.from({ length: width }, () => createFillerCell());

  let map: GridCellRef[][];
  let width = layout.width;
  let height = layout.height;

  if (direction === 'left') {
    map = layout.map.map((row) => [
      ...Array.from({ length: amount }, () => createFillerCell()),
      ...row,
    ]);
    width += amount;
  } else if (direction === 'right') {
    map = layout.map.map((row) => [
      ...row,
      ...Array.from({ length: amount }, () => createFillerCell()),
    ]);
    width += amount;
  } else if (direction === 'top') {
    map = [
      ...Array.from({ length: amount }, () => createFillerRow(width)),
      ...layout.map.map((row) => [...row]),
    ];
    height += amount;
  } else {
    map = [
      ...layout.map.map((row) => [...row]),
      ...Array.from({ length: amount }, () => createFillerRow(width)),
    ];
    height += amount;
  }

  return { width, height, map, pieces, connections: { ...layout.connections } };
}

/** Remove an edge and whole intersecting pieces; never leave partial tile footprints. */
export function shrinkStationLayout(
  layout: StationLayout,
  edge: LayoutExpansionDirection,
  tiles: TileCatalog,
  stateGroups: StateGroupRegistry,
): StationLayout {
  const horizontal = edge === 'left' || edge === 'right';
  if ((horizontal ? layout.width : layout.height) <= 1) return layout;

  const removedPieceIds = new Set<string>();
  layout.map.forEach((row, y) =>
    row.forEach((ref, x) => {
      if (
        (edge === 'left' && x === 0) ||
        (edge === 'right' && x === layout.width - 1) ||
        (edge === 'top' && y === 0) ||
        (edge === 'bottom' && y === layout.height - 1)
      ) {
        removedPieceIds.add(parseCellRef(ref).pieceId);
      }
    }),
  );
  const pieces = Object.fromEntries(
    Object.entries(layout.pieces).filter(([id]) => !removedPieceIds.has(id)),
  );
  const rows =
    edge === 'top' ? layout.map.slice(1) : edge === 'bottom' ? layout.map.slice(0, -1) : layout.map;
  const map = rows.map((row) => {
    const cells = edge === 'left' ? row.slice(1) : edge === 'right' ? row.slice(0, -1) : row;
    return cells.map((ref) => {
      if (!removedPieceIds.has(parseCellRef(ref).pieceId)) return ref;
      const id = createId();
      pieces[id] = createPieceRecord(FILLER_TILE_KEY, tiles[FILLER_TILE_KEY], stateGroups);
      return `${id}.0` as GridCellRef;
    });
  });
  const connections = Object.fromEntries(
    Object.entries(layout.connections).filter(
      ([from, to]) =>
        !removedPieceIds.has(getConnectionPieceId(from)) &&
        !removedPieceIds.has(getConnectionPieceId(to)),
    ),
  );
  return {
    width: layout.width - (horizontal ? 1 : 0),
    height: layout.height - (horizontal ? 0 : 1),
    map,
    pieces,
    connections,
  };
}

export function getRenderablePieces(layout: StationLayout) {
  const refs = new Map<string, { cells: [number, number][] }>();

  layout.map.forEach((row, y) => {
    row.forEach((value, x) => {
      const { pieceId } = parseCellRef(value);
      const entry = refs.get(pieceId) ?? { cells: [] };
      entry.cells.push([x, y]);
      refs.set(pieceId, entry);
    });
  });

  return Array.from(refs.entries()).map(([pieceId, entry]) => ({
    pieceId,
    anchorX: Math.min(...entry.cells.map(([x]) => x)),
    anchorY: Math.min(...entry.cells.map(([, y]) => y)),
  }));
}

export function getPieceAnchor(layout: StationLayout, targetPieceId: string) {
  const cells = getPieceCells(layout, targetPieceId);

  return {
    x: Math.min(...cells.map(([x]) => x)),
    y: Math.min(...cells.map(([, y]) => y)),
  };
}

export function getAllowedPlacements(
  layout: StationLayout,
  selectedCells: [number, number][],
  placementVariants: PlacementVariant[],
) {
  if (selectedCells.length === 0) {
    return [];
  }

  const fillerOnly = selectedCells.every(([x, y]) => {
    const { pieceId } = parseCellRef(layout.map[y][x]);
    return layout.pieces[pieceId]?.type === FILLER_TILE_KEY;
  });

  if (!fillerOnly) {
    return [];
  }

  const signature = getSelectionSignature(selectedCells);

  return placementVariants.filter(
    (variant) =>
      sortCells(variant.usedSpace)
        .map(([x, y]) => `${x},${y}`)
        .join('|') === signature,
  );
}

export function getPieceCells(layout: StationLayout, targetPieceId: string) {
  const cells: [number, number][] = [];

  layout.map.forEach((row, y) => {
    row.forEach((value, x) => {
      const { pieceId } = parseCellRef(value);
      if (pieceId === targetPieceId) {
        cells.push([x, y]);
      }
    });
  });

  return sortCells(cells);
}

export function isSwitchPieceType(tileKey: string) {
  return SWITCH_TILE_KEYS.has(tileKey);
}

export function isSwitchButtonPieceType(tileKey: string) {
  return SWITCH_BUTTON_TILE_KEYS.has(tileKey);
}

export function isLineblockPieceType(tileKey: string) {
  return LINEBLOCK_TILE_KEYS.has(tileKey);
}

export function isAhLineblockPieceType(tileKey: string) {
  return AH_LINEBLOCK_TILE_KEYS.has(tileKey);
}

export function isBlockSignalPieceType(tileKey: string) {
  return BLOCK_SIGNAL_TILE_KEYS.has(tileKey);
}

export function getAhLineblockVariant(tileKey: string) {
  if (tileKey === 'lineblockAhNoSig') return 'ah82a';
  if (tileKey === 'lineblockAhSig') return 'ah83';
  return null;
}

export function isPremainSignalPieceType(tileKey: string) {
  return PREMAIN_SIGNAL_TILE_KEYS.has(tileKey);
}

export function isPrivolavaciaCounterPieceType(tileKey: string) {
  return PRIVOLAVACIA_COUNTER_TILE_KEYS.has(tileKey);
}

export function isPrivolavaciaSignalPieceType(tileKey: string) {
  return PRIVOLAVACIA_SIGNAL_TILE_KEYS.has(tileKey);
}

export function canPiecesConnect(sourceType: string, targetType: string) {
  return (
    (isSwitchPieceType(sourceType) && isSwitchButtonPieceType(targetType)) ||
    (isSwitchButtonPieceType(sourceType) && isSwitchPieceType(targetType)) ||
    (isLineblockPieceType(sourceType) && isPremainSignalPieceType(targetType)) ||
    (isPremainSignalPieceType(sourceType) && isLineblockPieceType(targetType)) ||
    (isAhLineblockPieceType(sourceType) && isBlockSignalPieceType(targetType)) ||
    (isBlockSignalPieceType(sourceType) && isAhLineblockPieceType(targetType)) ||
    (isPrivolavaciaCounterPieceType(sourceType) && isPrivolavaciaSignalPieceType(targetType)) ||
    (isPrivolavaciaSignalPieceType(sourceType) && isPrivolavaciaCounterPieceType(targetType)) ||
    (isTrackCrossingPieceType(sourceType) && isTrackPieceType(targetType)) ||
    (isTrackPieceType(sourceType) && isTrackCrossingPieceType(targetType))
  );
}

function getSwitchEndpointSlot(
  tileKey: string,
  localX: number,
  _localY?: number,
): 'upper' | 'lower' | 'main' {
  void _localY;

  if (
    tileKey === 'singleSwitch' ||
    tileKey === 'singleSwitchNoOcp' ||
    tileKey === 'singleExtendedSwitch' ||
    tileKey === 'singleExtendedSwitchNoOcp' ||
    tileKey === 'singleMegaSwitch' ||
    tileKey === 'singleMegaSwitchNoOcp'
  ) {
    return 'main';
  }

  if (tileKey === 'crossoverSwitch' || tileKey === 'crossoverSwitchNoOcp') {
    return 'main';
  }

  if (
    tileKey === 'extendedSwitch' ||
    tileKey === 'extendedSwitchNoOcp' ||
    tileKey === 'singleExtendedSwitch' ||
    tileKey === 'singleExtendedSwitchNoOcp' ||
    tileKey === 'singleMegaSwitch' ||
    tileKey === 'singleMegaSwitchNoOcp'
  ) {
    return localX === 0 ? 'lower' : 'upper';
  }

  return 'main';
}

export function getConnectionEndpointKey(layout: StationLayout, pieceId: string, part: number) {
  const piece = layout.pieces[pieceId];
  if (!piece) {
    return null;
  }

  if (isSwitchButtonPieceType(piece.type)) {
    return pieceId;
  }

  if (isPrivolavaciaCounterPieceType(piece.type)) {
    return pieceId;
  }

  if (isTrackCrossingPieceType(piece.type) || isTrackPieceType(piece.type)) {
    return pieceId;
  }

  if (
    isLineblockPieceType(piece.type) ||
    isPremainSignalPieceType(piece.type) ||
    isBlockSignalPieceType(piece.type) ||
    isPrivolavaciaSignalPieceType(piece.type)
  ) {
    return pieceId;
  }

  if (!isSwitchPieceType(piece.type)) {
    return null;
  }

  const anchor = getPieceAnchor(layout, pieceId);
  let localCell: [number, number] | null = null;

  layout.map.forEach((row, y) => {
    row.forEach((value, x) => {
      const ref = parseCellRef(value);
      if (ref.pieceId === pieceId && ref.part === part) {
        localCell = [x - anchor.x, y - anchor.y];
      }
    });
  });

  if (!localCell) {
    return `${pieceId}:main`;
  }

  const slot = getSwitchEndpointSlot(piece.type, localCell[0], localCell[1]);
  return `${pieceId}:${slot}`;
}

export function getConnectionPieceId(endpointKey: string) {
  return endpointKey.split(':', 1)[0];
}

export function getAllConnectionEndpointKeysForPiece(layout: StationLayout, pieceId: string) {
  const piece = layout.pieces[pieceId];
  if (!piece) {
    return [];
  }

  if (isSwitchButtonPieceType(piece.type)) {
    return [pieceId];
  }

  if (isPrivolavaciaCounterPieceType(piece.type)) {
    return [
      pieceId,
      ...Object.keys(layout.connections).filter((endpointKey) =>
        endpointKey.startsWith(`${pieceId}:pn:`),
      ),
    ];
  }

  if (isTrackCrossingPieceType(piece.type)) {
    return [
      pieceId,
      ...Object.keys(layout.connections).filter((endpointKey) =>
        endpointKey.startsWith(`${pieceId}:level-crossing:`),
      ),
    ];
  }

  if (isTrackPieceType(piece.type)) {
    return [pieceId];
  }

  if (isAhLineblockPieceType(piece.type)) {
    return [
      pieceId,
      ...Object.keys(layout.connections).filter((endpointKey) =>
        endpointKey.startsWith(`${pieceId}:ah-block-signal:`),
      ),
    ];
  }

  if (isBlockSignalPieceType(piece.type)) {
    return [pieceId];
  }

  if (
    isLineblockPieceType(piece.type) ||
    isPremainSignalPieceType(piece.type) ||
    isBlockSignalPieceType(piece.type) ||
    isPrivolavaciaSignalPieceType(piece.type)
  ) {
    return [pieceId];
  }

  if (
    piece.type === 'singleSwitch' ||
    piece.type === 'singleSwitchNoOcp' ||
    piece.type === 'singleExtendedSwitch' ||
    piece.type === 'singleExtendedSwitchNoOcp' ||
    piece.type === 'singleMegaSwitch' ||
    piece.type === 'singleMegaSwitchNoOcp'
  ) {
    return [`${pieceId}:main`];
  }

  if (
    piece.type === 'crossoverSwitch' ||
    piece.type === 'crossoverSwitchNoOcp' ||
    piece.type === 'extendedSwitch' ||
    piece.type === 'extendedSwitchNoOcp'
  ) {
    if (piece.type === 'crossoverSwitch' || piece.type === 'crossoverSwitchNoOcp') {
      return [`${pieceId}:main`];
    }

    return [`${pieceId}:upper`, `${pieceId}:lower`];
  }

  return [];
}

export function getLineblockPremainLinksFromLayout(layout: StationLayout) {
  const links: Record<
    string,
    {
      lineblockPieceId: string;
      premainSignalPieceId: string;
    }
  > = {};

  Object.entries(layout.connections).forEach(([endpointKey, linkedEndpointKey]) => {
    const sourcePieceId = getConnectionPieceId(endpointKey);
    const targetPieceId = getConnectionPieceId(linkedEndpointKey);
    const sourcePiece = layout.pieces[sourcePieceId];
    const targetPiece = layout.pieces[targetPieceId];

    if (!sourcePiece || !targetPiece) {
      return;
    }

    if (isLineblockPieceType(sourcePiece.type) && isPremainSignalPieceType(targetPiece.type)) {
      links[sourcePieceId] = {
        lineblockPieceId: sourcePieceId,
        premainSignalPieceId: targetPieceId,
      };
    }
  });

  return links;
}

/** A lineblock can have one premain link and, for AH, one or more block signals. */
export function getAhBlockSignalConnectionKey(
  lineblockPieceId: string,
  blockSignalPieceId: string,
) {
  return `${lineblockPieceId}:ah-block-signal:${blockSignalPieceId}`;
}

export function getAhBlockSignalLinksFromLayout(layout: StationLayout) {
  const links: Array<{ lineblockPieceId: string; blockSignalPieceId: string }> = [];

  Object.entries(layout.connections).forEach(([endpointKey, linkedEndpointKey]) => {
    if (!endpointKey.includes(':ah-block-signal:')) return;
    const lineblockPieceId = getConnectionPieceId(endpointKey);
    const blockSignalPieceId = getConnectionPieceId(linkedEndpointKey);
    const lineblock = layout.pieces[lineblockPieceId];
    const blockSignal = layout.pieces[blockSignalPieceId];
    if (!lineblock || !blockSignal) return;
    if (!isAhLineblockPieceType(lineblock.type) || !isBlockSignalPieceType(blockSignal.type))
      return;
    links.push({ lineblockPieceId, blockSignalPieceId });
  });

  return links;
}

export function getPrivolavaciaConnectionKey(sealedCounterPieceId: string, signalPieceId: string) {
  return `${sealedCounterPieceId}:pn:${signalPieceId}`;
}

export function getLevelCrossingConnectionKey(crossingPieceId: string, trackPieceId: string) {
  return `${crossingPieceId}:level-crossing:${trackPieceId}`;
}

export function getLevelCrossingTrackPieceIds(layout: StationLayout, crossingPieceId: string) {
  return Object.entries(layout.connections)
    .filter(([endpointKey]) => endpointKey.startsWith(`${crossingPieceId}:level-crossing:`))
    .map(([, linkedEndpointKey]) => getConnectionPieceId(linkedEndpointKey))
    .filter((pieceId, index, pieceIds) => pieceIds.indexOf(pieceId) === index);
}

export function getConnectedPieceIdsForEndpointKey(
  layout: StationLayout,
  endpointKey: string | null,
) {
  if (!endpointKey) {
    return [];
  }

  if (layout.connections[endpointKey]) {
    return [getConnectionPieceId(layout.connections[endpointKey])];
  }

  const pieceId = getConnectionPieceId(endpointKey);
  const piece = layout.pieces[pieceId];
  if (!piece) {
    return [];
  }

  if (isTrackCrossingPieceType(piece.type)) {
    return Object.entries(layout.connections)
      .filter(([sourceEndpointKey]) => sourceEndpointKey.startsWith(`${pieceId}:level-crossing:`))
      .map(([, linkedEndpointKey]) => getConnectionPieceId(linkedEndpointKey))
      .filter((connectedPieceId, index, allIds) => allIds.indexOf(connectedPieceId) === index);
  }

  if (!isPrivolavaciaCounterPieceType(piece.type)) {
    return [];
  }

  return Object.entries(layout.connections)
    .filter(([sourceEndpointKey, linkedEndpointKey]) => {
      return (
        sourceEndpointKey.startsWith(`${pieceId}:pn:`) &&
        getConnectionPieceId(linkedEndpointKey) !== pieceId
      );
    })
    .map(([, linkedEndpointKey]) => getConnectionPieceId(linkedEndpointKey))
    .filter((connectedPieceId, index, allIds) => allIds.indexOf(connectedPieceId) === index);
}

export function getPrivolavaciaSignalLinksFromLayout(layout: StationLayout) {
  const links: Record<string, string[]> = {};

  Object.entries(layout.connections).forEach(([endpointKey, linkedEndpointKey]) => {
    const sourcePieceId = getConnectionPieceId(endpointKey);
    const targetPieceId = getConnectionPieceId(linkedEndpointKey);
    const sourcePiece = layout.pieces[sourcePieceId];
    const targetPiece = layout.pieces[targetPieceId];

    if (
      !sourcePiece ||
      !targetPiece ||
      !isPrivolavaciaCounterPieceType(sourcePiece.type) ||
      !isPrivolavaciaSignalPieceType(targetPiece.type) ||
      !endpointKey.startsWith(`${sourcePieceId}:pn:`)
    ) {
      return;
    }

    links[sourcePieceId] ??= [];
    if (!links[sourcePieceId].includes(targetPieceId)) {
      links[sourcePieceId].push(targetPieceId);
    }
  });

  return links;
}

/** Explicit train endpoints retain the existing shunt-button artwork and wiring. */
export function isTrainRouteButton(piece: PieceRecord | undefined) {
  return (
    !!piece &&
    (piece.type === 'shuntButton' || piece.type === 'shuntButtonNoOcp') &&
    piece.routeControlMode === 'train'
  );
}
