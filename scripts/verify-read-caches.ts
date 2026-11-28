import { Databases } from 'node-appwrite';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mock } from 'node:test';
import {
  invalidateSessionStationCatalogue,
  loadSessionStationIds,
  loadSessionStationTracks,
} from '../src/lib/server/dis/session-stations';
import { loadTimetables } from '../src/lib/server/dis/timetables';
import { stationRepository } from '../src/lib/server/repositories/station-repository';

async function main() {
  const placeId = String(Date.now());
  const sessionId = `cache-qa-${randomUUID()}`;
  let version = 'one';
  let number = '101';
  let metadataReads = 0;
  let fullReads = 0;
  let failMetadata = false;
  const reads = mock.method(Databases.prototype, 'listDocuments', async (...args: unknown[]) => {
    const queries = args[2] as string[];
    const decoded = queries.map(
      (query) => JSON.parse(query) as { method: string; attribute: string; values: unknown[] },
    );
    assert.ok(
      decoded.some(
        (query) =>
          query.method === 'equal' &&
          query.attribute === 'placeId' &&
          query.values.includes(placeId),
      ),
    );
    if (decoded.some((query) => query.method === 'select')) {
      metadataReads++;
      if (failMetadata) throw new Error('Metadata unavailable');
      return { total: 1, documents: [{ $id: 'train', $updatedAt: version }] };
    }
    fullReads++;
    return {
      total: 1,
      documents: [
        {
          $id: 'train',
          $updatedAt: version,
          placeId,
          trainNumber: number,
          trainType: 'Os',
          maxSpeed: 80,
          trainLength: 100,
          stopsJson: JSON.stringify([
            { station: 'kolarovo', arrival: '10:00', departure: '10:01', track: '1' },
            { station: 'vesele', arrival: '10:10', departure: '10:11', track: '1' },
          ]),
        },
      ],
    };
  });
  const ids = mock.method(
    stationRepository,
    'listSessionStationIds',
    async (requested: string[]) => {
      assert.deepEqual(requested, [sessionId]);
      return [{ sessionId, stationId: 'kolarovo' }];
    },
  );
  const tracks = mock.method(stationRepository, 'listSessionStationTracks', async () => []);
  try {
    const [first, concurrent] = await Promise.all([
      loadTimetables(placeId),
      loadTimetables(placeId),
    ]);
    assert.equal(fullReads, 1);
    assert.equal(metadataReads, 1);
    first[0].trainNumber = 'caller mutation';
    assert.equal(
      concurrent[0].trainNumber,
      '101',
      'Consumers must not share mutable timetable instances',
    );
    assert.equal((await loadTimetables(placeId))[0].trainNumber, '101');
    assert.equal(fullReads, 1, 'Unchanged revisions reuse definitions');
    version = 'two';
    number = '202';
    assert.equal(
      (await loadTimetables(placeId))[0].trainNumber,
      '202',
      'External edits refresh cached definitions',
    );
    assert.equal(fullReads, 2);
    failMetadata = true;
    await assert.rejects(
      loadTimetables(placeId),
      /Metadata unavailable/,
      'Failed freshness verification must not silently serve stale authoring data',
    );
    failMetadata = false;
    await loadTimetables(placeId);
    await Promise.all([loadSessionStationIds(sessionId), loadSessionStationIds(sessionId)]);
    assert.equal(ids.mock.calls.length, 1);
    assert.equal(
      tracks.mock.calls.length,
      0,
      'An ID-only consumer must not load track definitions',
    );
    await loadSessionStationTracks(sessionId);
    await loadSessionStationTracks(sessionId);
    assert.equal(tracks.mock.calls.length, 1);
    invalidateSessionStationCatalogue(sessionId);
    await loadSessionStationIds(sessionId);
    assert.equal(ids.mock.calls.length, 2, 'Layout changes evict the session catalogue');
    console.log(
      'Read cache coalescing, revision refresh, isolation, failure recovery and lazy session catalogue checks passed.',
    );
  } finally {
    reads.mock.restore();
    ids.mock.restore();
    tracks.mock.restore();
    invalidateSessionStationCatalogue(sessionId);
    globalThis.__jopTimetableCache?.delete(placeId);
  }
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
