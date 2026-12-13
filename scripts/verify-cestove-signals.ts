import assert from 'node:assert/strict';
import { mock } from 'node:test';
import { tiles } from '../src/app/data/tiles';
import { sessionRepository } from '../src/lib/server/repositories/session-repository';
import { stationRepository } from '../src/lib/server/repositories/station-repository';
import { stationService } from '../src/lib/server/services/station-service';
import { sessionDocumentSchema } from '../src/lib/station/domain';
import { applyActiveRouteVisualState } from '../src/lib/station/routes';
import { cestoveFixture } from './fixtures/cestove';

async function main() {
  const f = cestoveFixture(false, false, true);
  const session = sessionDocumentSchema.parse({
    _id: f.station.sessionId,
    status: 'active',
    mockMode: false,
    createdAt: f.station.createdAt,
    updatedAt: f.station.updatedAt,
    interpreter: {
      kind: 'roblox',
      universeId: '123',
      placeId: '456',
      serverId: 'isolated-cestove-qa',
    },
    topology: { lineblockLinks: {} },
    runtime: { trains: {}, lineblocks: {}, physicalOccupations: {} },
  });
  mock.method(stationRepository, 'listBySessionId', async () => [structuredClone(f.station)]);
  mock.method(sessionRepository, 'findById', async () => structuredClone(session));
  try {
    const arrival = f.build(f.approach, f.sc),
      onward = f.build(f.sc, f.departure),
      exit = f.build(f.departure, f.outward);
    const aspects = async () =>
      (await stationService.getRobloxPhysicalSnapshot(session._id)).stations[0].pieces;
    const through = f.build(f.approach, f.departureButton);
    f.station.runtime.activeTrainRoutes = { [through.id]: through };
    const combined = await aspects();
    assert.equal(combined[f.entry].resolvedSignalAspect, 'proceed40Proceed');
    assert.equal(combined[f.sc].resolvedSignalAspect, 'caution');
    assert.equal(combined[f.departure].resolvedSignalAspect, 'danger');
    f.station.runtime.activeTrainRoutes = { [arrival.id]: arrival };
    let state = await aspects();
    assert.equal(state[f.entry].resolvedSignalAspect, 'proceed40Caution');
    assert.equal(state[f.sc].resolvedSignalAspect, 'danger');
    f.station.runtime.activeTrainRoutes[onward.id] = onward;
    state = await aspects();
    assert.equal(state[f.entry].resolvedSignalAspect, 'proceed40Proceed');
    assert.equal(state[f.sc].resolvedSignalAspect, 'caution');
    assert.equal(state[f.sc].groups.signal.state, 'departure');
    f.station.runtime.activeTrainRoutes[exit.id] = exit;
    state = await aspects();
    assert.equal(state[f.sc].resolvedSignalAspect, 'proceed');
    for (const speed of [40, 60, 80, 100] as const) {
      f.station.layout.pieces[f.turnout!].switchSpeed = speed;
      state = await aspects();
      assert.equal(state[f.entry].resolvedSignalAspect, `proceed${speed}Proceed`);
      assert.equal(state[f.approach].resolvedSignalAspect, `expect${speed}`);
    }
    delete f.station.runtime.activeTrainRoutes[exit.id];
    f.station.layout.pieces[f.sc].signalBrakingDistance = 'repeated';
    state = await aspects();
    assert.equal(state[f.sc].resolvedSignalAspect, 'cautionRepeated');
    assert.equal(state[f.entry].resolvedSignalAspect, 'proceed100Caution');
    f.station.runtime.activePrivolavaciaSignals[f.sc] = {
      signalPieceId: f.sc,
      sealedCounterPieceId: 'test-counter',
      activatedAt: f.station.createdAt,
    };
    state = await aspects();
    assert.equal(state[f.sc].resolvedSignalAspect, 'callOn');
    assert.equal(state[f.entry].resolvedSignalAspect, 'proceed100Caution');
    f.station.runtime.activePrivolavaciaSignals = {};
    onward.passedSignalPieceIds = [f.sc];
    state = await aspects();
    assert.equal(state[f.sc].resolvedSignalAspect, 'danger');
    assert.equal(state[f.entry].resolvedSignalAspect, 'proceed100Caution');
    applyActiveRouteVisualState(f.station, tiles);
    console.log(
      'PASS: actual backend Roblox snapshots: separate main-signal sections, physical Stop, green board indication, 40/60/80/100 switch speeds, distant dependency, repeated warning, PN and passage. No database or live station writes.',
    );
  } finally {
    mock.restoreAll();
  }
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
