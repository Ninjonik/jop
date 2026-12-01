/** Real Mongo state, isolated local timetable, no production messaging or Appwrite writes. */
import { Databases } from 'node-appwrite';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mock } from 'node:test';
import { GET as getBoards } from '../apps/api/src/app/api/roblox/sessions/[sessionId]/boards/route';
import type { UserProfile } from '../src/lib/dis/appwrite-client';
import { formatMinute } from '../src/lib/dis/timetable';
import { getDisUniverseId } from '../src/lib/server/dis/places';
import { sessionClockSnapshot, setSessionClock } from '../src/lib/server/dis/session-clock';
import { manageTrainCancellation } from '../src/lib/server/dis/train-cancellation';
import { getMongoClient, getMongoDb } from '../src/lib/server/mongo';
import { passengerBoardRevision } from '../src/lib/server/roblox/passenger-board-events';
import {
  loadPassengerBoards,
  startPassengerBoardUpdates,
} from '../src/lib/server/roblox/passenger-boards';
import { robloxRuntimeInterpreter } from '../src/lib/server/roblox/roblox-open-cloud-port';
import { stationService } from '../src/lib/server/services/station-service';
const tag = `qa-boards-${randomUUID().slice(0, 8)}`;
const manager: UserProfile = {
  userId: tag,
  name: tag,
  role: 'operations_dispatcher',
  callsign: 'QA',
  trainingStage: 'certified',
  strikes: 0,
};
async function main() {
  process.env.ROBLOX_INBOUND_SECRET ||= randomUUID();
  mock.method(Databases.prototype, 'listDocuments', async () => ({ documents: [] }));
  const db = await getMongoDb();
  let sessionId = '';
  let stopUpdates: (() => Promise<void>) | undefined;
  const notifications: string[] = [];
  let waiter: (() => void) | undefined;
  function nextNotification() {
    return new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => {
        waiter = undefined;
        reject(new Error('No board event received'));
      }, 4000);
      waiter = () => {
        clearTimeout(timeout);
        waiter = undefined;
        resolve();
      };
    });
  }
  mock.method(robloxRuntimeInterpreter, 'sessionChanged', async (event) => {
    assert.equal(event.sessionId, sessionId);
    notifications.push(event.type);
    waiter?.();
  });
  try {
    const session = await stationService.createMockSession();
    sessionId = session._id;
    await stationService.createStation(sessionId, 'qa-a');
    await stationService.createStation(sessionId, 'qa-b');
    await db.collection('sessions').updateOne(
      { _id: sessionId as never },
      {
        $set: {
          interpreter: {
            kind: 'roblox',
            universeId: getDisUniverseId(),
            placeId: String(Date.now()),
            serverId: sessionId,
            heartbeat: { lastHeartbeatAt: new Date().toISOString() },
          },
        },
      },
    );
    const clock = await sessionClockSnapshot(sessionId);
    const minute = Math.floor(clock.secondOfDay / 60);
    const train = {
      id: tag,
      sessionId,
      updatedAt: new Date().toISOString(),
      trainNumber: '1001',
      trainType: 'Os',
      maxSpeed: 80,
      trainLength: 100,
      stops: [
        {
          station: 'qa-a',
          arrival: formatMinute(minute + 10),
          departure: formatMinute(minute + 10),
          track: '1',
        },
        {
          station: 'qa-b',
          arrival: formatMinute(minute + 30),
          departure: formatMinute(minute + 30),
          track: '2',
        },
      ],
    };
    await db.collection('session_timetables').insertOne(train);
    const before = await loadPassengerBoards(sessionId);
    assert.equal(before.stations[0].departures[0].number, '1001');
    assert.equal((await loadPassengerBoards(sessionId)).revision, before.revision);
    const initialEvent = nextNotification();
    stopUpdates = startPassengerBoardUpdates(db, sessionId);
    await initialEvent;
    assert.equal(await passengerBoardRevision(sessionId), before.revision);
    const count = notifications.length;
    await db.collection('sessions').updateOne(
      { _id: sessionId as never },
      {
        $set: { 'interpreter.heartbeat.lastHeartbeatAt': new Date().toISOString() },
      },
    );
    // Observe longer than the removed five-second interval: idle time and heartbeat-only
    // changes must not publish board messages or perform timetable reads.
    const catalogueReads = (
      Databases.prototype.listDocuments as unknown as { mock: { callCount(): number } }
    ).mock.callCount();
    await new Promise((resolve) => setTimeout(resolve, 5200));
    assert.equal(notifications.length, count);
    assert.equal(
      (
        Databases.prototype.listDocuments as unknown as { mock: { callCount(): number } }
      ).mock.callCount(),
      catalogueReads,
    );
    const clockEvent = nextNotification();
    const shifted = await setSessionClock({ sessionId, offsetMinutes: 120 });
    await clockEvent;
    const shiftedBoards = await loadPassengerBoards(sessionId);
    assert.equal(shiftedBoards.clock.offsetMinutes, 120);
    assert.ok((shiftedBoards.clock.secondOfDay - shifted.clock.secondOfDay + 86400) % 86400 <= 2);
    assert.notEqual(shiftedBoards.revision, before.revision);
    const resetEvent = nextNotification();
    await setSessionClock({ sessionId, offsetMinutes: 0 });
    await resetEvent;
    assert.equal((await loadPassengerBoards(sessionId)).clock.offsetMinutes, 0);
    await assert.rejects(
      manageTrainCancellation(
        { sessionId, timetableId: tag, fromStation: 'qa-a', reason: 'QA' },
        { ...manager, role: 'driver' },
      ),
      /oprávnenie/,
    );
    const cancellationEvent = nextNotification();
    const cancelled = await manageTrainCancellation(
      { sessionId, timetableId: tag, fromStation: 'qa-a', reason: 'QA porucha' },
      manager,
    );
    await cancellationEvent;
    assert.equal(cancelled.record.cancellation?.fromStation, 'qa-a');
    assert.notEqual(await passengerBoardRevision(sessionId), before.revision);
    const stored = await db
      .collection('edd_diary_entries')
      .findOne({ sessionId, timetableId: tag });
    assert.equal(stored?.cancellation.reason, 'QA porucha');
    assert.equal(stored?.history.at(-1).userId, tag);
    await assert.rejects(
      manageTrainCancellation(
        { sessionId, timetableId: tag, fromStation: 'qa-a', reason: 'duplicate' },
        manager,
      ),
      /už je zrušený/,
    );
    // Event-triggered reads see persisted changes immediately; no TTL needs to expire.
    const request = new Request(`http://localhost/api/roblox/sessions/${sessionId}/boards`, {
      headers: { authorization: `Bearer ${process.env.ROBLOX_INBOUND_SECRET}` },
    });
    const response = await getBoards(request, { params: Promise.resolve({ sessionId }) });
    assert.equal(response.status, 200, await response.clone().text());
    const next = await response.json();
    assert.notEqual(next.revision, before.revision);
    assert.equal(next.stations[0].departures[0].cancelled, true);
    const unchanged = await getBoards(
      new Request(request.url + '?revision=' + next.revision, request),
      { params: Promise.resolve({ sessionId }) },
    );
    assert.equal((await unchanged.json()).stations, null);
    await assert.rejects(
      manageTrainCancellation(
        {
          sessionId,
          timetableId: tag,
          fromStation: 'qa-a',
          reason: 'stale',
          restore: true,
          expectedRevision: 0,
        },
        manager,
      ),
      /zmenil/,
    );
    const restorationEvent = nextNotification();
    const restored = await manageTrainCancellation(
      {
        sessionId,
        timetableId: tag,
        fromStation: 'qa-a',
        reason: 'QA obnovenie',
        restore: true,
        expectedRevision: cancelled.record.revision,
      },
      manager,
    );
    await restorationEvent;
    assert.equal(restored.record.cancellation, null);
    await db
      .collection('edd_diary_entries')
      .updateOne(
        { sessionId, timetableId: tag },
        { $set: { actualDeparture: formatMinute(minute) } },
      );
    await assert.rejects(
      manageTrainCancellation(
        { sessionId, timetableId: tag, fromStation: 'qa-a', reason: 'past' },
        manager,
      ),
      /prešiel/,
    );
    await db.collection('sessions').updateOne(
      { _id: sessionId as never },
      {
        $set: {
          'interpreter.heartbeat.lastHeartbeatAt': new Date(Date.now() - 70_000).toISOString(),
        },
      },
    );
    await assert.rejects(loadPassengerBoards(sessionId), /Aktívna relácia/);
    console.log(
      'Passenger boards: persisted cancellation/restoration, authorization, stale revisions, past movement protection and conditional HTTP reads passed.',
    );
  } finally {
    await stopUpdates?.();
    if (sessionId)
      for (const name of [
        'sessions',
        'stations',
        'session_timetables',
        'edd_diary_entries',
        'session_clocks',
        'passenger_board_revisions',
        'station_actions',
        'session_activity',
        'mock_roblox_outbound_calls',
      ]) {
        await db
          .collection(name)
          .deleteMany(name === 'sessions' ? { _id: sessionId as never } : { sessionId });
      }
    mock.restoreAll();
    await (await getMongoClient()).close();
  }
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
