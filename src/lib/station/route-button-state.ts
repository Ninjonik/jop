import type { RuntimeRouteType, StationDocument } from './domain';

/** Shared by server snapshots and provisional endpoint feedback. */
export function getButtonVisualState(
  pieceType: string,
  routeType: RuntimeRouteType,
  explicitControl: 'normal' | 'shunt' | null,
  mode?: 'train' | 'shunt',
) {
  if (pieceType === 'departureButton') {
    return (explicitControl ?? routeType) === 'shunt' ? 'shunt' : 'departure';
  }
  if (pieceType === 'shuntButton' || pieceType === 'shuntButtonNoOcp')
    return mode === 'train' ? 'departure' : 'shunt';
  return routeType === 'shunt' ? 'shunt' : 'departure';
}

/** Both transports confirm the same command; endpoint previews never own railway state. */
export function hasRouteCommandConfirmation(station: StationDocument, commandId: string) {
  return (
    station.runtime.routeSelection?.commandId === commandId ||
    !!station.runtime.pendingActions[commandId] ||
    !!station.runtime.activeTrainRoutes[commandId] ||
    station.runtime.lastRouteBuildFailure?.actionId === commandId
  );
}
