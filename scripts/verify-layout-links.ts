/** Verify layout edits preserve linked lineblocks and their confirmed consent. */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mock } from 'node:test';
import { stateGroups, tiles } from '../src/app/data/tiles';
import { getMongoClient, getMongoDb } from '../src/lib/server/mongo';
import { mockRuntimeInterpreter } from '../src/lib/server/roblox/mock-roblox-port';
import { stationService } from '../src/lib/server/services/station-service';
import {
  sessionDocumentSchema,
  stationDocumentSchema,
  type SessionDocument,
  type StationDocument,
} from '../src/lib/station/domain';
import {
  createInitialStationLayout,
  expandStationLayout,
  placePieceAt,
} from '../src/lib/station/layout';

async function main() {
  const db = await getMongoDb();
  const sessionId = `layout-links-qa-${randomUUID()}`;
  const now = new Date().toISOString();
  const notification = mock.method(mockRuntimeInterpreter, 'sessionChanged', async () => {});
  try {
    const endpoints = ['a', 'b'].map((stationId) => {
      const layout = createInitialStationLayout(4, 3, tiles, stateGroups);
      const pieceId = placePieceAt(layout, 'lineblock', 0, 0, tiles, stateGroups);
      return {
        stationId,
        pieceId,
        station: stationDocumentSchema.parse({
          _id: randomUUID(),
          sessionId,
          stationId,
          revision: 0,
          layout,
          runtime: {
            pendingActions: {},
            lineblockPremainLinks: {},
            premainSignalStates: {},
            routeSelection: null,
            activeTrainRoutes: {},
            switchAlignments: {},
          },
          createdAt: now,
          updatedAt: now,
        }) as StationDocument,
      };
    });
    const [a, b] = endpoints;
    await db.collection<SessionDocument>('sessions').insertOne(
      sessionDocumentSchema.parse({
        _id: sessionId,
        status: 'active',
        mockMode: true,
        createdAt: now,
        updatedAt: now,
        topology: {
          lineblockLinks: {
            link: {
              id: 'link',
              sessionId,
              a: { stationId: a.stationId, pieceId: a.pieceId },
              b: { stationId: b.stationId, pieceId: b.pieceId },
              defaultFlow: 'neutral',
              createdAt: now,
            },
          },
        },
        runtime: { trains: {}, lineblocks: {}, physicalOccupations: {} },
      }),
    );
    await db
      .collection<StationDocument>('stations')
      .insertMany(endpoints.map((endpoint) => endpoint.station));
    const layout = expandStationLayout(
      structuredClone(a.station.layout),
      'right',
      1,
      tiles,
      stateGroups,
    );
    a.station.layout.pieces[a.pieceId].state.groups.lineblock.state = 'receivingFree';
    b.station.layout.pieces[b.pieceId].state.groups.lineblock.state = 'sendingFree';
    await db.collection<StationDocument>('stations').replaceOne({ _id: a.station._id }, a.station);
    await db.collection<StationDocument>('stations').replaceOne({ _id: b.station._id }, b.station);
    const sessionBefore = await db.collection('sessions').findOne({ _id: sessionId } as never);
    const saved = await stationService.updateStationLayout(sessionId, a.stationId, layout);
    assert.equal(saved.layout.width, layout.width);
    assert.equal(saved.layout.pieces[a.pieceId].state.groups.lineblock.state, 'receivingFree');
    assert.deepEqual(
      await db.collection<StationDocument>('stations').findOne({ _id: a.station._id }),
      saved,
    );
    assert.deepEqual(
      await db.collection<StationDocument>('stations').findOne({ _id: b.station._id }),
      b.station,
    );
    assert.deepEqual(
      await db.collection('sessions').findOne({ _id: sessionId } as never),
      sessionBefore,
    );
    const removed = structuredClone(saved.layout);
    delete removed.pieces[a.pieceId];
    await assert.rejects(
      stationService.updateStationLayout(sessionId, a.stationId, removed),
      /Disconnect the affected lineblock/,
    );
    const changed = structuredClone(saved.layout);
    changed.pieces[a.pieceId].type = 'lineblockAhSig';
    await assert.rejects(
      stationService.updateStationLayout(sessionId, a.stationId, changed),
      /Disconnect the affected lineblock/,
    );
    assert.deepEqual(
      await db.collection<StationDocument>('stations').findOne({ _id: a.station._id }),
      saved,
    );
    console.log(
      'Linked layout edits persist, preserve topology and consent, and reject broken endpoints without writing.',
    );
  } finally {
    notification.mock.restore();
    await db.collection('stations').deleteMany({ sessionId });
    await db.collection('sessions').deleteOne({ _id: sessionId } as never);
    await db.collection('session_activity').deleteMany({ sessionId });
    await (await getMongoClient()).close();
  }
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
