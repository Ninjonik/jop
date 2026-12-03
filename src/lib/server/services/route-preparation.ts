import { tiles } from '@/app/data/tiles';
import type { PendingAction, SessionDocument, StationDocument } from '@/lib/station/domain';
import { routeGeometrySignature } from '@/lib/station/route-geometry';
import { searchRouteFromSelection, type StationRouteBuildResult } from '@/lib/station/routes';
import { setImmediate } from 'node:timers/promises';

/** Compare the inputs actually used by search and switch validation, not unrelated session traffic. */
export function routePreparationFingerprint(station: StationDocument, session: SessionDocument) {
  return JSON.stringify([
    routeGeometrySignature(station.layout),
    Object.entries(station.layout.pieces).map(([id, piece]) => [
      id,
      piece.state.groups.occupation,
      piece.state.groups.switch,
      piece.state.groups.lineblock,
      Boolean(piece.state.groups.signal),
    ]),
    station.runtime.premainSignalStates,
    Object.entries(station.runtime.switchAlignments).map(([id, alignment]) => [
      id,
      alignment.traversableState,
      alignment.motorPositions,
    ]),
    Object.values(station.runtime.activeTrainRoutes).map((route) => [
      route.id,
      route.path,
      route.reservedOccupations,
    ]),
    Object.values(station.runtime.pendingActions).map((action) => [
      action.id,
      action.type,
      action.payload,
    ]),
    session.topology,
    Object.values(session.runtime.physicalOccupations)
      .filter((occupation) => occupation.stationId === station.stationId && occupation.occupied)
      .map((occupation) => [occupation.pieceId, occupation.traversalState]),
    Object.values(session.runtime.trains).flatMap((train) =>
      train.occupiedSensors
        .filter((sensor) => sensor.stationId === station.stationId)
        .map((sensor) => [sensor.pieceId, sensor.occupationState]),
    ),
  ]);
}

export const routePreparation = {
  async search(station: StationDocument, action: PendingAction): Promise<StationRouteBuildResult> {
    const search = searchRouteFromSelection(
      station,
      action.payload.sourcePieceId as string,
      action.payload.targetPieceId as string,
      tiles,
      action.payload.routeType === 'shunt' ? 'shunt' : 'normal',
      true,
      action.payload.targetControl === 'shunt' ? 'shunt' : 'normal',
      true,
    );
    let sliceStarted = performance.now();
    for (;;) {
      const step = search.next();
      if (step.done) return step.value;
      if (performance.now() - sliceStarted >= 8) {
        await setImmediate();
        sliceStarted = performance.now();
      }
    }
  },
};
