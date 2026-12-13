import {
  getPieceAnchor as findPieceAnchor,
  getPieceCells as findPieceCells,
  parseCellRef,
  type StationLayout,
} from './layout';
import type { TileCatalog } from './tile-types';

type RouteGeometry = {
  cells: Map<string, [number, number][]>;
  anchors: Map<string, { x: number; y: number }>;
  traversals: Map<string, unknown>;
  plans: Map<string, unknown>;
};
const runtimeViews = new WeakSet<StationLayout>();
const searchGeometry = new WeakMap<StationLayout, RouteGeometry>();
const runtimeGeometry = new Map<
  string,
  { signature: string; tiles: TileCatalog; geometry: RouteGeometry }
>();
const MAX_CACHED_STATIONS = 128;

/** Excludes live visual state; checked against each supplied layout, including external edits. */
export function routeGeometrySignature(layout: StationLayout) {
  return JSON.stringify([
    layout.width,
    layout.height,
    layout.map,
    layout.connections,
    Object.entries(layout.pieces).map(([id, piece]) => [
      id,
      piece.type,
      piece.rotation,
      piece.mirrored,
      piece.routeControlMode,
      piece.signalRole,
      piece.signalAnnouncesNext,
      piece.signalBrakingDistance,
    ]),
  ]);
}

/** Editor callers get a fresh index; runtime searches reuse only unchanged static geometry. */
export function indexRouteGeometry(
  layout: StationLayout,
  cacheKey?: string,
  tiles?: TileCatalog,
): StationLayout {
  const view = { ...layout };
  if (cacheKey && tiles) runtimeViews.add(view);
  const signature = cacheKey ? routeGeometrySignature(layout) : '';
  const cached = cacheKey ? runtimeGeometry.get(cacheKey) : undefined;
  if (cached && cached.signature === signature && cached.tiles === tiles) {
    runtimeGeometry.delete(cacheKey!);
    runtimeGeometry.set(cacheKey!, cached);
    searchGeometry.set(view, cached.geometry);
    return view;
  }
  const geometry: RouteGeometry = {
    cells: new Map(),
    anchors: new Map(),
    traversals: new Map(),
    plans: new Map(),
  };
  layout.map.forEach((row, y) =>
    row.forEach((cell, x) => {
      const { pieceId } = parseCellRef(cell);
      const cells = geometry.cells.get(pieceId) ?? [];
      cells.push([x, y]);
      geometry.cells.set(pieceId, cells);
      const anchor = geometry.anchors.get(pieceId);
      geometry.anchors.set(pieceId, {
        x: Math.min(anchor?.x ?? x, x),
        y: Math.min(anchor?.y ?? y, y),
      });
    }),
  );
  searchGeometry.set(view, geometry);
  if (cacheKey && tiles) {
    runtimeGeometry.delete(cacheKey);
    runtimeGeometry.set(cacheKey, { signature, tiles, geometry });
    while (runtimeGeometry.size > MAX_CACHED_STATIONS)
      runtimeGeometry.delete(runtimeGeometry.keys().next().value!);
  }
  return view;
}

/** Cache only physical traversal metadata, never availability or railway decisions. */
export function staticRouteGeometry<T>(layout: StationLayout, key: string, calculate: () => T): T {
  const geometry = searchGeometry.get(layout);
  if (!geometry) return calculate();
  if (!geometry.traversals.has(key)) geometry.traversals.set(key, calculate());
  return geometry.traversals.get(key) as T;
}

export function getPieceCells(layout: StationLayout, pieceId: string): [number, number][] {
  const geometry = searchGeometry.get(layout);
  return geometry ? [...(geometry.cells.get(pieceId) ?? [])] : findPieceCells(layout, pieceId);
}

export function getPieceAnchor(layout: StationLayout, pieceId: string) {
  const geometry = searchGeometry.get(layout);
  if (!geometry) return findPieceAnchor(layout, pieceId);
  return geometry.anchors.get(pieceId) ?? { x: Infinity, y: Infinity };
}

export function invalidateRuntimeRouteGeometry(sessionId: string, stationId?: string) {
  for (const key of runtimeGeometry.keys()) {
    const [cachedSessionId, cachedStationId] = JSON.parse(key) as [string, string];
    if (cachedSessionId === sessionId && (stationId === undefined || cachedStationId === stationId))
      runtimeGeometry.delete(key);
  }
}

export function hasRuntimeRouteGeometry(layout: StationLayout) {
  return runtimeViews.has(layout);
}

/** Complete traces/endpoint plans can be large; bound these separately from per-piece geometry. */
export function getStaticRoutePlan<T>(layout: StationLayout, key: string): T | undefined {
  const plans = searchGeometry.get(layout)?.plans;
  if (!plans?.has(key)) return undefined;
  const value = plans.get(key);
  plans.delete(key);
  plans.set(key, value);
  return value as T;
}

export function setStaticRoutePlan<T>(layout: StationLayout, key: string, value: T): T {
  const plans = searchGeometry.get(layout)?.plans;
  if (plans) {
    plans.delete(key);
    plans.set(key, value);
    while (plans.size > 128) plans.delete(plans.keys().next().value!);
  }
  return value;
}

export function staticRoutePlan<T>(layout: StationLayout, key: string, calculate: () => T): T {
  const cached = getStaticRoutePlan<T>(layout, key);
  return cached === undefined ? setStaticRoutePlan(layout, key, calculate()) : cached;
}

export function getPieceCenter(layout: StationLayout, pieceId: string) {
  return staticRouteGeometry(layout, `center:${pieceId}`, () => {
    const cells = getPieceCells(layout, pieceId);
    return {
      x: cells.reduce((sum, [x]) => sum + x, 0) / cells.length,
      y: cells.reduce((sum, [, y]) => sum + y, 0) / cells.length,
    };
  });
}
