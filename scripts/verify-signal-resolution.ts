/** Exercise the actual Roblox snapshot calculation with unrelated occupied tracks. */
import assert from 'node:assert/strict';
import { mock } from 'node:test';
import { stateGroups, tiles } from '../src/app/data/tiles';
import { sessionRepository } from '../src/lib/server/repositories/session-repository';
import { stationRepository } from '../src/lib/server/repositories/station-repository';
import { stationService } from '../src/lib/server/services/station-service';
import { sessionDocumentSchema, stationDocumentSchema } from '../src/lib/station/domain';
import {
  createInitialStationLayout,
  createPieceRecord,
  placePieceAt,
} from '../src/lib/station/layout';
import { buildRouteFromSelection } from '../src/lib/station/routes';

async function main() {
  const now = new Date().toISOString();
  const layout = createInitialStationLayout(12, 6, tiles, stateGroups);
  const premain = placePieceAt(layout, 'premainSignal', 0, 2, tiles, stateGroups)!;
  layout.pieces[premain].rotation = 180;
  const entry = placePieceAt(layout, 'entrySignal', 1, 2, tiles, stateGroups)!;
  placePieceAt(layout, 'singleSwitch', 2, 1, tiles, stateGroups);
  const targets: string[] = [];
  for (const y of [2, 1]) {
    placePieceAt(layout, 'departureSignal', 3, y, tiles, stateGroups);
    targets.push(placePieceAt(layout, 'departureButton', 4, y, tiles, stateGroups)!);
    placePieceAt(layout, 'track', 5, y, tiles, stateGroups);
    placePieceAt(layout, 'departureButton', 6, y, tiles, stateGroups);
    placePieceAt(layout, 'departureSignal', 7, y, tiles, stateGroups);
  }
  const parkedTrack = placePieceAt(layout, 'track', 5, 4, tiles, stateGroups)!;
  const otherSwitch = placePieceAt(layout, 'singleSwitch', 8, 3, tiles, stateGroups)!;
  const station = stationDocumentSchema.parse({
    _id: 'signal-qa',
    sessionId: 'signal-qa',
    stationId: 'signal-qa',
    revision: 0,
    layout,
    runtime: {
      pendingActions: {},
      lineblockPremainLinks: {},
      premainSignalStates: {},
      activeTrainRoutes: {},
      switchAlignments: {},
      routeSelection: null,
    },
    createdAt: now,
    updatedAt: now,
  });
  const session = sessionDocumentSchema.parse({
    _id: 'signal-qa',
    status: 'active',
    mockMode: false,
    createdAt: now,
    updatedAt: now,
    interpreter: { kind: 'roblox', universeId: '123', placeId: '456', serverId: 'signal-qa' },
    topology: { lineblockLinks: {} },
    runtime: { trains: {}, lineblocks: {}, physicalOccupations: {} },
  });
  const stationRead = mock.method(stationRepository, 'listBySessionId', async () => [
    structuredClone(station),
  ]);
  const sessionRead = mock.method(sessionRepository, 'findById', async () =>
    structuredClone(session),
  );
  try {
    const routes = targets.map((target) => ({
      ...buildRouteFromSelection(station, premain, target, tiles),
      id: 'route-qa',
      passedSignalPieceIds: [],
      createdAt: now,
    }));
    async function check(route: (typeof routes)[number], expected: string, occupied: boolean) {
      station.runtime.activeTrainRoutes = { [route.id]: route };
      session.runtime.physicalOccupations = occupied
        ? {
            parked: {
              stationId: station.stationId,
              pieceId: parkedTrack,
              traversalState: null,
              occupied: true,
              eventId: 'parked',
              observedAt: now,
            },
            other: {
              stationId: station.stationId,
              pieceId: otherSwitch,
              traversalState: 'blTtr',
              occupied: true,
              eventId: 'other-switch',
              observedAt: now,
            },
          }
        : {};
      const snapshot = await stationService.getRobloxPhysicalSnapshot(session._id);
      const pieces = snapshot.stations[0].pieces;
      assert.equal(pieces[entry].resolvedSignalAspect, expected);
      assert.equal(
        pieces[premain].resolvedSignalAspect,
        expected === 'caution' || expected === 'proceed' ? 'proceed' : 'expect40',
      );
      if (occupied) assert.equal(pieces[parkedTrack].groups.occupation.state, 'occupied');
    }
    await check(routes[0], 'caution', false);
    await check(routes[0], 'caution', true);
    const retained = { ...routes[1], id: 'retained', passedSignalPieceIds: [entry] };
    for (const ordered of [
      [retained, routes[0]],
      [routes[0], retained],
    ]) {
      station.runtime.activeTrainRoutes = Object.fromEntries(
        ordered.map((route) => [route.id, route]),
      );
      const snapshot = await stationService.getRobloxPhysicalSnapshot(session._id);
      assert.equal(
        snapshot.stations[0].pieces[entry].resolvedSignalAspect,
        'caution',
        'a retained diverging route must not restrict a new straight entrance',
      );
    }
    await check(routes[1], 'proceed40Caution', true);
    await check(routes[0], 'caution', true);
    // Replace both station destinations with train controls continuing to an
    // outgoing edge. The main signal terminates at the line, not at a distant.
    station.runtime.activeTrainRoutes = {};
    for (const piece of Object.values(station.layout.pieces)) {
      if (piece.state.groups.occupation)
        piece.state.groups.occupation = { state: 'default', variant: 'normal' };
    }
    for (const y of [2, 1]) {
      for (const x of [3, 6, 7]) {
        const ref = station.layout.map[y][x];
        const id = ref.slice(0, ref.lastIndexOf('.'));
        station.layout.pieces[id] = createPieceRecord('track', tiles.track, stateGroups);
      }
      const target = targets[y === 2 ? 0 : 1];
      station.layout.pieces[target] = createPieceRecord(
        'shuntButton',
        tiles.shuntButton,
        stateGroups,
      );
      station.layout.pieces[target].routeControlMode = 'train';
      const outgoing = placePieceAt(station.layout, 'premainSignal', 8, y, tiles, stateGroups)!;
      placePieceAt(station.layout, 'track', 9, y, tiles, stateGroups);
      station.layout.pieces[outgoing].rotation = 0;
    }
    const throughRoutes = targets.map((target, index) => ({
      ...buildRouteFromSelection(station, premain, target, tiles),
      id: 'through-' + index,
      createdAt: now,
      passedSignalPieceIds: [],
    }));
    await check(throughRoutes[0], 'proceed', false);
    await check(throughRoutes[1], 'proceed40Proceed', false);
    console.log(
      'PASS: unrelated occupied tracks and switches do not add a speed restriction; diverging-to-straight transitions clear it in the Roblox snapshot.',
    );
  } finally {
    stationRead.mock.restore();
    sessionRead.mock.restore();
  }
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
