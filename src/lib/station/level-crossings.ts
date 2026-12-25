import type {
  ActiveTrainRoute,
  CrossingState,
  PendingAction,
  StationDocument,
  TrainDirection,
} from './domain';
import type { PieceRecord } from './layout';
import { getLayoutWiring } from './layout-wiring';
import { getPieceAnchor } from './route-geometry';

export function approachSeconds(timing: PieceRecord['levelCrossingTimings']) {
  return Math.max(
    timing?.approachSeconds ?? 20,
    (timing?.warningSeconds ?? 8) + (timing?.lowerSeconds ?? 7),
  );
}

export function crossingHoldId(routeId: string) {
  return 'crossing-' + routeId;
}

export function crossingHeld(station: StationDocument, route: ActiveTrainRoute) {
  return station.runtime.pendingActions[crossingHoldId(route.id)]?.type === 'crossing:release';
}

type Approach = { id: string; distance: number; direction: TrainDirection; row: number };

function demandsWarning(
  station: StationDocument,
  route: ActiveTrainRoute,
  tracks: Approach[],
  occupied: Set<string>,
) {
  const { layout, runtime } = station;
  // Shunting can begin inside the approach or from a siding without detection.
  // Protect the road on route setting, regardless of platform occupancy.
  if (route.routeType === 'shunt') return true;
  const sourceRow = getPieceAnchor(layout, route.sourcePieceId).y;
  const entry = tracks.filter(
    (t) => t.direction === route.direction && t.distance > 1 && t.row === sourceRow,
  );
  // An unmonitored start must wait. A parked train on another platform must not trigger this movement.
  if (!entry.length || entry.some((t) => occupied.has(t.id))) return true;
  // A short locomotive can leave the platform before reaching the island.
  // Keep the warning continuous across the intervening turnout and signal.
  const approachEnd = route.path.findIndex(
    (step) => layout.pieces[step.pieceId]?.crossingMode === 'station',
  );
  if (
    approachEnd > 0 &&
    route.path.slice(0, approachEnd).some((step) => occupied.has(step.pieceId))
  )
    return true;
  // A through route can be in separate parts. Follow only the route feeding this start track.
  return Object.values(runtime.activeTrainRoutes).some(
    (previous) =>
      previous.id !== route.id &&
      previous.direction === route.direction &&
      previous.path.some((step) => entry.some((t) => t.id === step.pieceId)) &&
      previous.path.some((step) => occupied.has(step.pieceId)),
  );
}

function stepRow(
  previous: CrossingState | undefined,
  tracks: Approach[],
  island: boolean,
  route: ActiveTrainRoute | undefined,
  request: boolean,
) {
  let direction: TrainDirection | null =
    previous?.direction ?? route?.direction ?? tracks[0]?.direction ?? null;
  let seen = previous?.islandSeen ?? false;
  let exitDistance = previous?.exitDistance ?? null;

  // Direction is per track. Only a proven passage may suppress the departing train.
  const inbound = tracks.find((t) => t.direction === direction);
  const outbound = tracks.filter((t) => t.direction !== direction);
  const nearest = outbound.length ? Math.min(...outbound.map((t) => t.distance)) : null;
  const returning =
    seen && !island && nearest !== null && exitDistance !== null && nearest < exitDistance;
  if (!island && seen && (inbound || returning || request)) {
    direction = request ? route!.direction : (inbound ?? outbound[0]).direction;
    seen = false;
    exitDistance = null;
  }
  if (island) seen = true;
  if (seen) exitDistance = nearest;
  if (!island && !tracks.length && !request) {
    direction = null;
    seen = false;
    exitDistance = null;
  }
  const warning = island || request || (!seen && tracks.length > 0);
  return { direction, islandSeen: seen, exitDistance, warning, clear: !warning && !tracks.length };
}

/** Run on occupation and route transitions. The two road heads share one continuous warning clock. */
export function advanceCrossings(
  station: StationDocument,
  occupied: Set<string>,
  now = Date.now(),
  buildingRouteId?: string,
) {
  const { layout, runtime } = station;
  const { crossingsByColumn, crossingTracks } = getLayoutWiring(layout);
  const deadlines = new Map<string, number>();
  for (const [x, column] of crossingsByColumn) {
    const ids = column.filter((id) => {
      const mode = layout.pieces[id].crossingMode;
      if (mode === 'disabled') delete runtime.crossingStates?.[id];
      return mode === 'line' || mode === 'station';
    });
    if (!ids.length) continue;
    const states = (runtime.crossingStates ??= {});
    const rows = ids.map((id) => {
      const piece = layout.pieces[id];
      const links: Approach[] = [];
      for (const key of crossingTracks.get(id) ?? []) {
        if (!layout.pieces[key]) continue;
        const { x: pos, y } = getPieceAnchor(layout, key);
        if (pos === x) continue;
        links.push({
          id: key,
          row: y,
          distance: Math.abs(pos - x),
          direction: pos < x ? 'left-to-right' : 'right-to-left',
        });
      }
      const route =
        piece.crossingMode === 'station'
          ? Object.values(runtime.activeTrainRoutes).find((r) =>
              r.reservedOccupations.some((o) => o.pieceId === id),
            )
          : undefined;
      // Immediate track circuits protect run-throughs and unauthorised movements, even without a route.
      const direct = links.filter(
        (t) => (piece.crossingMode === 'line' || t.distance === 1) && occupied.has(t.id),
      );
      const island = occupied.has(id);
      const request =
        !!route &&
        (!states[id]?.islandSeen ||
          (route.routeType === 'shunt' && route.id === buildingRouteId)) &&
        (demandsWarning(station, route, links, occupied) || crossingHeld(station, route));
      const row = stepRow(states[id], direct, island, route, request);
      return { id, row, route, request: request || island || direct.length > 0 };
    });
    const warning = rows.some(({ row }) => row.warning);
    const whiteAllowed = rows.every(({ row }) => row.clear);
    const warningSince = warning ? (states[ids[0]]?.warningSince ?? now) : null;
    for (const { id, row, route, request } of rows) {
      const { direction, islandSeen, exitDistance } = row;
      states[id] = { direction, islandSeen, exitDistance, warningSince, whiteAllowed };
      if (warningSince !== null && request && route) {
        const due = warningSince + approachSeconds(layout.pieces[id].levelCrossingTimings) * 1000;
        deadlines.set(route.id, Math.max(deadlines.get(route.id) ?? 0, due));
      }
    }
  }
  return deadlines;
}

export function holdCrossingRoute(
  station: StationDocument,
  routeId: string,
  deadline: number,
): PendingAction {
  const id = crossingHoldId(routeId);
  const hold: PendingAction = {
    id,
    type: 'crossing:release',
    status: 'queued',
    sessionId: station.sessionId,
    stationId: station.stationId,
    issuedAt: new Date().toISOString(),
    startedAt: null,
    finishedAt: null,
    dueAt: new Date(deadline).toISOString(),
    payload: { routeId },
  };
  station.runtime.pendingActions[id] = hold;
  return hold;
}
