import { crossingHeld } from './level-crossings';
import { tiles as tilesForDepartureDetection } from '@/app/data/tiles';
import type {
  ActiveTrainRoute,
  ActiveTrainRouteOccupation,
  RouteDebugStep,
  RoutePathStep,
  RuntimeRouteClass,
  RuntimeRouteDirection,
  RuntimeRouteType,
  StationDocument,
} from './domain';
import {
  isPremainSignalPieceType,
  isTrainRouteButton,
  parseCellRef,
  transformPoint,
} from './layout';
import { isMainRouteSignal } from './main-signal';
import {
  getPieceAnchor,
  getPieceCells,
  getPieceCenter,
  getStaticRoutePlan,
  hasRuntimeRouteGeometry,
  indexRouteGeometry,
  setStaticRoutePlan,
  staticRouteGeometry,
  staticRoutePlan,
} from './route-geometry';
import { RouteSearchQueue } from './route-search-queue';
import { isSwitchTraversalAllowedByButtonLocks } from './switches';
import type { PieceOrientation, TileCatalog, TraversableStateMap } from './tile-types';

type ExitPoint = {
  x: number;
  y: number;
};

type TraversalOption = {
  state: string;
  occupationState: string;
  occupationVariant: string;
  entry: ExitPoint;
  exit: ExitPoint;
};

type RouteSearchState = {
  pieceId: string;
  entry: ExitPoint;
  cost: number;
  previous: RouteSearchState | null;
  step: RouteDebugStep | null;
  hasEntranceSignal: boolean;
};

export type StationRouteBuildResult = {
  routeType: RuntimeRouteType;
  routeClass: RuntimeRouteClass;
  direction: RuntimeRouteDirection;
  sourcePieceId: string;
  targetPieceId: string;
  reservedOccupations: ActiveTrainRouteOccupation[];
  signalPieceIds: string[];
  targetPlatformDepartureSignalPieceId: string | null;
  path: RoutePathStep[];
  debugSteps: RouteDebugStep[];
};

type RouteEndpointTraversal = {
  pieceId: string;
  entry: ExitPoint;
};

// Tile definitions/orientations are shared across stations; these contain no layout or live state.
const orientedTraversals = new WeakMap<TileCatalog, Map<string, TraversalOption[]>>();

const TRAVERSAL_FALLBACK_TYPES: Record<string, string> = {
  crossoverSwitchNoOcp: 'crossoverSwitch',
  departureSignalNoOcp: 'departureSignal',
  entrySignalNoOcp: 'entrySignal',
  extendedSwitchNoOcp: 'extendedSwitch',
  singleExtendedSwitchNoOcp: 'singleExtendedSwitch',
  singleMegaSwitchNoOcp: 'singleMegaSwitch',
  premainSignalNoOcp: 'premainSignal',
  shuntButtonNoOcp: 'shuntButton',
  shuntSignalNoOcp: 'shuntSignal',
  singleSwitchNoOcp: 'singleSwitch',
  trackNoOcp: 'track',
  trackSignNoOcp: 'trackSign',
};

function searchHasVisitedPiece(current: RouteSearchState) {
  for (let previous = current.previous; previous; previous = previous.previous) {
    if (previous.pieceId === current.pieceId) return true;
  }
  return false;
}

function collectSearchSteps(current: RouteSearchState) {
  const steps: RouteDebugStep[] = [];
  for (let node: RouteSearchState | null = current; node?.step; node = node.previous)
    steps.push(node.step);
  return steps.reverse();
}

function traversalDebugStep(
  station: StationDocument,
  pieceId: string,
  option: TraversalOption,
  signalIncluded: boolean,
  tiles: TileCatalog,
): RouteDebugStep {
  return staticRouteGeometry(
    station.layout,
    `debug:${pieceId}:${option.state}:${toOffsetKey(option.entry)}:${toOffsetKey(option.exit)}:${signalIncluded}`,
    () => {
      const piece = station.layout.pieces[pieceId];
      const anchor = getPieceAnchor(station.layout, pieceId);
      const occupiable = isOccupiablePiece(station, pieceId, tiles);
      return {
        pieceId,
        pieceType: piece.type,
        anchor: `${anchor.x},${anchor.y}`,
        cells: getPieceCells(station.layout, pieceId).map(([x, y]) => `${x},${y}`),
        rotation: piece.rotation,
        mirrored: piece.mirrored,
        entry: toOffsetKey(option.entry),
        exit: toOffsetKey(option.exit),
        traversableState: option.state,
        occupationState: occupiable ? option.occupationState : null,
        occupationVariant: occupiable ? option.occupationVariant : null,
        signalIncluded,
      };
    },
  );
}

function getTraversalTile(pieceType: string, tiles: TileCatalog) {
  const tile = tiles[pieceType];
  if (tile?.traversable !== false) {
    return tile;
  }

  const fallbackType = TRAVERSAL_FALLBACK_TYPES[pieceType];
  return fallbackType ? tiles[fallbackType] : tile;
}

export function getSignalFacingDirection(
  pieceType: string,
  rotation: 0 | 180,
): RuntimeRouteDirection | null {
  const defaultDirection: RuntimeRouteDirection =
    pieceType === 'departureSignal' ||
    pieceType === 'departureSignalNoOcp' ||
    pieceType === 'premainSignal' ||
    pieceType === 'premainSignalNoOcp' ||
    pieceType === 'shuntSignalButtonBuffer'
      ? 'right-to-left'
      : 'left-to-right';

  if (!isSignalPieceType(pieceType)) {
    return null;
  }

  if (rotation === 180) {
    return defaultDirection === 'left-to-right' ? 'right-to-left' : 'left-to-right';
  }

  return defaultDirection;
}

function parseOffsetKey(key: string): ExitPoint {
  const [x, y] = key.split(',').map(Number);
  return { x, y };
}

function toOffsetKey(point: ExitPoint) {
  return `${point.x},${point.y}`;
}

function normalizeDirection(direction: RuntimeRouteDirection) {
  return direction === 'left-to-right' ? 1 : -1;
}

function buildOrderedRoutePath(
  station: StationDocument,
  sourcePieceId: string,
  targetPieceId: string,
  debugSteps: RouteDebugStep[],
  reservedOccupations: ActiveTrainRouteOccupation[],
) {
  const reservations = new Map(
    reservedOccupations.map((occupation) => [occupation.pieceId, occupation]),
  );
  const path: RoutePathStep[] = [];
  const includedPieceIds = new Set<string>();

  // `debugSteps` are already the canonical traced traversal order. Preserve that
  // order for movement and reservation release instead of rebuilding a heuristic
  // left/right sort, which breaks on bends and crossover geometry.
  debugSteps.forEach((step) => {
    if (includedPieceIds.has(step.pieceId)) {
      return;
    }

    includedPieceIds.add(step.pieceId);
    path.push({
      pieceId: step.pieceId,
      traversalState: step.traversableState,
      occupationState: step.occupationState,
      signalPieceId: step.signalIncluded ? step.pieceId : null,
    });
  });

  [sourcePieceId, targetPieceId].forEach((pieceId, index) => {
    if (includedPieceIds.has(pieceId)) {
      return;
    }

    const piece = station.layout.pieces[pieceId];
    const reservation = reservations.get(pieceId);
    const step: RoutePathStep = {
      pieceId,
      traversalState: '0',
      occupationState: reservation?.state ?? null,
      signalPieceId: piece && isSignalPieceType(piece.type) ? pieceId : null,
    };

    includedPieceIds.add(pieceId);
    if (index === 0) {
      path.unshift(step);
    } else {
      path.push(step);
    }
  });

  return path;
}

function getOccupationState(
  pieceType: string,
  traversableState: string,
  entry?: ExitPoint,
  exit?: ExitPoint,
) {
  // A single switch draws its diagonal as the top occupation segment. The shared
  // blTtr state also lights straight segments needed by the extended switch.
  if (pieceType === 'singleSwitch' && traversableState === 'blTtr') {
    return 't';
  }

  if (
    (pieceType === 'trackZigZag' || pieceType === 'trackDiagonalLong') &&
    traversableState === 'blTtr'
  ) {
    return 'reserved';
  }

  if (
    pieceType === 'crossoverSwitch' &&
    traversableState === 'tlTtrAblTbr' &&
    entry &&
    exit &&
    entry.y === exit.y
  ) {
    return entry.y === 0 ? 't' : 'b';
  }

  return traversableState === '0' ? 'reserved' : traversableState;
}

function transformExternalPoint(
  point: ExitPoint,
  space: { x: number; y: number },
  orientation: PieceOrientation,
) {
  const [x, y] = transformPoint(point.x, point.y, space, orientation);
  return { x, y };
}

function getTraversalOptions(
  station: StationDocument,
  pieceId: string,
  tiles: TileCatalog,
): TraversalOption[] {
  return staticRouteGeometry(station.layout, `options:${pieceId}`, () =>
    calculateTraversalOptions(station, pieceId, tiles),
  );
}

function calculateTraversalOptions(
  station: StationDocument,
  pieceId: string,
  tiles: TileCatalog,
): TraversalOption[] {
  const piece = station.layout.pieces[pieceId];
  if (!piece) {
    return [];
  }

  let catalog = orientedTraversals.get(tiles);
  if (!catalog) {
    catalog = new Map();
    orientedTraversals.set(tiles, catalog);
  }
  const key = `${piece.type}:${piece.rotation}:${piece.mirrored}`;
  const cached = catalog.get(key);
  if (cached) return cached;

  const tile = getTraversalTile(piece.type, tiles);
  if (!tile || tile.traversable === false) {
    return [];
  }

  const options: TraversalOption[] = [];
  const traversable = tile.traversable as TraversableStateMap;

  Object.entries(traversable).forEach(([stateKey, routes]) => {
    Object.entries(routes ?? {}).forEach(([entryKey, exitKey]) => {
      const entry = transformExternalPoint(parseOffsetKey(entryKey), tile.space, {
        rotation: piece.rotation,
        mirrored: piece.mirrored,
      });
      const exit = transformExternalPoint(parseOffsetKey(exitKey), tile.space, {
        rotation: piece.rotation,
        mirrored: piece.mirrored,
      });

      options.push({
        state: stateKey,
        occupationState: getOccupationState(piece.type, stateKey, entry, exit),
        occupationVariant: stateKey === '0' ? 'normal' : 'reserved',
        entry,
        exit,
      });
    });
  });

  catalog.set(key, options);
  return options;
}

function getNeighborTraversal(station: StationDocument, sourcePieceId: string, exit: ExitPoint) {
  const adjacent = getAdjacentTraversal(station, sourcePieceId, exit);
  if (!adjacent) {
    return null;
  }

  return {
    pieceId: adjacent.pieceId,
    entry: adjacent.entryFromSource,
  };
}

function getAdjacentTraversal(station: StationDocument, sourcePieceId: string, edge: ExitPoint) {
  return staticRouteGeometry(station.layout, `adjacent:${sourcePieceId}:${toOffsetKey(edge)}`, () =>
    calculateAdjacentTraversal(station, sourcePieceId, edge),
  );
}

function calculateAdjacentTraversal(
  station: StationDocument,
  sourcePieceId: string,
  edge: ExitPoint,
) {
  const sourceAnchor = getPieceAnchor(station.layout, sourcePieceId);
  const sourcePiece = station.layout.pieces[sourcePieceId];
  if (!sourcePiece) {
    return null;
  }

  const step = getTraversalEdgeStep(station, sourcePieceId, edge);
  if (!step) {
    return null;
  }

  const neighborCell = {
    x: sourceAnchor.x + edge.x,
    y: sourceAnchor.y + edge.y,
  };

  if (
    neighborCell.x < 0 ||
    neighborCell.y < 0 ||
    neighborCell.y >= station.layout.height ||
    neighborCell.x >= station.layout.width
  ) {
    return null;
  }

  const neighborRef = parseCellRef(station.layout.map[neighborCell.y][neighborCell.x]);
  const neighborAnchor = getPieceAnchor(station.layout, neighborRef.pieceId);
  const entryFromSource = {
    x: neighborCell.x - neighborAnchor.x - step.x,
    y: neighborCell.y - neighborAnchor.y - step.y,
  };
  const exitToSource = {
    x: neighborCell.x - neighborAnchor.x + step.x,
    y: neighborCell.y - neighborAnchor.y + step.y,
  };

  return {
    pieceId: neighborRef.pieceId,
    entryFromSource,
    exitToSource,
  };
}

/** Returns every directly connected traversable piece, independent of route reservations. */
export function getTraversableNeighborPieceIds(
  station: StationDocument,
  pieceId: string,
  tiles: TileCatalog,
) {
  const neighbors = new Set<string>();
  getTraversalOptions(station, pieceId, tiles).forEach((option) => {
    const neighbor = getNeighborTraversal(station, pieceId, option.exit);
    if (neighbor && getTraversalOptions(station, neighbor.pieceId, tiles).length > 0) {
      neighbors.add(neighbor.pieceId);
    }
  });
  return [...neighbors];
}

function getTraversalEdgeStep(
  station: StationDocument,
  pieceId: string,
  edge: ExitPoint,
): ExitPoint | null {
  return staticRouteGeometry(
    station.layout,
    'getTraversalEdgeStep:' + JSON.stringify([pieceId, edge]),
    () => calculateTraversalEdgeStep(station, pieceId, edge),
  );
}

function calculateTraversalEdgeStep(
  station: StationDocument,
  pieceId: string,
  edge: ExitPoint,
): ExitPoint | null {
  const anchor = getPieceAnchor(station.layout, pieceId);
  const localCells = getPieceCells(station.layout, pieceId).map(([x, y]) => ({
    x: x - anchor.x,
    y: y - anchor.y,
  }));
  const adjacentSourceCell = localCells
    .filter((cell) => Math.abs(edge.x - cell.x) + Math.abs(edge.y - cell.y) === 1)
    // Railway connections are horizontal; prefer the same row at irregular tile corners.
    .sort((left, right) => Math.abs(edge.y - left.y) - Math.abs(edge.y - right.y))[0];

  if (!adjacentSourceCell) {
    return null;
  }

  return {
    x: edge.x - adjacentSourceCell.x,
    y: edge.y - adjacentSourceCell.y,
  };
}

function getTrackSideNeighbor(
  station: StationDocument,
  departureButtonPieceId: string,
  directionX: number,
) {
  return staticRouteGeometry(
    station.layout,
    'getTrackSideNeighbor:' + JSON.stringify([departureButtonPieceId, directionX]),
    () => calculateTrackSideNeighbor(station, departureButtonPieceId, directionX),
  );
}

function calculateTrackSideNeighbor(
  station: StationDocument,
  departureButtonPieceId: string,
  directionX: number,
) {
  const anchor = getPieceAnchor(station.layout, departureButtonPieceId);
  const candidateCell = {
    x: anchor.x + directionX,
    y: anchor.y,
  };

  if (
    candidateCell.x < 0 ||
    candidateCell.y < 0 ||
    candidateCell.y >= station.layout.height ||
    candidateCell.x >= station.layout.width
  ) {
    return null;
  }

  const ref = parseCellRef(station.layout.map[candidateCell.y][candidateCell.x]);
  return {
    pieceId: ref.pieceId,
    entry: directionX > 0 ? { x: -1, y: 0 } : { x: 1, y: 0 },
  };
}

function getPlatformTrackNeighbor(station: StationDocument, departureButtonPieceId: string) {
  return staticRouteGeometry(
    station.layout,
    'getPlatformTrackNeighbor:' + JSON.stringify([departureButtonPieceId]),
    () => calculatePlatformTrackNeighbor(station, departureButtonPieceId),
  );
}

function calculatePlatformTrackNeighbor(station: StationDocument, departureButtonPieceId: string) {
  const anchor = getPieceAnchor(station.layout, departureButtonPieceId);
  const directions = [-1, 1];

  for (const directionX of directions) {
    const candidate = getTrackSideNeighbor(station, departureButtonPieceId, directionX);
    if (!candidate) {
      continue;
    }

    const piece = station.layout.pieces[candidate.pieceId];
    if (!piece) {
      continue;
    }

    if (piece.type === 'departureSignal' || piece.type === 'departureSignalNoOcp') {
      continue;
    }

    const tileAnchor = getPieceAnchor(station.layout, candidate.pieceId);
    if (tileAnchor.y !== anchor.y) {
      continue;
    }

    return candidate;
  }

  return null;
}

function getDepartureSignalTraversal(station: StationDocument, departureButtonPieceId: string) {
  return staticRouteGeometry(
    station.layout,
    'getDepartureSignalTraversal:' + JSON.stringify([departureButtonPieceId]),
    () => calculateDepartureSignalTraversal(station, departureButtonPieceId),
  );
}

function calculateDepartureSignalTraversal(
  station: StationDocument,
  departureButtonPieceId: string,
) {
  const buttonAnchor = getPieceAnchor(station.layout, departureButtonPieceId);
  const directions = [-1, 1];

  for (const directionX of directions) {
    const signalCell = {
      x: buttonAnchor.x + directionX,
      y: buttonAnchor.y,
    };

    if (
      signalCell.x < 0 ||
      signalCell.y < 0 ||
      signalCell.y >= station.layout.height ||
      signalCell.x >= station.layout.width
    ) {
      continue;
    }

    const ref = parseCellRef(station.layout.map[signalCell.y][signalCell.x]);
    const piece = station.layout.pieces[ref.pieceId];
    if (piece?.type !== 'departureSignal' && piece?.type !== 'departureSignalNoOcp') {
      continue;
    }

    return {
      pieceId: ref.pieceId,
      entry: directionX > 0 ? { x: -1, y: 0 } : { x: 1, y: 0 },
    };
  }

  return null;
}

function getArrivalTargetTraversal(station: StationDocument, departureButtonPieceId: string) {
  return staticRouteGeometry(
    station.layout,
    'getArrivalTargetTraversal:' + JSON.stringify([departureButtonPieceId]),
    () => calculateArrivalTargetTraversal(station, departureButtonPieceId),
  );
}

function calculateArrivalTargetTraversal(station: StationDocument, departureButtonPieceId: string) {
  const buttonAnchor = getPieceAnchor(station.layout, departureButtonPieceId);
  const directions = [-1, 1];

  for (const directionX of directions) {
    const signalCell = {
      x: buttonAnchor.x + directionX,
      y: buttonAnchor.y,
    };

    if (
      signalCell.x < 0 ||
      signalCell.y < 0 ||
      signalCell.y >= station.layout.height ||
      signalCell.x >= station.layout.width
    ) {
      continue;
    }

    const ref = parseCellRef(station.layout.map[signalCell.y][signalCell.x]);
    const piece = station.layout.pieces[ref.pieceId];
    if (piece?.type !== 'departureSignal' && piece?.type !== 'departureSignalNoOcp') {
      continue;
    }

    return {
      pieceId: ref.pieceId,
      entry: directionX > 0 ? { x: 1, y: 0 } : { x: -1, y: 0 },
    };
  }

  return null;
}

function getShuntSourceTraversal(
  station: StationDocument,
  sourcePieceId: string,
  directionSign: number,
) {
  return staticRouteGeometry(
    station.layout,
    'getShuntSourceTraversal:' + JSON.stringify([sourcePieceId, directionSign]),
    () => calculateShuntSourceTraversal(station, sourcePieceId, directionSign),
  );
}

function calculateShuntSourceTraversal(
  station: StationDocument,
  sourcePieceId: string,
  directionSign: number,
) {
  const sourcePiece = station.layout.pieces[sourcePieceId];
  if (!sourcePiece) {
    return null;
  }

  const adjacent = getAdjacentTraversal(station, sourcePieceId, {
    x: directionSign,
    y: 0,
  });
  if (!adjacent) {
    return null;
  }

  if (sourcePiece.type === 'shuntSignalButtonBuffer') {
    return {
      traversal: {
        pieceId: adjacent.pieceId,
        entry: adjacent.entryFromSource,
      },
      sourceSignalPieceId: sourcePieceId,
    };
  }

  const adjacentPiece = station.layout.pieces[adjacent.pieceId];
  if (
    adjacentPiece?.type !== 'departureSignal' &&
    adjacentPiece?.type !== 'departureSignalNoOcp' &&
    adjacentPiece?.type !== 'shuntSignal' &&
    adjacentPiece?.type !== 'shuntSignalNoOcp'
  ) {
    return null;
  }

  return {
    traversal: {
      pieceId: adjacent.pieceId,
      entry: adjacent.entryFromSource,
    },
    sourceSignalPieceId: null,
  };
}

function isRouteControlPieceType(pieceType: string) {
  return (
    pieceType === 'departureButton' ||
    pieceType === 'shuntButton' ||
    pieceType === 'shuntButtonNoOcp' ||
    pieceType === 'shuntSignalButtonBuffer'
  );
}

function getInlineTargetTraversal(
  station: StationDocument,
  pieceId: string,
  sourcePieceId: string,
): RouteEndpointTraversal | null {
  const sourceCenter = getPieceCenter(station.layout, sourcePieceId);
  const targetCenter = getPieceCenter(station.layout, pieceId);
  const piece = station.layout.pieces[pieceId];
  if (!piece) {
    return null;
  }

  return {
    pieceId,
    entry: sourceCenter.x <= targetCenter.x ? { x: -1, y: 0 } : { x: 1, y: 0 },
  };
}

function getTerminalTargetTraversal(
  station: StationDocument,
  pieceId: string,
  directionSign: number,
): RouteEndpointTraversal | null {
  const piece = station.layout.pieces[pieceId];
  if (!piece) {
    return null;
  }

  return {
    pieceId,
    entry: directionSign > 0 ? { x: -1, y: 0 } : { x: 1, y: 0 },
  };
}

function isSignalPieceType(pieceType: string) {
  return (
    pieceType === 'entrySignal' ||
    pieceType === 'entrySignalNoOcp' ||
    pieceType === 'departureSignal' ||
    pieceType === 'departureSignalNoOcp' ||
    pieceType === 'premainSignal' ||
    pieceType === 'premainSignalNoOcp' ||
    pieceType === 'shuntSignal' ||
    pieceType === 'shuntSignalNoOcp' ||
    pieceType === 'shuntSignalButtonBuffer'
  );
}

function isShuntSignalPieceType(pieceType: string) {
  return (
    pieceType === 'shuntSignal' ||
    pieceType === 'shuntSignalNoOcp' ||
    pieceType === 'shuntSignalButtonBuffer'
  );
}

function shouldIncludeFinalShuntSignal(
  station: StationDocument,
  pieceId: string,
  exit: ExitPoint | null,
  direction: RuntimeRouteDirection,
) {
  return staticRouteGeometry(
    station.layout,
    'shouldIncludeFinalShuntSignal:' + JSON.stringify([pieceId, exit, direction]),
    () => calculateShouldIncludeFinalShuntSignal(station, pieceId, exit, direction),
  );
}

function calculateShouldIncludeFinalShuntSignal(
  station: StationDocument,
  pieceId: string,
  exit: ExitPoint | null,
  direction: RuntimeRouteDirection,
) {
  const piece = station.layout.pieces[pieceId];
  if (!piece || !isShuntSignalPieceType(piece.type)) {
    return true;
  }

  const nextTraversal = exit ? getNeighborTraversal(station, pieceId, exit) : null;
  const nextPiece = nextTraversal ? station.layout.pieces[nextTraversal.pieceId] : null;

  return Boolean(
    nextPiece &&
    isShuntSignalPieceType(nextPiece.type) &&
    getSignalFacingDirection(nextPiece.type, nextPiece.rotation) === direction,
  );
}

function isOccupiablePiece(station: StationDocument, pieceId: string, tiles: TileCatalog) {
  const piece = station.layout.pieces[pieceId];
  if (!piece) {
    return false;
  }

  return Boolean(tiles[piece.type]?.groups?.occupation);
}

function getRouteDirection(
  station: StationDocument,
  sourcePieceId: string,
  targetPieceId: string,
): RuntimeRouteDirection {
  return getPieceCenter(station.layout, targetPieceId).x >=
    getPieceCenter(station.layout, sourcePieceId).x
    ? 'left-to-right'
    : 'right-to-left';
}

function findAdjacentDepartureSignal(station: StationDocument, departureButtonPieceId: string) {
  return staticRouteGeometry(
    station.layout,
    'findAdjacentDepartureSignal:' + JSON.stringify([departureButtonPieceId]),
    () => calculateFindAdjacentDepartureSignal(station, departureButtonPieceId),
  );
}

/** The existing green/white departure control also serves a cestové signal. */
function getFacingMainRouteTarget(
  station: StationDocument,
  pieceId: string,
  direction: RuntimeRouteDirection,
) {
  const piece = station.layout.pieces[pieceId];
  const signalId = isMainRouteSignal(piece)
    ? pieceId
    : piece?.type === 'departureButton'
      ? findAdjacentDepartureSignal(station, pieceId)
      : null;
  const signal = signalId ? station.layout.pieces[signalId] : null;
  return signal && getSignalFacingDirection(signal.type, signal.rotation) === direction
    ? signalId
    : null;
}

function calculateFindAdjacentDepartureSignal(
  station: StationDocument,
  departureButtonPieceId: string,
) {
  const buttonAnchor = getPieceAnchor(station.layout, departureButtonPieceId);
  const signalOffsets = [-1, 1];

  for (const offsetX of signalOffsets) {
    const signalCellX = buttonAnchor.x + offsetX;
    if (signalCellX < 0 || signalCellX >= station.layout.width) {
      continue;
    }

    const ref = parseCellRef(station.layout.map[buttonAnchor.y][signalCellX]);
    const piece = station.layout.pieces[ref.pieceId];
    if (piece?.type === 'departureSignal' || piece?.type === 'departureSignalNoOcp') {
      return ref.pieceId;
    }
  }

  return null;
}

function getTargetPieceContribution(
  station: StationDocument,
  pieceId: string,
  entry: ExitPoint,
  directionSign: number,
  tiles: TileCatalog,
) {
  return staticRouteGeometry(
    station.layout,
    'getTargetPieceContribution:' + JSON.stringify([pieceId, entry, directionSign]),
    () => calculateTargetPieceContribution(station, pieceId, entry, directionSign, tiles),
  );
}

function calculateTargetPieceContribution(
  station: StationDocument,
  pieceId: string,
  entry: ExitPoint,
  directionSign: number,
  tiles: TileCatalog,
) {
  const piece = station.layout.pieces[pieceId];
  if (!piece) {
    return {
      occupation: null,
      includeSignal: false,
      exit: null,
    };
  }

  const matchingOption = getTraversalOptions(station, pieceId, tiles).find((option) => {
    if (toOffsetKey(option.entry) !== toOffsetKey(entry)) {
      return false;
    }

    return Math.sign(getTraversalEdgeStep(station, pieceId, option.exit)?.x ?? 0) === directionSign;
  });

  return {
    occupation:
      matchingOption && isOccupiablePiece(station, pieceId, tiles)
        ? {
            pieceId,
            state: matchingOption.occupationState,
            variant: matchingOption.occupationVariant,
          }
        : null,
    includeSignal: isSignalPieceType(piece.type),
    exit: matchingOption?.exit ?? null,
  };
}

function getTraversalFootprintWeight(state: string) {
  if (state === '0' || state === 'reserved') {
    return 1;
  }

  if (
    state === 't' ||
    state === 'b' ||
    state === 'blTbr' ||
    state === 'blTtr' ||
    state === 'blTmr' ||
    state === 'tlTtr' ||
    state === 'brAtl'
  ) {
    return 2;
  }

  if (state === 'tlTtrAblTbr') {
    return 2;
  }

  return 10;
}

function getTraversalPreferenceRank(state: string) {
  if (state === '0' || state === 'reserved') return 0;
  if (state === 't' || state === 'b') return 1;
  if (state === 'tlTtrAblTbr') return 2;
  if (state === 'blTbr' || state === 'blTtr' || state === 'blTmr') return 3;
  if (state === 'tlTtr' || state === 'brAtl') return 4;
  return 10;
}

function getTraversalSearchCost(pieceType: string, traversableState: string) {
  if (pieceType === 'crossoverSwitch') {
    return traversableState === 'blTtr' ? 2 : 1;
  }

  return 1;
}

function getSortedMatchingTraversalOptions(
  station: StationDocument,
  pieceId: string,
  entry: ExitPoint,
  directionSign: number,
  tiles: TileCatalog,
) {
  return staticRouteGeometry(
    station.layout,
    'getSortedMatchingTraversalOptions:' + JSON.stringify([pieceId, entry, directionSign]),
    () => calculateSortedMatchingTraversalOptions(station, pieceId, entry, directionSign, tiles),
  );
}

function calculateSortedMatchingTraversalOptions(
  station: StationDocument,
  pieceId: string,
  entry: ExitPoint,
  directionSign: number,
  tiles: TileCatalog,
) {
  return getTraversalOptions(station, pieceId, tiles)
    .filter((option) => toOffsetKey(option.entry) === toOffsetKey(entry))
    .filter((option) => {
      return (
        Math.sign(getTraversalEdgeStep(station, pieceId, option.exit)?.x ?? 0) === directionSign
      );
    })
    .sort((left, right) => {
      const weightDiff =
        getTraversalFootprintWeight(left.state) - getTraversalFootprintWeight(right.state);
      if (weightDiff !== 0) {
        return weightDiff;
      }

      const preferenceDiff =
        getTraversalPreferenceRank(left.state) - getTraversalPreferenceRank(right.state);
      if (preferenceDiff !== 0) {
        return preferenceDiff;
      }

      return left.state.localeCompare(right.state);
    });
}

function pushReservation(
  station: StationDocument,
  reservedMap: Record<string, ActiveTrainRouteOccupation>,
  pieceId: string,
  occupation: ActiveTrainRouteOccupation | null,
) {
  if (!occupation) {
    return;
  }

  const piece = station.layout.pieces[pieceId];
  if (piece?.state.groups.occupation?.state === 'occupied') {
    return;
  }

  reservedMap[pieceId] = occupation;
}

function pushStaticReservation(
  reservedMap: Record<string, ActiveTrainRouteOccupation>,
  pieceId: string,
  occupation: ActiveTrainRouteOccupation | null,
) {
  if (occupation) reservedMap[pieceId] = occupation;
}

function traceForwardToBoundary(
  station: StationDocument,
  startPieceId: string,
  startEntry: ExitPoint,
  directionSign: number,
  tiles: TileCatalog,
) {
  const trace = staticRoutePlan(
    station.layout,
    'traceForwardToBoundary:' + JSON.stringify([startPieceId, startEntry, directionSign]),
    () => calculateTraceForwardToBoundary(station, startPieceId, startEntry, directionSign, tiles),
  );
  return {
    ...trace,
    reservedOccupations: trace.reservedOccupations.filter(
      (occupation) =>
        station.layout.pieces[occupation.pieceId]?.state.groups.occupation?.state !== 'occupied',
    ),
  };
}

function calculateTraceForwardToBoundary(
  station: StationDocument,
  startPieceId: string,
  startEntry: ExitPoint,
  directionSign: number,
  tiles: TileCatalog,
) {
  const reservedMap: Record<string, ActiveTrainRouteOccupation> = {};
  const signalPieceIds: string[] = [];
  const debugSteps: RouteDebugStep[] = [];
  const visited = new Set<string>();

  let currentPieceId: string | null = startPieceId;
  let currentEntry: ExitPoint | null = startEntry;

  while (currentPieceId && currentEntry) {
    const visitedKey = `${currentPieceId}:${toOffsetKey(currentEntry)}`;
    if (visited.has(visitedKey)) {
      break;
    }
    visited.add(visitedKey);

    const piece = station.layout.pieces[currentPieceId];
    if (!piece) {
      break;
    }

    const option = getSortedMatchingTraversalOptions(
      station,
      currentPieceId,
      currentEntry,
      directionSign,
      tiles,
    )[0];

    if (!option) {
      break;
    }

    const occupation = isOccupiablePiece(station, currentPieceId, tiles)
      ? {
          pieceId: currentPieceId,
          state: option.occupationState,
          variant: option.occupationVariant,
        }
      : null;

    pushStaticReservation(reservedMap, currentPieceId, occupation);

    if (isSignalPieceType(piece.type)) {
      signalPieceIds.push(currentPieceId);
    }

    debugSteps.push(
      traversalDebugStep(station, currentPieceId, option, isSignalPieceType(piece.type), tiles),
    );

    const neighbor = getNeighborTraversal(station, currentPieceId, option.exit);
    if (!neighbor) {
      break;
    }

    currentPieceId = neighbor.pieceId;
    currentEntry = neighbor.entry;
  }

  return {
    reservedOccupations: Object.values(reservedMap),
    signalPieceIds,
    debugSteps,
  };
}

function tracePlatformToNextControl(
  station: StationDocument,
  startPieceId: string,
  startEntry: ExitPoint,
  directionSign: number,
  tiles: TileCatalog,
  stopAtShuntControls: boolean,
  requireDepartureSignalAfterTerminal = false,
  passedDepartureSignalAndButtonBeforeStart = false,
  continueToStationEdge = false,
) {
  const trace = staticRoutePlan(
    station.layout,
    'tracePlatformToNextControl:' +
      JSON.stringify([
        startPieceId,
        startEntry,
        directionSign,
        stopAtShuntControls,
        requireDepartureSignalAfterTerminal,
        passedDepartureSignalAndButtonBeforeStart,
        continueToStationEdge,
      ]),
    () =>
      calculateTracePlatformToNextControl(
        station,
        startPieceId,
        startEntry,
        directionSign,
        tiles,
        stopAtShuntControls,
        requireDepartureSignalAfterTerminal,
        passedDepartureSignalAndButtonBeforeStart,
        continueToStationEdge,
      ),
  );
  return {
    ...trace,
    reservedOccupations: trace.reservedOccupations.filter(
      (occupation) =>
        station.layout.pieces[occupation.pieceId]?.state.groups.occupation?.state !== 'occupied',
    ),
  };
}

function calculateTracePlatformToNextControl(
  station: StationDocument,
  startPieceId: string,
  startEntry: ExitPoint,
  directionSign: number,
  tiles: TileCatalog,
  stopAtShuntControls: boolean,
  requireDepartureSignalAfterTerminal = false,
  passedDepartureSignalAndButtonBeforeStart = false,
  continueToStationEdge = false,
) {
  const reservedMap: Record<string, ActiveTrainRouteOccupation> = {};
  const debugSteps: RouteDebugStep[] = [];
  const visited = new Set<string>();
  let currentPieceId: string | null = startPieceId;
  let currentEntry: ExitPoint | null = startEntry;
  let terminalPieceId: string | null = null;
  let failureReason: string | null = null;
  let previousPieceType: string | null = null;
  let passedDepartureSignalAndButton = passedDepartureSignalAndButtonBeforeStart;

  while (currentPieceId && currentEntry) {
    const visitedKey = `${currentPieceId}:${toOffsetKey(currentEntry)}`;
    if (visited.has(visitedKey)) {
      break;
    }
    visited.add(visitedKey);

    const piece = station.layout.pieces[currentPieceId];
    if (!piece || (stopAtShuntControls && isSignalPieceType(piece.type))) {
      break;
    }

    // A train button selects the arrival track, not its physical end. Keep
    // departure signals at danger and never choose an unrequested switch branch.
    if (continueToStationEdge) {
      if (piece.type === 'departureSignal' || piece.type === 'departureSignalNoOcp') {
        terminalPieceId = debugSteps.at(-1)?.pieceId ?? null;
        break;
      }
      if (piece.type.includes('Switch')) {
        failureReason = 'The entrance target must not pass a switch.';
        break;
      }
    }

    // An entrance target marks one platform only. Its continuation may end
    // at a departure-button/departure-signal pair, or at a buffer reached
    // through a departure signal and button in that order. It must never
    // choose a route through another shunt control, signal, or switch.
    if (
      requireDepartureSignalAfterTerminal &&
      (piece.type === 'buffer' || piece.type === 'bufferSignal')
    ) {
      if (passedDepartureSignalAndButton) {
        terminalPieceId = currentPieceId;
      } else {
        failureReason =
          'The entrance target may end at a buffer only after passing a departure signal and departure button.';
      }
      break;
    }

    if (
      requireDepartureSignalAfterTerminal &&
      (piece.type.includes('Switch') ||
        piece.type === 'shuntButton' ||
        piece.type === 'shuntButtonNoOcp' ||
        (isSignalPieceType(piece.type) &&
          piece.type !== 'departureSignal' &&
          piece.type !== 'departureSignalNoOcp'))
    ) {
      failureReason = 'The entrance target must not pass a shunt control, shunt signal, or switch.';
      break;
    }

    // A normal train route reserves through intermediate shunt controls until
    // the next departure control; a shunt route terminates at any route control.
    const isPlatformEndpoint = !continueToStationEdge && piece.type === 'departureButton';
    if (isPlatformEndpoint || (stopAtShuntControls && isRouteControlPieceType(piece.type))) {
      if (requireDepartureSignalAfterTerminal) {
        const nextNeighbor = getTrackSideNeighbor(station, currentPieceId, directionSign);
        const nextPiece = nextNeighbor ? station.layout.pieces[nextNeighbor.pieceId] : null;
        const isDepartureSignal =
          nextPiece?.type === 'departureSignal' || nextPiece?.type === 'departureSignalNoOcp';
        const followsDepartureSignal =
          previousPieceType === 'departureSignal' || previousPieceType === 'departureSignalNoOcp';

        if (followsDepartureSignal && !isDepartureSignal) {
          // A buffer may be separated from this opposite-direction
          // signal/button pair by ordinary track sections.
          passedDepartureSignalAndButton = true;
        } else if (!isDepartureSignal) {
          failureReason =
            'The entrance target must end at a departure button followed by a departure signal, or at a buffer after passing a departure signal and button.';
          break;
        } else {
          terminalPieceId = currentPieceId;
          if (isOccupiablePiece(station, currentPieceId, tiles)) {
            pushStaticReservation(reservedMap, currentPieceId, {
              pieceId: currentPieceId,
              state: 'reserved',
              variant: 'normal',
            });
          }
          break;
        }
      }
      if (!requireDepartureSignalAfterTerminal) {
        terminalPieceId = currentPieceId;
      }
      if (
        !requireDepartureSignalAfterTerminal &&
        isOccupiablePiece(station, currentPieceId, tiles)
      ) {
        pushStaticReservation(reservedMap, currentPieceId, {
          pieceId: currentPieceId,
          state: 'reserved',
          variant: 'normal',
        });
      }
      if (!requireDepartureSignalAfterTerminal) {
        break;
      }
    }

    const option = getSortedMatchingTraversalOptions(
      station,
      currentPieceId,
      currentEntry,
      directionSign,
      tiles,
    )[0];
    if (!option) {
      break;
    }

    const occupation = isOccupiablePiece(station, currentPieceId, tiles)
      ? {
          pieceId: currentPieceId,
          state: option.occupationState,
          variant: option.occupationVariant,
        }
      : null;
    pushStaticReservation(reservedMap, currentPieceId, occupation);

    debugSteps.push(traversalDebugStep(station, currentPieceId, option, false, tiles));
    if (continueToStationEdge) terminalPieceId = currentPieceId;

    const neighbor = getNeighborTraversal(station, currentPieceId, option.exit);
    if (!neighbor) {
      break;
    }
    previousPieceType = piece.type;
    currentPieceId = neighbor.pieceId;
    currentEntry = neighbor.entry;
  }

  return {
    reservedOccupations: Object.values(reservedMap),
    debugSteps,
    terminalPieceId,
    failureReason,
  };
}

function isTrackPieceType(pieceType: string) {
  return pieceType.startsWith('track');
}

function isForwardShuntTailPieceType(pieceType: string) {
  return (
    isTrackPieceType(pieceType) || pieceType === 'shuntButton' || pieceType === 'shuntButtonNoOcp'
  );
}

function traceShuntTargetTrackTail(
  station: StationDocument,
  startPieceId: string,
  startEntry: ExitPoint,
  directionSign: number,
  tiles: TileCatalog,
) {
  const trace = staticRoutePlan(
    station.layout,
    'traceShuntTargetTrackTail:' + JSON.stringify([startPieceId, startEntry, directionSign]),
    () =>
      calculateTraceShuntTargetTrackTail(station, startPieceId, startEntry, directionSign, tiles),
  );
  return {
    ...trace,
    reservedOccupations: trace.reservedOccupations.filter(
      (occupation) =>
        station.layout.pieces[occupation.pieceId]?.state.groups.occupation?.state !== 'occupied',
    ),
  };
}

function calculateTraceShuntTargetTrackTail(
  station: StationDocument,
  startPieceId: string,
  startEntry: ExitPoint,
  directionSign: number,
  tiles: TileCatalog,
) {
  const reservedMap: Record<string, ActiveTrainRouteOccupation> = {};
  const debugSteps: RouteDebugStep[] = [];
  const visited = new Set<string>();
  let currentPieceId: string | null = startPieceId;
  let currentEntry: ExitPoint | null = startEntry;

  while (currentPieceId && currentEntry) {
    const visitedKey = `${currentPieceId}:${toOffsetKey(currentEntry)}`;
    if (visited.has(visitedKey)) {
      break;
    }
    visited.add(visitedKey);

    const piece = station.layout.pieces[currentPieceId];
    // A shunt route ends at its selected button. Its tail protection may cover
    // contiguous track and forward shunt buttons only; every other tile type
    // is a boundary, irrespective of a signal's facing direction.
    if (!piece || !isForwardShuntTailPieceType(piece.type)) {
      break;
    }

    const option = getSortedMatchingTraversalOptions(
      station,
      currentPieceId,
      currentEntry,
      directionSign,
      tiles,
    )[0];
    if (!option) {
      break;
    }

    const occupation = isOccupiablePiece(station, currentPieceId, tiles)
      ? {
          pieceId: currentPieceId,
          state: option.occupationState,
          variant: option.occupationVariant,
        }
      : null;
    pushStaticReservation(reservedMap, currentPieceId, occupation);
    debugSteps.push(traversalDebugStep(station, currentPieceId, option, false, tiles));

    const neighbor = getNeighborTraversal(station, currentPieceId, option.exit);
    if (!neighbor) {
      break;
    }
    currentPieceId = neighbor.pieceId;
    currentEntry = neighbor.entry;
  }

  return {
    reservedOccupations: Object.values(reservedMap),
    debugSteps,
  };
}

function traceBackwardToBoundary(
  station: StationDocument,
  startPieceId: string,
  exitToStation: ExitPoint,
  directionSign: number,
  tiles: TileCatalog,
) {
  const trace = staticRoutePlan(
    station.layout,
    'traceBackwardToBoundary:' + JSON.stringify([startPieceId, exitToStation, directionSign]),
    () =>
      calculateTraceBackwardToBoundary(station, startPieceId, exitToStation, directionSign, tiles),
  );
  return {
    ...trace,
    reservedOccupations: trace.reservedOccupations.filter(
      (occupation) =>
        station.layout.pieces[occupation.pieceId]?.state.groups.occupation?.state !== 'occupied',
    ),
  };
}

function calculateTraceBackwardToBoundary(
  station: StationDocument,
  startPieceId: string,
  exitToStation: ExitPoint,
  directionSign: number,
  tiles: TileCatalog,
) {
  const reservedMap: Record<string, ActiveTrainRouteOccupation> = {};
  const signalPieceIds: string[] = [];
  const debugSteps: RouteDebugStep[] = [];
  const visited = new Set<string>();

  let currentPieceId: string | null = startPieceId;
  let currentExit: ExitPoint | null = exitToStation;

  while (currentPieceId && currentExit) {
    const exitToMatch = currentExit;
    const pieceId = currentPieceId;
    const visitedKey = `${pieceId}:${toOffsetKey(exitToMatch)}`;
    if (visited.has(visitedKey)) {
      break;
    }
    visited.add(visitedKey);

    const piece = station.layout.pieces[pieceId];
    if (!piece) {
      break;
    }

    const option = getTraversalOptions(station, pieceId, tiles)
      .filter((candidate) => toOffsetKey(candidate.exit) === toOffsetKey(exitToMatch))
      .filter((candidate) => {
        return (
          Math.sign(getTraversalEdgeStep(station, pieceId, candidate.exit)?.x ?? 0) ===
          directionSign
        );
      })
      .sort((left, right) => {
        const weightDiff =
          getTraversalFootprintWeight(left.state) - getTraversalFootprintWeight(right.state);
        if (weightDiff !== 0) {
          return weightDiff;
        }

        const preferenceDiff =
          getTraversalPreferenceRank(left.state) - getTraversalPreferenceRank(right.state);
        if (preferenceDiff !== 0) {
          return preferenceDiff;
        }

        return left.state.localeCompare(right.state);
      })[0];

    if (!option) {
      break;
    }

    const occupation = isOccupiablePiece(station, pieceId, tiles)
      ? {
          pieceId,
          state: option.occupationState,
          variant: option.occupationVariant,
        }
      : null;

    pushStaticReservation(reservedMap, pieceId, occupation);

    if (isSignalPieceType(piece.type)) {
      signalPieceIds.push(pieceId);
    }

    debugSteps.push(
      traversalDebugStep(station, pieceId, option, isSignalPieceType(piece.type), tiles),
    );

    const neighbor = getAdjacentTraversal(station, pieceId, option.entry);
    if (!neighbor) {
      break;
    }

    currentPieceId = neighbor.pieceId;
    currentExit = neighbor.exitToSource;
  }

  return {
    reservedOccupations: Object.values(reservedMap),
    signalPieceIds,
    debugSteps,
  };
}

function endsAtOpenLine(
  station: StationDocument,
  path: ActiveTrainRoute['path'],
  direction: RuntimeRouteDirection,
) {
  const edge = direction === 'left-to-right' ? station.layout.width - 1 : 0;
  const last = path.at(-1);
  if (!last || getPieceAnchor(station.layout, last.pieceId).x !== edge) return false;
  const boundary = path.findIndex((step) => {
    const piece = station.layout.pieces[step.pieceId];
    return (
      piece.signalRole === 'route' &&
      getSignalFacingDirection(piece.type, piece.rotation) !== direction
    );
  });
  return (
    boundary > 0 &&
    path.slice(boundary + 1).every((step) => {
      const type = station.layout.pieces[step.pieceId].type;
      return (
        type === 'departureButton' ||
        [
          'track',
          'trackNoOcp',
          'trackSign',
          'trackSignNoOcp',
          'trackDiagonalLong',
          'trackDiagonalLongNoOcp',
        ].includes(type)
      );
    })
  );
}

function canDepartThroughLineblock(station: StationDocument, premainSignalPieceId: string) {
  const premainState = station.runtime.premainSignalStates[premainSignalPieceId];
  if (!premainState) {
    // A premain without a connected lineblock is an uncontrolled station edge.
    // Its entrance and departure routes must not inherit lineblock restrictions.
    return true;
  }

  const lineblockPiece = station.layout.pieces[premainState.linkedLineblockPieceId];
  if (!lineblockPiece || premainState.withoutTzz === true) return true;
  const lineblockState = lineblockPiece?.state.groups.lineblock?.state ?? 'default';

  return lineblockState === 'sendingFree';
}

/** A through entrance has an outbound boundary in addition to its source approach. */
export function getOutboundRoutePremainPieceId(
  station: StationDocument,
  route: Pick<ActiveTrainRoute, 'routeClass' | 'sourcePieceId' | 'signalPieceIds'>,
) {
  if (route.routeClass === 'shunt') return null;
  return (
    route.signalPieceIds.find(
      (pieceId) =>
        isPremainSignalPieceType(station.layout.pieces[pieceId]?.type) &&
        pieceId !== route.sourcePieceId,
    ) ?? null
  );
}

export type SignalRoutePlan = {
  nextSignalPieceId: string | null;
  clearsStation: boolean;
  announcesNext?: boolean;
};

type NormalSignalAspect = 'danger' | 'caution' | 'departure';

function getPlatformRouteKey(
  station: StationDocument,
  route: ActiveTrainRoute,
  tiles: TileCatalog,
) {
  return staticRouteGeometry(
    station.layout,
    'getPlatformRouteKey:' +
      JSON.stringify([
        route.routeClass === 'platform-to-premain' ? route.sourcePieceId : route.targetPieceId,
        route.direction,
      ]),
    () => calculatePlatformRouteKey(station, route, tiles),
  );
}

function calculatePlatformRouteKey(
  station: StationDocument,
  route: ActiveTrainRoute,
  tiles: TileCatalog,
) {
  const platformEndpointId =
    route.routeClass === 'platform-to-premain' ? route.sourcePieceId : route.targetPieceId;
  if (!station.layout.pieces[platformEndpointId]) {
    return null;
  }

  const platformStart = getPlatformTrackNeighbor(station, platformEndpointId);
  if (!platformStart) {
    return null;
  }

  const connectedPieces = new Set([platformEndpointId]);
  const visited = new Set<string>();
  const queue: RouteEndpointTraversal[] = [platformStart];

  while (queue.length > 0) {
    const current = queue.shift();
    if (!current) {
      break;
    }

    const visitedKey = `${current.pieceId}:${toOffsetKey(current.entry)}`;
    if (visited.has(visitedKey)) {
      continue;
    }
    visited.add(visitedKey);

    const piece = station.layout.pieces[current.pieceId];
    if (!piece || isSignalPieceType(piece.type)) {
      continue;
    }

    connectedPieces.add(current.pieceId);
    if (isRouteControlPieceType(piece.type)) {
      continue;
    }

    getTraversalOptions(station, current.pieceId, tiles)
      .filter((option) => toOffsetKey(option.entry) === toOffsetKey(current.entry))
      .forEach((option) => {
        const neighbor = getNeighborTraversal(station, current.pieceId, option.exit);
        if (neighbor) {
          queue.push(neighbor);
        }
      });
  }

  return `${Array.from(connectedPieces).sort().join('|')}:${route.direction}`;
}

function getOrderedFacingSignals(station: StationDocument, route: ActiveTrainRoute) {
  const directionSign = normalizeDirection(route.direction);
  return Array.from(new Set(route.signalPieceIds))
    .filter((pieceId) => {
      const piece = station.layout.pieces[pieceId];
      return (
        piece?.state.groups.signal &&
        piece.type !== 'shuntSignal' &&
        (!isPremainSignalPieceType(piece.type) || pieceId === route.sourcePieceId) &&
        getSignalFacingDirection(piece.type, piece.rotation) === route.direction
      );
    })
    .sort((leftId, rightId) => {
      const leftIndex = route.path.findIndex((step) => step.pieceId === leftId);
      const rightIndex = route.path.findIndex((step) => step.pieceId === rightId);
      if (leftIndex >= 0 && rightIndex >= 0) return leftIndex - rightIndex;
      return (
        (getPieceCenter(station.layout, leftId).x - getPieceCenter(station.layout, rightId).x) *
        directionSign
      );
    });
}

/** Resolve physical signal wiring without consulting active routes or switch alignment. */
export function getPremainEntryLinks(station: StationDocument, tiles: TileCatalog) {
  return staticRouteGeometry(station.layout, 'getPremainEntryLinks:' + JSON.stringify([]), () =>
    calculatePremainEntryLinks(station, tiles),
  );
}

/** Trace only the physical approach outside an entry; branching needs explicit authoring. */
export function getApproachDetectionSections(
  station: StationDocument,
  entryId: string,
  tiles: TileCatalog,
  inside = false,
) {
  const entry = station.layout.pieces[entryId];
  const direction = entry && getSignalFacingDirection(entry.type, entry.rotation);
  if (!direction) return null;
  let current = {
    pieceId: entryId,
    entry: { x: (direction === 'left-to-right' ? 1 : -1) * (inside ? -1 : 1), y: 0 },
  };
  const sections: string[] = [];
  const visited = new Set<string>();
  while (!visited.has(current.pieceId)) {
    visited.add(current.pieceId);
    if (
      current.pieceId !== entryId &&
      station.layout.pieces[current.pieceId]?.state.groups.occupation
    )
      sections.push(current.pieceId);
    if (inside && sections.length) return sections;
    const options = getTraversalOptions(station, current.pieceId, tiles).filter(
      (option) => toOffsetKey(option.entry) === toOffsetKey(current.entry),
    );
    const exits = new Map(options.map((option) => [toOffsetKey(option.exit), option.exit]));
    if (exits.size > 1) return null;
    const exit = [...exits.values()][0];
    const next = exit ? getNeighborTraversal(station, current.pieceId, exit) : null;
    if (!next) return sections;
    current = next;
  }
  return null;
}

/** PN resolves only the unique entry signal on this approach, independently of routes. */
export function getPremainEntrySignal(
  station: StationDocument,
  premainSignalPieceId: string,
  tiles: TileCatalog,
): string | null {
  return getPremainEntryLinks(station, tiles).get(premainSignalPieceId) ?? null;
}

function calculatePremainEntryLinks(station: StationDocument, tiles: TileCatalog) {
  const links = new Map<string, string>();
  Object.entries(station.layout.pieces).forEach(([premainId, piece]) => {
    if (!isPremainSignalPieceType(piece.type)) return;
    const direction = getSignalFacingDirection(piece.type, piece.rotation);
    if (!direction) return;
    const queue = [
      { pieceId: premainId, entry: { x: direction === 'left-to-right' ? -1 : 1, y: 0 } },
    ];
    const visited = new Set<string>();
    const entries = new Set<string>();
    while (queue.length) {
      const current = queue.pop()!;
      const key = `${current.pieceId}:${toOffsetKey(current.entry)}`;
      if (visited.has(key)) continue;
      visited.add(key);
      const candidate = station.layout.pieces[current.pieceId];
      if (!candidate) continue;
      if (
        current.pieceId !== premainId &&
        isSignalPieceType(candidate.type) &&
        getSignalFacingDirection(candidate.type, candidate.rotation) === direction
      ) {
        if (candidate.type === 'entrySignal' || candidate.type === 'entrySignalNoOcp')
          entries.add(current.pieceId);
        continue;
      }
      getTraversalOptions(station, current.pieceId, tiles)
        .filter((option) => toOffsetKey(option.entry) === toOffsetKey(current.entry))
        .forEach((option) => {
          const next = getNeighborTraversal(station, current.pieceId, option.exit);
          if (next) queue.push(next);
        });
    }
    if (entries.size === 1) links.set(premainId, [...entries][0]);
  });
  return links;
}

export function buildSignalRoutePlans(
  station: StationDocument,
  routes: ActiveTrainRoute[],
  tiles: TileCatalog,
) {
  const cancellingRouteIds = new Set(
    Object.values(station.runtime.pendingActions)
      .filter(
        (action) => action.type === 'route:cancel-normal' || action.type === 'route:cancel-shunt',
      )
      .map((action) => action.payload.routeId)
      .filter((routeId): routeId is string => typeof routeId === 'string'),
  );
  const normalRoutes = routes.filter(
    (route) => route.routeType === 'normal' && !cancellingRouteIds.has(route.id),
  );
  const orderedSignalsByRoute = new Map<string, string[]>();
  const outboundStartByPlatform = new Map<string, string>();

  normalRoutes.forEach((route) => {
    const orderedSignals = getOrderedFacingSignals(station, route);
    orderedSignalsByRoute.set(route.id, orderedSignals);

    const platformKey = getPlatformRouteKey(station, route, tiles);
    if (route.routeClass === 'platform-to-premain' && platformKey && orderedSignals[0]) {
      outboundStartByPlatform.set(platformKey, orderedSignals[0]);
    }
  });

  const plans = new Map<string, SignalRoutePlan>();
  normalRoutes.forEach((route) => {
    const orderedSignals = orderedSignalsByRoute.get(route.id) ?? [];
    orderedSignals.forEach((pieceId, index) => {
      if (route.passedSignalPieceIds.includes(pieceId)) {
        return;
      }

      const nextSignalPieceId = orderedSignals[index + 1] ?? null;
      if (nextSignalPieceId) {
        plans.set(pieceId, { nextSignalPieceId, clearsStation: false });
        return;
      }

      const platformKey = getPlatformRouteKey(station, route, tiles);
      // An arrival can retain the near-end button in targetPieceId even
      // when its locked path ends at a facing intermediate signal.
      const target =
        route.routeClass === 'signal-to-signal' || route.routeClass === 'premain-to-platform'
          ? (route.path.at(-1)?.pieceId ?? route.targetPieceId)
          : route.targetPieceId;
      const facing = getFacingMainRouteTarget(station, target, route.direction);
      plans.set(pieceId, {
        nextSignalPieceId: facing
          ? facing
          : route.routeClass === 'premain-to-platform' && platformKey
            ? (outboundStartByPlatform.get(platformKey) ?? null)
            : null,
        clearsStation:
          route.routeClass === 'platform-to-premain' ||
          getOutboundRoutePremainPieceId(station, route) !== null,
      });
    });
  });

  for (const [pieceId, plan] of plans) {
    const piece = station.layout.pieces[pieceId];
    if (piece?.signalRole === 'route') plan.announcesNext = piece.signalAnnouncesNext !== false;
  }
  return plans;
}

function resolveSignalAspect(
  pieceId: string,
  plans: Map<string, SignalRoutePlan>,
  resolved: Map<string, NormalSignalAspect>,
  resolving: Set<string>,
): NormalSignalAspect {
  const existing = resolved.get(pieceId);
  if (existing) {
    return existing;
  }

  const plan = plans.get(pieceId);
  if (!plan) {
    return 'danger';
  }

  if (plan.clearsStation || plan.announcesNext === false) {
    resolved.set(pieceId, 'departure');
    return 'departure';
  }

  if (!plan.nextSignalPieceId || resolving.has(pieceId)) {
    resolved.set(pieceId, 'caution');
    return 'caution';
  }

  resolving.add(pieceId);
  const nextAspect = resolveSignalAspect(plan.nextSignalPieceId, plans, resolved, resolving);
  resolving.delete(pieceId);

  const aspect = nextAspect === 'danger' ? 'caution' : 'departure';
  resolved.set(pieceId, aspect);
  return aspect;
}

type CrossoverBranchStatus = 'reserved' | 'occupied';

type CrossoverBranches = {
  top?: CrossoverBranchStatus;
  bottom?: CrossoverBranchStatus;
};

export function crossoverTraversalStatesConflict(leftState: string, rightState: string) {
  const getBranch = (state: string) => {
    if (state === 't') return 'top';
    if (state === 'b') return 'bottom';
    if (state === 'tlTtrAblTbr') return 'both';
    return 'diagonal';
  };
  const leftBranch = getBranch(leftState);
  const rightBranch = getBranch(rightState);

  return !(
    (leftBranch === 'top' && rightBranch === 'bottom') ||
    (leftBranch === 'bottom' && rightBranch === 'top')
  );
}

function getCrossoverBranches(occupation: ActiveTrainRouteOccupation): CrossoverBranches | null {
  if (occupation.state === 't') {
    return { top: occupation.variant === 'occupied' ? 'occupied' : 'reserved' };
  }

  if (occupation.state === 'b') {
    return { bottom: occupation.variant === 'occupied' ? 'occupied' : 'reserved' };
  }

  if (occupation.state === 'blTtr') {
    const status = occupation.variant === 'occupied' ? 'occupied' : 'reserved';
    return { top: status, bottom: status };
  }

  if (occupation.state !== 'tlTtrAblTbr') {
    return null;
  }

  if (occupation.variant === 'topOccupiedBottomReserved') {
    return { top: 'occupied', bottom: 'reserved' };
  }

  if (occupation.variant === 'topReservedBottomOccupied') {
    return { top: 'reserved', bottom: 'occupied' };
  }

  const status = occupation.variant === 'occupied' ? 'occupied' : 'reserved';
  return { top: status, bottom: status };
}

function mergeBranchStatus(
  current: CrossoverBranchStatus | undefined,
  incoming: CrossoverBranchStatus | undefined,
) {
  if (current === 'occupied' || incoming === 'occupied') {
    return 'occupied' as const;
  }

  return current ?? incoming;
}

function mergeCrossoverOccupations(
  current: ActiveTrainRouteOccupation,
  incoming: ActiveTrainRouteOccupation,
) {
  // A diagonal locks both roads, but its lamps follow the diagonal. Only independent
  // straight traversals need to be combined into a two-row indication.
  if (current.state === 'blTtr' && incoming.state === 'blTtr') {
    return current.variant === 'occupied' ? current : incoming;
  }
  const currentBranches = getCrossoverBranches(current);
  const incomingBranches = getCrossoverBranches(incoming);
  if (!currentBranches || !incomingBranches) {
    return incoming;
  }

  const top = mergeBranchStatus(currentBranches.top, incomingBranches.top);
  const bottom = mergeBranchStatus(currentBranches.bottom, incomingBranches.bottom);

  if (top && bottom) {
    const variant =
      top === 'occupied' && bottom === 'occupied'
        ? 'occupied'
        : top === 'occupied'
          ? 'topOccupiedBottomReserved'
          : bottom === 'occupied'
            ? 'topReservedBottomOccupied'
            : 'reserved';
    return {
      pieceId: incoming.pieceId,
      state: 'tlTtrAblTbr',
      variant,
    };
  }

  return {
    pieceId: incoming.pieceId,
    state: top ? 't' : 'b',
    variant: top ?? bottom ?? 'reserved',
  };
}

function isTraversalBlocked(
  station: StationDocument,
  pieceId: string,
  requiredOccupationState?: string,
) {
  const piece = station.layout.pieces[pieceId];
  // Reservations are exclusive regardless of direction. Consult persisted routes
  // as well as their visual projection, which need not have been applied yet.
  const reservations = Object.values(station.runtime.activeTrainRoutes).flatMap((route) =>
    route.reservedOccupations.filter((reservation) => reservation.pieceId === pieceId),
  );
  if (
    reservations.some(
      (reservation) =>
        piece?.type !== 'crossoverSwitch' ||
        crossoverTraversalStatesConflict(reservation.state, requiredOccupationState ?? 'reserved'),
    )
  )
    return true;
  const selection = piece?.state.groups.occupation;
  if (!piece || !selection) {
    return false;
  }

  const current: ActiveTrainRouteOccupation = {
    pieceId,
    state: selection.state,
    variant: selection.variant,
  };
  if (selection.state === 'default') return false;

  if (piece.type !== 'crossoverSwitch') {
    return true;
  }

  const required: ActiveTrainRouteOccupation = {
    pieceId,
    state: requiredOccupationState ?? 'reserved',
    variant: 'reserved',
  };
  const currentBranches = getCrossoverBranches(current);
  const requiredBranches = getCrossoverBranches(required);
  if (!currentBranches || !requiredBranches) {
    return true;
  }

  return (
    (requiredBranches.top !== undefined && currentBranches.top !== undefined) ||
    (requiredBranches.bottom !== undefined && currentBranches.bottom !== undefined)
  );
}

/** Recheck under the session mutation lock immediately before persisting a route. */
export function assertRouteReservationsAvailable(
  station: StationDocument,
  reservations: readonly ActiveTrainRouteOccupation[],
) {
  if (
    reservations.some((reservation) =>
      isTraversalBlocked(station, reservation.pieceId, reservation.state),
    )
  )
    throw new Error('No valid route could be found for the selected endpoints.');
}

export function applyActiveRouteVisualState(station: StationDocument, tiles: TileCatalog) {
  const pieces = station.layout.pieces;

  Object.values(pieces).forEach((piece) => {
    if (piece.state.groups.button) {
      piece.state.groups.button = {
        state: 'default',
        variant: 'normal',
      };
    }

    if (piece.state.groups.signal) {
      piece.state.groups.signal = {
        state: tiles[piece.type]?.groups?.signal?.defaultState ?? 'default',
        variant: 'normal',
      };
    }

    if (piece.state.groups.occupation) {
      piece.state.groups.occupation = {
        state: 'default',
        variant: 'normal',
      };
    }
  });

  const routes = Object.values(station.runtime.activeTrainRoutes);
  const mergedOccupations = new Map<string, ActiveTrainRouteOccupation>();
  routes.forEach((route) => {
    route.reservedOccupations.forEach((occupation) => {
      const piece = pieces[occupation.pieceId];
      if (!piece?.state.groups.occupation) {
        return;
      }

      const current = mergedOccupations.get(occupation.pieceId);
      mergedOccupations.set(
        occupation.pieceId,
        current && piece.type === 'crossoverSwitch'
          ? mergeCrossoverOccupations(current, occupation)
          : occupation,
      );
    });
  });

  mergedOccupations.forEach((occupation) => {
    const piece = pieces[occupation.pieceId];
    if (piece?.state.groups.occupation) {
      piece.state.groups.occupation = {
        state: occupation.state,
        variant: occupation.variant,
      };
    }
  });

  const signalled = routes.filter(route => !crossingHeld(station, route));
  const signalPlans = buildSignalRoutePlans(station, signalled, tiles);
  const resolvedAspects = new Map<string, NormalSignalAspect>();
  signalPlans.forEach((_, pieceId) => {
    const piece = pieces[pieceId];
    if (!piece?.state.groups.signal) {
      return;
    }

    piece.state.groups.signal = {
      state:
        isMainRouteSignal(piece) &&
        resolveSignalAspect(pieceId, signalPlans, resolvedAspects, new Set()) === 'caution'
          ? 'departure'
          : resolveSignalAspect(pieceId, signalPlans, resolvedAspects, new Set()),
      variant: 'normal',
    };
  });

  signalled
    .filter((route) => route.routeType === 'shunt')
    .forEach((route) => {
      const cancelQueued = Object.values(station.runtime.pendingActions).some(
        (action) =>
          (action.type === 'route:cancel-normal' || action.type === 'route:cancel-shunt') &&
          action.payload.routeId === route.id,
      );
      if (cancelQueued) {
        return;
      }
      route.signalPieceIds.forEach((pieceId) => {
        const piece = pieces[pieceId];
        if (
          route.passedSignalPieceIds.includes(pieceId) ||
          !piece?.state.groups.signal ||
          piece.type === 'premainSignal' ||
          piece.type === 'premainSignalNoOcp' ||
          getSignalFacingDirection(piece.type, piece.rotation) !== route.direction
        ) {
          return;
        }

        piece.state.groups.signal = {
          state: 'shunt',
          variant: 'normal',
        };
      });
    });
}

export function applyTrainOccupationVisualState(
  station: StationDocument,
  occupiedSensors: Array<{ pieceId: string; occupationState: string }>,
) {
  occupiedSensors.forEach((sensor) => {
    const piece = station.layout.pieces[sensor.pieceId];
    if (!piece?.state.groups.occupation) {
      return;
    }

    const incoming: ActiveTrainRouteOccupation = {
      pieceId: sensor.pieceId,
      state: sensor.occupationState,
      variant: sensor.occupationState === 'occupied' ? 'normal' : 'occupied',
    };
    const current: ActiveTrainRouteOccupation = {
      pieceId: sensor.pieceId,
      state: piece.state.groups.occupation.state,
      variant: piece.state.groups.occupation.variant,
    };
    const occupation =
      piece.type === 'crossoverSwitch' ? mergeCrossoverOccupations(current, incoming) : incoming;

    piece.state.groups.occupation = {
      state: occupation.state,
      variant: occupation.variant,
    };
  });
}

/** Synchronous callers share the exact same search and ordering as background preparation. */
export function buildRouteFromSelection(
  ...args: Parameters<typeof searchRouteFromSelection>
): StationRouteBuildResult {
  const search = searchRouteFromSelection(...args);
  let step = search.next();
  while (!step.done) step = search.next();
  return step.value;
}

/** Yield between small batches so runtime preparation can give the server event loop time. */
export function* searchRouteFromSelection(
  sourceStation: StationDocument,
  sourcePieceId: string,
  targetPieceId: string,
  tiles: TileCatalog,
  routeType: RuntimeRouteType = 'normal',
  validateRuntimeAvailability = true,
  targetControl: 'normal' | 'shunt' = 'normal',
  cacheRuntimeGeometry = hasRuntimeRouteGeometry(sourceStation.layout),
): Generator<void, StationRouteBuildResult> {
  const station = {
    ...sourceStation,
    layout: indexRouteGeometry(
      sourceStation.layout,
      cacheRuntimeGeometry
        ? JSON.stringify([sourceStation.sessionId, sourceStation.stationId])
        : undefined,
      tiles,
    ),
  };
  if (!cacheRuntimeGeometry || !validateRuntimeAvailability) {
    return (yield* searchRoute(
      station,
      sourcePieceId,
      targetPieceId,
      tiles,
      routeType,
      validateRuntimeAvailability,
      targetControl,
    )).route;
  }
  const key =
    'candidate:' + JSON.stringify([sourcePieceId, targetPieceId, routeType, targetControl]);
  let candidate = getStaticRoutePlan<StaticRouteCandidate>(station.layout, key);
  if (!candidate) {
    // Derive geometry without letting today's train positions or fixed handles
    // decide which candidate is cached for the rest of the session.
    const pieces = Object.fromEntries(
      Object.entries(station.layout.pieces).map(([id, piece]) => {
        const groups = { ...piece.state.groups };
        if (groups.occupation) groups.occupation = { state: 'default', variant: 'normal' };
        if (groups.switch) groups.switch = { state: 'default', variant: 'normal' };
        return [id, { ...piece, state: { ...piece.state, groups } }];
      }),
    );
    const staticStation = {
      ...station,
      layout: indexRouteGeometry(
        { ...station.layout, pieces },
        JSON.stringify([station.sessionId, station.stationId]),
        tiles,
      ),
    };
    try {
      const result = yield* searchRoute(
        staticStation,
        sourcePieceId,
        targetPieceId,
        tiles,
        routeType,
        false,
        targetControl,
      );
      candidate = routeCandidateFromPrefix(result.prefix);
    } catch (error) {
      if (!(error instanceof Error)) throw error;
      candidate =
        error instanceof RouteSearchExhaustedError
          ? { unreachable: true }
          : error instanceof RouteTargetGeometryError
            ? routeCandidateFromPrefix(error.prefix)
            : { requiresLiveSearch: true };
    }
    setStaticRoutePlan(station.layout, key, candidate);
  }
  if ('unreachable' in candidate) throw new RouteSearchExhaustedError();
  if ('requiresLiveSearch' in candidate)
    return (yield* searchRoute(
      station,
      sourcePieceId,
      targetPieceId,
      tiles,
      routeType,
      true,
      targetControl,
    )).route;
  try {
    return (yield* searchRoute(
      station,
      sourcePieceId,
      targetPieceId,
      tiles,
      routeType,
      true,
      targetControl,
      candidate.traversals,
    )).route;
  } catch (error) {
    if (
      !(error instanceof Error) ||
      error.message !== 'No valid route could be found for the selected endpoints.'
    )
      throw error;
    // A cached geometric candidate is only a shortcut. Live blockage/locks must
    // still allow the ordinary search to find another valid route in its original order.
    return (yield* searchRoute(
      station,
      sourcePieceId,
      targetPieceId,
      tiles,
      routeType,
      true,
      targetControl,
    )).route;
  }
}

type StaticRouteCandidate =
  | { traversals: ReadonlyMap<string, { state: string; exit: string }> }
  | { unreachable: true }
  | { requiresLiveSearch: true };

function routeCandidateFromPrefix(prefix: readonly RouteDebugStep[]): StaticRouteCandidate {
  return {
    traversals: new Map(
      prefix.map((step) => [
        `${step.pieceId}:${step.entry}`,
        { state: step.traversableState, exit: step.exit },
      ]),
    ),
  };
}

class RouteTargetGeometryError extends Error {
  constructor(
    message: string,
    readonly prefix: RouteDebugStep[],
  ) {
    super(message);
  }
}

class RouteSearchExhaustedError extends Error {
  constructor() {
    super('No valid route could be found for the selected endpoints.');
  }
}

function* searchRoute(
  station: StationDocument,
  sourcePieceId: string,
  targetPieceId: string,
  tiles: TileCatalog,
  routeType: RuntimeRouteType,
  validateRuntimeAvailability: boolean,
  targetControl: 'normal' | 'shunt',
  preferredTraversals?: ReadonlyMap<string, { state: string; exit: string }>,
): Generator<void, { route: StationRouteBuildResult; prefix: RouteDebugStep[] }> {
  const sourcePiece = station.layout.pieces[sourcePieceId];
  const targetPiece = station.layout.pieces[targetPieceId];

  if (!sourcePiece || !targetPiece) {
    throw new Error('Route endpoints were not found.');
  }
  const sourceIsMain = isMainRouteSignal(sourcePiece);
  const targetIsMain = isMainRouteSignal(targetPiece);
  const startsAtPremain = isPremainSignalPieceType(sourcePiece.type);
  const direction = getRouteDirection(station, sourcePieceId, targetPieceId);
  // A cestove source can select the near end of a platform like an entry.
  // Resolve only the straight platform up to its far control. The ordinary
  // signal-to-signal search then checks and locks the complete path.
  const sourceSignal = sourceIsMain
    ? sourcePiece
    : sourcePiece.type === 'departureButton'
      ? station.layout.pieces[findAdjacentDepartureSignal(station, sourcePieceId) ?? '']
      : undefined;
  if (
    routeType === 'normal' &&
    sourceSignal?.signalRole === 'route' &&
    (targetIsMain || targetPiece.type === 'departureButton' ||
      (['shuntButton', 'shuntButtonNoOcp'].includes(targetPiece.type) &&
        targetPiece.routeControlMode !== 'train' &&
        isShuntSignalPieceType(station.layout.pieces[getTrackSideNeighbor(station, targetPieceId, -normalizeDirection(direction))?.pieceId ?? '']?.type))) &&
    !getFacingMainRouteTarget(station, targetPieceId, direction)
  ) {
    const sign = normalizeDirection(direction);
    const buttonId = targetIsMain
      ? getTrackSideNeighbor(station, targetPieceId, sign)?.pieceId
      : targetPieceId;
    if (!buttonId || (targetIsMain && station.layout.pieces[buttonId]?.type !== 'departureButton'))
      throw new Error('Missing platform control beside the selected signal.');
    const start = getAdjacentTraversal(station, buttonId, { x: sign, y: 0 });
    if (!start) throw new Error('Missing platform track.');
    const platform = tracePlatformToNextControl(
      station,
      start.pieceId,
      start.entryFromSource,
      sign,
      tiles,
      false,
      true,
    );
    const end = platform.terminalPieceId;
    if (platform.failureReason || !end || !getFacingMainRouteTarget(station, end, direction))
      throw new Error(platform.failureReason ?? 'Missing departure signal at the platform end.');
    const selected = yield* searchRoute(
      station,
      sourcePieceId,
      end,
      tiles,
      routeType,
      validateRuntimeAvailability,
      targetControl,
      preferredTraversals,
    );
    if (!selected.route.path.some(step => step.pieceId === buttonId)) throw new RouteSearchExhaustedError();
    return selected;
  }
  const targetEndsAtMain =
    routeType === 'normal' && getFacingMainRouteTarget(station, targetPieceId, direction) !== null;

  if (
    routeType === 'shunt' &&
    [sourcePiece, targetPiece].some((piece) => piece.routeControlMode === 'train')
  )
    throw new Error('Train route buttons cannot be used for shunting routes.');
  const routeClass: RuntimeRouteClass =
    routeType === 'shunt'
      ? 'shunt'
      : targetEndsAtMain || (sourceIsMain && !isPremainSignalPieceType(targetPiece.type))
        ? 'signal-to-signal'
        : isPremainSignalPieceType(sourcePiece.type)
          ? 'premain-to-platform'
          : 'platform-to-premain';
  const directionSign = normalizeDirection(direction);
  const targetUsesShuntControl =
    routeClass === 'premain-to-platform' &&
    targetPiece.type === 'departureButton' &&
    targetControl === 'shunt';

  const shuntSource =
    routeType === 'shunt' ? getShuntSourceTraversal(station, sourcePieceId, directionSign) : null;
  const startTraversal =
    routeType === 'shunt'
      ? shuntSource?.traversal
      : sourceIsMain ||
          routeClass === 'premain-to-platform' ||
          isPremainSignalPieceType(sourcePiece.type)
        ? {
            pieceId: sourcePieceId,
            entry: direction === 'left-to-right' ? { x: -1, y: 0 } : { x: 1, y: 0 },
          }
        : getDepartureSignalTraversal(station, sourcePieceId);

  const targetTraversal =
    routeType === 'shunt' &&
    targetPiece.type === 'departureButton' &&
    getFacingMainRouteTarget(station, targetPieceId, direction)
      ? getInlineTargetTraversal(station, targetPieceId, sourcePieceId)
      : routeType === 'shunt' && targetPiece.type === 'shuntSignalButtonBuffer'
        ? getTerminalTargetTraversal(station, targetPieceId, directionSign)
        : routeType === 'shunt' && targetPiece.type !== 'departureButton'
          ? getInlineTargetTraversal(station, targetPieceId, sourcePieceId)
          : (routeClass === 'premain-to-platform' &&
                targetPiece.type === 'departureButton' &&
                !targetUsesShuntControl) ||
              routeType === 'shunt'
            ? getArrivalTargetTraversal(station, targetPieceId)
            : getInlineTargetTraversal(station, targetPieceId, sourcePieceId);

  if (!startTraversal || !targetTraversal) {
    throw new Error('Unable to derive route endpoints for the selected pieces.');
  }
  if (
    sourceIsMain &&
    getSignalFacingDirection(sourcePiece.type, sourcePiece.rotation) !== direction
  )
    throw new Error('The selected main signal faces the opposite direction.');
  if (
    targetIsMain &&
    getSignalFacingDirection(targetPiece.type, targetPiece.rotation) !== direction
  )
    throw new Error('The destination main signal faces the opposite direction.');

  const queue = new RouteSearchQueue<RouteSearchState>();
  queue.push({
    pieceId: startTraversal.pieceId,
    entry: startTraversal.entry,
    cost: 0,
    previous: null,
    step: null,
    hasEntranceSignal: false,
  });

  const targetKey = `${targetTraversal.pieceId}:${toOffsetKey(targetTraversal.entry)}`;
  const isEntranceSignal = (pieceId: string) => {
    const piece = station.layout.pieces[pieceId];
    return (
      (piece?.type === 'entrySignal' || piece?.type === 'entrySignalNoOcp') &&
      getSignalFacingDirection(piece.type, piece.rotation) === direction
    );
  };

  let expanded = 0;
  while (queue.length > 0) {
    if (++expanded % 32 === 0) yield;
    const current = queue.shift();
    if (!current) {
      break;
    }

    const currentPiece = station.layout.pieces[current.pieceId];
    if (!currentPiece) {
      continue;
    }

    const currentKey = `${current.pieceId}:${toOffsetKey(current.entry)}`;
    if (currentKey === targetKey) {
      if (
        routeClass === 'premain-to-platform' &&
        isTrainRouteButton(targetPiece) &&
        !current.hasEntranceSignal
      ) {
        throw new Error('A train-route destination must lie beyond its entry signal.');
      }
      const piece = station.layout.pieces[current.pieceId];
      const isTargetShuntEndpoint = routeType === 'shunt' && current.pieceId === targetPieceId;
      const targetContribution = getTargetPieceContribution(
        station,
        current.pieceId,
        current.entry,
        directionSign,
        tiles,
      );
      const prefixSteps = collectSearchSteps(current);
      const prefixSignals = shuntSource?.sourceSignalPieceId
        ? [shuntSource.sourceSignalPieceId]
        : [];
      const reservedOccupationsMap: Record<string, ActiveTrainRouteOccupation> = {};
      for (const step of prefixSteps) {
        if (step.signalIncluded) prefixSignals.push(step.pieceId);
        if (step.occupationState && step.occupationVariant)
          pushReservation(station, reservedOccupationsMap, step.pieceId, {
            pieceId: step.pieceId,
            state: step.occupationState,
            variant: step.occupationVariant,
          });
      }
      if (!targetIsMain)
        pushReservation(
          station,
          reservedOccupationsMap,
          current.pieceId,
          targetContribution.occupation,
        );
      const includeFinalShuntSignal =
        !targetIsMain &&
        (!isTargetShuntEndpoint ||
          shouldIncludeFinalShuntSignal(
            station,
            current.pieceId,
            targetContribution.exit,
            direction,
          ));

      let signalPieceIds = Array.from(
        new Set(
          targetContribution.includeSignal && includeFinalShuntSignal
            ? [...prefixSignals, current.pieceId]
            : prefixSignals,
        ),
      );
      const debugSteps =
        (routeClass === 'platform-to-premain' && targetPiece.type === 'departureButton') ||
        targetContribution.occupation ||
        (targetContribution.includeSignal && includeFinalShuntSignal)
          ? [
              ...prefixSteps,
              {
                pieceId: current.pieceId,
                pieceType: piece?.type ?? 'unknown',
                anchor: piece
                  ? `${getPieceAnchor(station.layout, current.pieceId).x},${getPieceAnchor(station.layout, current.pieceId).y}`
                  : '-',
                cells: piece
                  ? getPieceCells(station.layout, current.pieceId).map(([x, y]) => `${x},${y}`)
                  : [],
                rotation: piece?.rotation ?? 0,
                mirrored: piece?.mirrored ?? false,
                entry: toOffsetKey(current.entry),
                exit: 'target',
                traversableState: targetContribution.occupation?.state ?? 'none',
                occupationState: targetContribution.occupation?.state ?? null,
                occupationVariant: targetContribution.occupation?.variant ?? null,
                signalIncluded: targetContribution.includeSignal && includeFinalShuntSignal,
              },
            ]
          : prefixSteps;
      const extraReservedMap = { ...reservedOccupationsMap };
      let extraDebugSteps = [...debugSteps];
      const occupiedShuntTailPieceIds = new Set<string>();

      if (routeClass === 'platform-to-premain' && targetContribution.exit) {
        const tailStart = getNeighborTraversal(station, current.pieceId, targetContribution.exit);
        if (tailStart) {
          const tail = traceForwardToBoundary(
            station,
            tailStart.pieceId,
            tailStart.entry,
            directionSign,
            tiles,
          );
          tail.reservedOccupations.forEach((occupation) => {
            pushReservation(station, extraReservedMap, occupation.pieceId, occupation);
          });
          signalPieceIds = Array.from(new Set([...signalPieceIds, ...tail.signalPieceIds]));
          extraDebugSteps = [...extraDebugSteps, ...tail.debugSteps];
        }
      }

      let movementTargetPieceId = targetPieceId;

      if (routeClass === 'premain-to-platform' || (startsAtPremain && targetEndsAtMain)) {
        const approachStart = getAdjacentTraversal(station, sourcePieceId, startTraversal.entry);
        if (approachStart) {
          const approach = traceBackwardToBoundary(
            station,
            approachStart.pieceId,
            approachStart.exitToSource,
            directionSign,
            tiles,
          );
          approach.reservedOccupations.forEach((occupation) => {
            pushReservation(station, extraReservedMap, occupation.pieceId, occupation);
          });
          signalPieceIds = Array.from(new Set([...signalPieceIds, ...approach.signalPieceIds]));
          extraDebugSteps = [...approach.debugSteps, ...extraDebugSteps];
        }

        const platformStart = targetEndsAtMain
          ? null
          : getAdjacentTraversal(station, targetPieceId, {
              x: directionSign,
              y: 0,
            });
        if (platformStart) {
          const platform = tracePlatformToNextControl(
            station,
            platformStart.pieceId,
            platformStart.entryFromSource,
            directionSign,
            tiles,
            false,
            !isTrainRouteButton(targetPiece),
            targetUsesShuntControl,
            isTrainRouteButton(targetPiece),
          );
          if (platform.failureReason) {
            throw new RouteTargetGeometryError(platform.failureReason, prefixSteps);
          }
          if (!platform.terminalPieceId && !isTrainRouteButton(targetPiece)) {
            throw new RouteTargetGeometryError(
              'The entrance target must continue to a departure button immediately followed by a departure signal.',
              prefixSteps,
            );
          }
          platform.reservedOccupations.forEach((occupation) => {
            pushReservation(station, extraReservedMap, occupation.pieceId, occupation);
          });
          extraDebugSteps = [...extraDebugSteps, ...platform.debugSteps];
          signalPieceIds = Array.from(
            new Set([
              ...signalPieceIds,
              ...platform.debugSteps
                .filter((step) => isPremainSignalPieceType(step.pieceType))
                .map((step) => step.pieceId),
            ]),
          );
          // The selected arrival control establishes the route, but a normal
          // entrance continues to its physical endpoint. Include the continuation
          // in the ordered train path as well as the reservations.
          movementTargetPieceId = platform.terminalPieceId ?? targetPieceId;
        }
      }

      if (routeType === 'shunt') {
        const platformStart =
          targetPiece.type === 'departureButton'
            ? getAdjacentTraversal(station, targetPieceId, { x: directionSign, y: 0 })
            : targetContribution.exit
              ? getAdjacentTraversal(station, current.pieceId, targetContribution.exit)
              : null;

        if (platformStart) {
          const platform = traceShuntTargetTrackTail(
            station,
            platformStart.pieceId,
            platformStart.entryFromSource,
            directionSign,
            tiles,
          );
          platform.reservedOccupations.forEach((occupation) => {
            pushReservation(station, extraReservedMap, occupation.pieceId, occupation);
          });
          platform.debugSteps.forEach((step) => {
            occupiedShuntTailPieceIds.add(step.pieceId);
          });
          extraDebugSteps = [...extraDebugSteps, ...platform.debugSteps];
        }
      }

      if (routeClass === 'premain-to-platform' || (startsAtPremain && targetEndsAtMain)) {
        const entranceIndex = extraDebugSteps.findIndex((step) => isEntranceSignal(step.pieceId));
        if (entranceIndex < 0) {
          throw new RouteTargetGeometryError(
            'No valid route could be found for the selected endpoints.',
            prefixSteps,
          );
        }
        // Retain the approach traversal for train movement, but reserve only
        // the station side of the main entrance signal.
        extraDebugSteps = extraDebugSteps.map((step, index) => {
          if (index >= entranceIndex) return step;
          delete extraReservedMap[step.pieceId];
          return { ...step, occupationState: null, occupationVariant: null };
        });
      }
      let reservedOccupations = Object.values(extraReservedMap);
      const path = buildOrderedRoutePath(
        station,
        sourcePieceId,
        movementTargetPieceId,
        extraDebugSteps,
        reservedOccupations,
      );
      if (routeType === 'shunt') {
        // A selected control can be inside the route when its tail continues.
        // Only physical endpoint controls are exempt from reservation.
        const endpointIds = new Set<string>();
        for (const step of [path[0], path.at(-1)]) {
          if (step && isRouteControlPieceType(station.layout.pieces[step.pieceId]?.type)) {
            endpointIds.add(step.pieceId);
          }
        }
        reservedOccupations = reservedOccupations.filter(
          (reservation) => !endpointIds.has(reservation.pieceId),
        );
        for (const step of path) {
          if (endpointIds.has(step.pieceId)) step.occupationState = null;
        }
        extraDebugSteps = extraDebugSteps.map((step) =>
          endpointIds.has(step.pieceId)
            ? { ...step, occupationState: null, occupationVariant: null }
            : step,
        );
      }
      const targetPlatformDepartureSignalPieceId =
        routeType === 'normal'
          ? sourceIsMain
            ? sourcePieceId
            : findAdjacentDepartureSignal(
                station,
                routeClass === 'premain-to-platform' ? targetPieceId : sourcePieceId,
              )
          : null;

      if (validateRuntimeAvailability && routeType === 'normal') {
        // An opposing cestove may mark an open line with no distant signal.
        // Require continuous plain track to the edge after that boundary.
        const premainSignalPieceId = getOutboundRoutePremainPieceId(station, {
          routeClass,
          sourcePieceId,
          signalPieceIds,
        });
        if (
          (routeClass === 'platform-to-premain' &&
            !premainSignalPieceId &&
            !endsAtOpenLine(station, path, direction)) ||
          (premainSignalPieceId && !canDepartThroughLineblock(station, premainSignalPieceId))
        ) {
          throw new Error(
            'The linked lineblock does not currently allow an outbound route in this direction.',
          );
        }
      }

      const occupiedStep = extraDebugSteps.find(
        (step) =>
          step.occupationState &&
          !occupiedShuntTailPieceIds.has(step.pieceId) &&
          isTraversalBlocked(station, step.pieceId, step.occupationState),
      );
      if (validateRuntimeAvailability && occupiedStep) {
        continue;
      }

      const fixedSwitchStep = extraDebugSteps.find(
        (step) =>
          !isSwitchTraversalAllowedByButtonLocks(station, step.pieceId, step.traversableState),
      );
      if (validateRuntimeAvailability && fixedSwitchStep) {
        continue;
      }
      if (
        validateRuntimeAvailability &&
        reservedOccupations.some((reservation) =>
          isTraversalBlocked(station, reservation.pieceId, reservation.state),
        )
      )
        continue;

      return {
        prefix: prefixSteps,
        route: {
          routeType,
          routeClass,
          direction,
          sourcePieceId,
          targetPieceId,
          reservedOccupations: reservedOccupations.map((occupation) => ({ ...occupation })),
          signalPieceIds,
          targetPlatformDepartureSignalPieceId,
          path,
          debugSteps: extraDebugSteps.map((step) => ({ ...step, cells: [...step.cells] })),
        },
      };
    }

    if (!preferredTraversals && searchHasVisitedPiece(current)) {
      continue;
    }
    // Only a selected main-signal boundary permits a through movement past Sc.
    if (
      routeType === 'normal' &&
      !targetEndsAtMain &&
      current.pieceId !== startTraversal.pieceId &&
      currentPiece.signalRole === 'route' &&
      getSignalFacingDirection(currentPiece.type, currentPiece.rotation) === direction
    )
      continue;

    const isEntranceApproach =
      (routeClass === 'premain-to-platform' || startsAtPremain) &&
      !isEntranceSignal(current.pieceId) &&
      !current.hasEntranceSignal;
    const options = getSortedMatchingTraversalOptions(
      station,
      current.pieceId,
      current.entry,
      directionSign,
      tiles,
    )
      .filter((option) => {
        const preferred = preferredTraversals?.get(currentKey);
        return (
          !preferredTraversals ||
          (preferred?.state === option.state && preferred.exit === toOffsetKey(option.exit))
        );
      })
      .filter(
        (option) =>
          !validateRuntimeAvailability ||
          ((!isTraversalBlocked(station, current.pieceId, option.occupationState) ||
            isEntranceApproach) &&
            isSwitchTraversalAllowedByButtonLocks(station, current.pieceId, option.state)),
      );

    options.forEach((option) => {
      const step = traversalDebugStep(
        station,
        current.pieceId,
        option,
        isSignalPieceType(currentPiece.type),
        tiles,
      );

      const neighbor = getNeighborTraversal(station, current.pieceId, option.exit);
      if (!neighbor) {
        return;
      }

      queue.push({
        pieceId: neighbor.pieceId,
        entry: neighbor.entry,
        cost: current.cost + getTraversalSearchCost(currentPiece.type, option.state),
        previous: current,
        step,
        hasEntranceSignal: current.hasEntranceSignal || isEntranceSignal(current.pieceId),
      });
    });
  }

  if (typeof process !== 'undefined' && process.env.JOP_RUNTIME_DEBUG === 'true')
    console.log(
      [
        `[route-debug-fail] ${station.sessionId}/${station.stationId}`,
        `  routeType=${routeType} routeClass=${routeClass} direction=${direction}`,
        `  source=${sourcePieceId} (${sourcePiece.type})`,
        `  target=${targetPieceId} (${targetPiece.type})`,
        `  startTraversal=${startTraversal.pieceId}:${toOffsetKey(startTraversal.entry)}`,
        `  targetTraversal=${targetTraversal.pieceId}:${toOffsetKey(targetTraversal.entry)}`,
      ].join('\n'),
    );

  throw new RouteSearchExhaustedError();
}

/** Use the same incoming traversal as a shunting destination, on the saved path. */
export function isInteriorShuntRouteTarget(
  station: StationDocument,
  route: ActiveTrainRoute,
  pieceId: string,
  tiles: TileCatalog,
) {
  const index = route.path.findIndex((step) => step.pieceId === pieceId);
  if (index <= 0) return false;
  const target = getInlineTargetTraversal(station, pieceId, route.sourcePieceId);
  if (!target) return false;
  const previous = route.path[index - 1];
  return getTraversalOptions(station, previous.pieceId, tiles).some((option) => {
    if (option.state !== previous.traversalState) return false;
    const neighbor = getNeighborTraversal(station, previous.pieceId, option.exit);
    return (
      neighbor?.pieceId === pieceId && toOffsetKey(neighbor.entry) === toOffsetKey(target.entry)
    );
  });
}

/** First monitored interstation piece; exclude station-throat sensors when the boundary is drawn. */
export function firstDepartureSection(station: StationDocument, route: ActiveTrainRoute) {
  if (route.routeClass === 'premain-to-platform') {
    const outbound = getOutboundRoutePremainPieceId(station, route);
    if (!outbound) return null;
    const block = Object.values(station.runtime.lineblockPremainLinks).find(
      (link) => link.premainSignalPieceId === outbound,
    );
    const assigned =
      block && station.layout.pieces[block.lineblockPieceId]?.lineblockDetection?.linePieceIds;
    const entryId = getPremainEntryLinks(station, tilesForDepartureDetection).get(outbound);
    const boundary = route.path.findIndex((step) => step.pieceId === entryId);
    if (boundary < 0) return null;
    return (
      route.path
        .slice(boundary + 1)
        .find(
          (step) =>
            station.layout.pieces[step.pieceId]?.state.groups.occupation &&
            (!assigned || assigned.includes(step.pieceId)),
        )?.pieceId ?? null
    );
  }
  if (route.routeClass !== 'platform-to-premain') return null;
  const signal = route.path.findIndex((step) =>
    ['departureSignal', 'departureSignalNoOcp'].includes(station.layout.pieces[step.pieceId]?.type),
  );
  if (signal < 0) return null;
  const boundary = route.path.findLastIndex((step) =>
    ['entrySignal', 'entrySignalNoOcp', 'premainSignal', 'premainSignalNoOcp'].includes(
      station.layout.pieces[step.pieceId]?.type,
    ),
  );
  return (
    route.path
      .slice(Math.max(signal, boundary) + 1)
      .find((step) => station.layout.pieces[step.pieceId]?.state.groups.occupation)?.pieceId || null
  );
}
