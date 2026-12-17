/** Isolated regression for historical, departure-first entries. No live shift is edited. */
import { Query } from 'node-appwrite';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { UserProfile } from '../src/lib/dis/appwrite-client';
import { journalRows } from '../src/lib/dis/edd-journal';
import { databaseId, disDatabase, listDocuments } from '../src/lib/server/dis/appwrite';
import { claimStation } from '../src/lib/server/dis/claims';
import { createEdd, listEdd } from '../src/lib/server/dis/edd';
import { diaryEntries, editDiary, projectDiary } from '../src/lib/server/dis/edd-diary';
import { getMongoClient, getMongoDb } from '../src/lib/server/mongo';
import { stationService } from '../src/lib/server/services/station-service';

async function main() {
  const session = await stationService.createMockSession();
  const scope = { sessionId: session._id, stationId: 'kolarovo' };
  const profile: UserProfile = {
    userId: randomUUID(),
    name: 'Movement QA',
    role: 'operations_dispatcher',
    callsign: 'QA',
    trainingStage: 'certified',
    strikes: 0,
  };
  const db = await getMongoDb();
  try {
    await stationService.createStation(scope.sessionId, scope.stationId);
    await claimStation(scope, profile);
    const manual = {
      ...scope,
      trainNumber: 'QA-ORIGIN',
      trainType: 'Os',
      movement: 'origin',
      track: '11',
      schedArrival: '',
      schedDeparture: '',
    };
    const created = (await createEdd(manual, profile)).record;
    assert.equal(created.movement, 'origin');
    assert.deepEqual(journalRows(created), ['departure']);
    await assert.rejects(createEdd(manual, profile), /už v stanici existuje/);
    const attempts = await Promise.allSettled([
      createEdd({ ...manual, trainNumber: 'QA-CONCURRENT' }, profile),
      createEdd({ ...manual, trainNumber: 'QA-CONCURRENT' }, profile),
    ]);
    assert.equal(attempts.filter((r) => r.status === 'fulfilled').length, 1);
    assert.equal((await listEdd(scope)).filter((r) => r.trainNumber === 'QA-CONCURRENT').length, 1);
    await (
      await diaryEntries()
    ).updateOne({ ...scope, $id: created.$id }, { $set: { supersededBy: 'canonical-fixture' } });
    assert.equal(
      (await listEdd(scope)).some((r) => r.$id === created.$id),
      false,
    );
    await assert.rejects(
      editDiary(
        { ...scope, id: created.$id, expectedRevision: created.revision, action: 'start' },
        profile,
      ),
      /zlúčený/,
    );
    for (const movement of ['origin', 'terminus', 'pass', 'stop'] as const) {
      const fixture = { ...created };
      Reflect.deleteProperty(fixture, '_id');
      const candidate = {
        ...fixture,
        $id: `classify-${movement}`,
        trainNumber: `QA-${movement}`,
        movement: 'stop',
        timetableId: undefined,
        supersededBy: undefined,
      };
      const [seed] = await projectDiary([candidate]);
      const edited = (
        await editDiary(
          {
            ...scope,
            id: seed.$id,
            action: 'details',
            expectedRevision: seed.revision,
            notes: 'Keep my note',
          },
          profile,
        )
      ).record;
      const [classified] = await projectDiary(
        [edited],
        new Map([[seed.$id, { movement, timetableId: 'qa-timetable' }]]),
      );
      assert.equal(classified.movement, movement);
      assert.equal(classified.notes, 'Keep my note');
      assert.deepEqual(
        journalRows(classified),
        movement === 'origin'
          ? ['departure']
          : movement === 'terminus'
            ? ['arrival']
            : ['arrival', 'departure'],
      );
      if (movement !== 'stop')
        await assert.rejects(
          editDiary(
            {
              ...scope,
              id: classified.$id,
              action: 'details',
              expectedRevision: classified.revision,
              movement: 'stop',
            },
            profile,
          ),
          /určuje GVD/,
        );
    }
    const [entry] = await projectDiary([
      {
        ...scope,
        $id: 'departure-first',
        trainNumber: '3150',
        trainType: 'Os',
        direction: '',
        schedArrival: '15:00',
        schedDeparture: '15:02',
        actualArrival: '',
        actualDeparture: '',
        track: '1',
        status: 'scheduled',
        delayMinutes: 0,
      },
    ]);
    const command = { ...scope, id: entry.$id, action: 'record', date: '2005-06-01' };
    const departed = (
      await editDiary(
        {
          ...command,
          expectedRevision: entry.revision,
          event: 'departure',
          time: '15:10',
        },
        profile,
      )
    ).record;
    assert.equal(departed.actualArrival, '');
    assert.equal(departed.actualDeparture, '15:10');
    assert.equal(departed.dwell, false);
    await assert.rejects(
      editDiary(
        {
          ...command,
          expectedRevision: departed.revision,
          event: 'arrival',
          time: '15:11',
        },
        profile,
      ),
      /pred príchodom/,
    );
    const backfilled = (
      await editDiary(
        {
          ...command,
          expectedRevision: departed.revision,
          event: 'arrival',
          time: '15:04',
        },
        profile,
      )
    ).record;
    assert.equal(backfilled.status, 'departed');
    assert.equal(backfilled.dwell, false);
    assert.equal(backfilled.delayMinutes, 8);
    const corrected = (
      await editDiary(
        {
          ...command,
          action: 'correct',
          expectedRevision: backfilled.revision,
          event: 'departure',
          time: '15:09',
          reason: '',
        },
        profile,
      )
    ).record;
    assert.equal(corrected.delayMinutes, 7);
    assert.equal(corrected.history.length, 3);
    const persisted = await (await diaryEntries()).findOne({ ...scope, $id: entry.$id });
    assert.equal(persisted?.actualArrival, '15:04');
    assert.equal(persisted?.actualDeparture, '15:09');
    assert.equal(persisted?.eventDates.departure, '2005-06-01');
    assert.equal(persisted?.dwell, false);
    await assert.rejects(
      editDiary(
        {
          ...command,
          expectedRevision: departed.revision,
          event: 'departure',
          time: '15:12',
        },
        profile,
      ),
      /zmenil iný používateľ/,
    );
    console.log(
      'PASS: senior station access, historical departure-first recording, chronological validation, arrival backfill, reason-optional correction, persisted state and stale-write protection.',
    );
  } finally {
    for (const record of await listDocuments('edd_records', [
      Query.equal('sessionId', scope.sessionId),
    ]))
      await disDatabase().deleteDocument(databaseId, 'edd_records', record.$id);
    for (const name of [
      'edd_diary_entries',
      'session_station_claims',
      'stations',
      'station_actions',
    ])
      await db.collection(name).deleteMany({ sessionId: scope.sessionId });
    await db.collection('sessions').deleteOne({ _id: scope.sessionId as never });
    await (await getMongoClient()).close();
  }
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
