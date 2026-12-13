import { tiles } from '@/app/data/tiles';
import type { StationDocument } from '@/lib/station/domain';
import { applyActiveRouteVisualState, buildRouteFromSelection } from '@/lib/station/routes';
let station: StationDocument;
export function setPreviewStation(next: StationDocument) {
  station = structuredClone(next);
}
export function buildPreviewRoute(
  from: string,
  to: string,
  routeType: 'normal' | 'shunt' = 'normal',
) {
  const route = buildRouteFromSelection(station, from, to, tiles, routeType);
  const id = crypto.randomUUID();
  station.runtime.activeTrainRoutes[id] = {
    ...route,
    id,
    passedSignalPieceIds: [],
    createdAt: new Date().toISOString(),
  };
  station.runtime.routeSelection = null;
  station.revision++;
  applyActiveRouteVisualState(station, tiles);
  return structuredClone(station);
}
/** Local demonstration transport only. No requests reach the real site. */
export async function apiFetch(url: string, options?: RequestInit): Promise<Response> {
  try {
    if (!url.endsWith('/commands/route-interact'))
      throw Error('Izolovaný náhľad: tento povel nie je pripojený k sieti.');
    const command = JSON.parse(String(options?.body)),
      p = command.payload;
    if (p.button === 'right') {
      const route = Object.values(station.runtime.activeTrainRoutes).find(
        (r) => r.sourcePieceId === p.pieceId,
      );
      if (route) delete station.runtime.activeTrainRoutes[route.id];
      station.runtime.routeSelection = null;
    } else if (!station.runtime.routeSelection) {
      station.runtime.routeSelection = {
        mode: 'build',
        routeType: p.control === 'shunt' ? 'shunt' : 'normal',
        sourcePieceId: p.pieceId,
        sourcePieceType: station.layout.pieces[p.pieceId].type as 'departureSignal',
        sourceControl: p.control,
        selectedAt: command.issuedAt,
        commandId: command.commandId,
      };
    } else {
      const result = buildPreviewRoute(
        station.runtime.routeSelection.sourcePieceId,
        p.pieceId,
        station.runtime.routeSelection.routeType,
      );
      const last = Object.values(result.runtime.activeTrainRoutes).at(-1)!;
      delete station.runtime.activeTrainRoutes[last.id];
      station.runtime.activeTrainRoutes[command.commandId] = { ...last, id: command.commandId };
    }
    station.revision++;
    applyActiveRouteVisualState(station, tiles);
    return Response.json({ station: structuredClone(station) });
  } catch (error) {
    return Response.json({ error: { message: String(error) } }, { status: 400 });
  }
}
