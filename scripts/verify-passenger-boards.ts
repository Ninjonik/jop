import type { RuntimeInvalidation } from '../src/lib/server/roblox/runtime-interpreter';
/** Real Mongo state, isolated local timetable, no production messaging or Appwrite writes. */
import { Databases } from 'node-appwrite';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mock } from 'node:test';
import { GET as getBoards } from '../apps/api/src/app/api/roblox/sessions/[sessionId]/boards/route';
import type { UserProfile } from '../src/lib/dis/appwrite-client';
import { formatMinute } from '../src/lib/dis/timetable';
import {
  changeBoardControl,
  changeBoardFields,
  loadBoardControl,
  reportBoardInventory,
} from '../src/lib/server/dis/passenger-board-control';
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
  mock.method(robloxRuntimeInterpreter, 'sessionChanged', async (event: RuntimeInvalidation) => {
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
    const dispatcher = { ...manager, role: 'dispatcher' as const };
    const scope = { sessionId, stationId: 'qa-a' };
    await assert.rejects(loadBoardControl(scope, dispatcher), { status: 403 });
    await db.collection('session_station_claims').insertOne({
      _id: `${tag}:claim` as never,
      ...scope,
      userId: tag,
      userName: tag,
      expiresAt: Date.now() + 60000,
    });
    assert.deepEqual((await loadBoardControl(scope, dispatcher)).groups, []);
    const inventoryEvent = nextNotification();
    await reportBoardInventory(sessionId, [
      {
        stationId: 'qa-a',
        groups: [{ key: 'departures', mode: 'departures', track: '', capacity: 5 }],
      },
    ]);
    await inventoryEvent;
    const automatic = await loadBoardControl(scope, dispatcher);
    assert.equal(automatic.groups.length, 1);
    await assert.rejects(loadBoardControl({ ...scope, stationId: 'qa-b' }, dispatcher), {
      status: 403,
    });
    const manualEvent = nextNotification();
    const command = {
      ...scope,
      revision: 0,
      control: { groupKey: 'departures', mode: 'manual', selected: [], hidden: [] },
    };
    await changeBoardControl(command, dispatcher);
    await manualEvent;
    assert.deepEqual(
      (await loadPassengerBoards(sessionId)).stations.find((s) => s.stationId === 'qa-a')
        ?.displayGroups?.departures,
      [],
    );
    await assert.rejects(changeBoardControl(command, dispatcher), { status: 409 });
    await assert.rejects(
      changeBoardControl({ ...command, revision: 1 }, { ...dispatcher, userId: `${tag}-other` }),
      { status: 403 },
    );
    const restoreEvent = nextNotification();
    await changeBoardControl(
      { ...command, revision: 1, control: { ...command.control, mode: 'automatic' } },
      dispatcher,
    );
    await restoreEvent;
    assert.equal(
      (await loadPassengerBoards(sessionId)).stations.find((s) => s.stationId === 'qa-a')
        ?.displayGroups?.departures.length,
      automatic.automatic?.departures.length,
    );
    assert.equal(
      (await db.collection('passenger_board_controls').findOne(scope))?.history.length,
      2,
    );
    const rowId = automatic.automatic!.departures[0].id;
    const fields = {
      ...scope,
      rowId,
      revision: 0,
      track: '9',
      delay: 25,
      operatingDate: automatic.clock!.date,
    };
    await assert.rejects(changeBoardFields(fields, { ...dispatcher, userId: `${tag}-other` }), {
      status: 403,
    });
    const fieldEvent = nextNotification();
    await changeBoardFields(fields, dispatcher);
    await fieldEvent;
    const corrected = (await loadPassengerBoards(sessionId)).stations.find(
      (s) => s.stationId === 'qa-a',
    )!.departures[0];
    assert.equal(corrected.track, '9');
    assert.equal(corrected.delay, 25);
    assert.equal(
      (await loadPassengerBoards(sessionId, true)).stations.find((s) => s.stationId === 'qa-a')!
        .departures[0].track,
      '1',
    );
    await assert.rejects(changeBoardFields(fields, dispatcher), { status: 409 });
    await assert.rejects(
      changeBoardFields({ ...fields, revision: 1, operatingDate: '2000-01-01' }, dispatcher),
      { status: 409 },
    );
    const hideEvent = nextNotification();
    await changeBoardFields({ ...fields, revision: 1, action: 'hide' }, dispatcher);
    await hideEvent;
    assert.equal(
      (await loadPassengerBoards(sessionId)).stations.find((s) => s.stationId === 'qa-a')!
        .departures.length,
      0,
    );
    assert.equal((await loadBoardControl(scope, dispatcher)).automatic!.departures.length, 1);
    const unhideEvent = nextNotification();
    await changeBoardFields({ ...fields, revision: 2, action: 'restore' }, dispatcher);
    await unhideEvent;
    assert.equal(
      (await loadPassengerBoards(sessionId)).stations.find((s) => s.stationId === 'qa-a')!
        .departures.length,
      1,
    );
    const expiryEvent = nextNotification();
    await db
      .collection('passenger_board_overrides')
      .updateOne(scope, { $set: { operatingDate: '2000-01-01' } });
    await expiryEvent;
    const expired = await loadBoardControl(scope, dispatcher);
    assert.equal(expired.overrides!.entries.length, 0);
    assert.equal(expired.overrides!.revision, 3);
    assert.equal(
      (await loadPassengerBoards(sessionId)).stations.find((s) => s.stationId === 'qa-a')!
        .departures[0].track,
      '1',
    );
    const removeEvent = nextNotification();
    await reportBoardInventory(sessionId, []);
    await removeEvent;
    assert.deepEqual((await loadBoardControl(scope, dispatcher)).groups, []);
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
    // A previous in-flight projection may publish first; wait for this committed
    // cancellation's exact projection rather than treating any hint as its ack.
    const cancellationRevision = (await loadPassengerBoards(sessionId)).revision;
    for (
      let attempt = 0;
      attempt < 40 && (await passengerBoardRevision(sessionId)) !== cancellationRevision;
      attempt++
    )
      await new Promise((resolve) => setTimeout(resolve, 50));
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
        'passenger_board_inventory',
        'passenger_board_controls',
        'passenger_board_overrides',
        'session_station_claims',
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
