import assert from 'node:assert/strict';
import { stateGroups, tiles } from '../src/app/data/tiles';
import { getMongoClient, getMongoDb } from '../src/lib/server/mongo';
import { stationRepository } from '../src/lib/server/repositories/station-repository';
import { notifyRuntimeInterpreter } from '../src/lib/server/roblox/runtime-interpreter';
import { stationService } from '../src/lib/server/services/station-service';
import { flushSessionActivity } from '../src/lib/server/session-activity';
import { serializeStationLayout } from '../src/lib/station/domain';
import { moveEditorPieces } from '../src/lib/station/editor-operations';
import { createInitialStationLayout, placePieceAt } from '../src/lib/station/layout';
async function verify() {
  const session = await stationService.createMockSession();
  try {
    const layout = createInitialStationLayout(12, 5, tiles, stateGroups);
    const id = placePieceAt(layout, 'track', 1, 1, tiles, stateGroups)!;
    layout.pieces[id].trackLabel = '1a';
    const created = await stationService.createStation(
      session._id,
      'editor-save-test',
      serializeStationLayout(layout),
    );
    const moved = moveEditorPieces(layout, [id], 1, 1, tiles, stateGroups);
    const saved = await stationService.updateStationLayout(
      session._id,
      created.stationId,
      serializeStationLayout(moved),
      created.revision,
    );
    assert.equal(saved.layout.map[2][2], `${id}.0`);
    assert.equal(saved.layout.pieces[id].trackLabel, '1a');
    await assert.rejects(
      stationService.updateStationLayout(
        session._id,
        created.stationId,
        serializeStationLayout(layout),
        created.revision,
      ),
      /Station changed since loading/,
    );
    const writes = await Promise.allSettled([
      stationService.updateStationLayout(
        session._id,
        created.stationId,
        serializeStationLayout(layout),
        saved.revision,
      ),
      stationService.updateStationLayout(
        session._id,
        created.stationId,
        serializeStationLayout(moved),
        saved.revision,
      ),
    ]);
    assert.equal(writes.filter((x) => x.status === 'fulfilled').length, 1);
    assert.equal(writes.filter((x) => x.status === 'rejected').length, 1);
    const persisted = await stationRepository.findBySessionAndStationId(
      session._id,
      created.stationId,
    );
    assert.equal(persisted!.revision, saved.revision + 1);
    console.log(
      'PASS: confirmed layout save, stable ID/track data, stale-save rejection, concurrent-save rejection and persisted revision.',
    );
  } finally {
    await notifyRuntimeInterpreter(session._id, () =>
      stationService.getRobloxPhysicalSnapshot(session._id),
    );
    await flushSessionActivity();
    const db = await getMongoDb();
    for (const collection of [
      'stations',
      'station_actions',
      'mock_roblox_calls',
      'session_activity',
    ])
      await db.collection(collection).deleteMany({ sessionId: session._id });
    await db.collection('roblox_runtime_state').deleteOne({ _id: session._id } as never);
    await db.collection('sessions').deleteOne({ _id: session._id } as never);
    await (await getMongoClient()).close();
  }
}
verify().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
