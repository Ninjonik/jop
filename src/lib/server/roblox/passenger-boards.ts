import type { EddEntry } from '@/lib/dis/edd';
import {
  applyBoardOverrides,
  boardRows,
  dailyBoardControl,
} from '@/lib/dis/passenger-board-control';
import {
  passengerBoardProjection,
  type PassengerTrainLocation,
} from '@/lib/roblox/passenger-boards';
import { physicalVehicleTrackLocation } from '@/lib/station/track-location';
import { isPublicStation } from '@/lib/station/visibility';
import type { ChangeStream, Db } from 'mongodb';
import { createHash } from 'node:crypto';
import { DisError } from '../dis/appwrite';
import { diaryEntries } from '../dis/edd-diary';
import type {
  BoardControlDocument,
  BoardInventory,
  BoardOverrideDocument,
} from '../dis/passenger-board-control';
import { sessionClockSnapshot } from '../dis/session-clock';
import { loadSessionStationIds, loadSessionTrackLabels } from '../dis/session-stations';
import { loadOperatingTimetables } from '../dis/session-timetables';
import { getMongoDb } from '../mongo';
import { gsmRRepository } from '../repositories/gsm-r-repository';
import { sessionRepository } from '../repositories/session-repository';
import { isRobloxSessionLive } from '../services/station-service';
import { robloxRuntimeInterpreter } from './roblox-open-cloud-port';

export async function loadPassengerBoards(sessionId: string, automaticOnly = false) {
  const session = await sessionRepository.findPhysicalLocationSnapshot(sessionId);
  if (!session || session.interpreter.kind !== 'roblox' || !isRobloxSessionLive(session))
    throw new DisError(404, 'Aktívna relácia neexistuje.');
  return buildPassengerBoards(sessionId, session, automaticOnly);
}
async function buildPassengerBoards(
  sessionId: string,
  session: NonNullable<Awaited<ReturnType<typeof sessionRepository.findPhysicalLocationSnapshot>>>,
  automaticOnly = false,
) {
  const [timetables, records, stationIds, labels, vehicles, clock] = await Promise.all([
    loadOperatingTimetables(sessionId),
    (await diaryEntries())
      .find({ sessionId }, { projection: { history: 0, journal: 0 } })
      .toArray(),
    loadSessionStationIds(sessionId),
    loadSessionTrackLabels(sessionId),
    gsmRRepository.listBoardLocations(sessionId),
    sessionClockSnapshot(sessionId),
  ]);
  const locations: PassengerTrainLocation[] = vehicles.map((vehicle) => ({
    trainNumber: vehicle.binding.trainNumber,
    ...physicalVehicleTrackLocation(session, vehicle.sensorId, labels),
  }));
  const { stations, nextChangeMinute } = passengerBoardProjection(
    timetables,
    records as EddEntry[],
    stationIds.map((station) => station.stationId).filter(isPublicStation),
    locations,
    clock.date,
    Math.floor(clock.secondOfDay / 60),
  );
  if (!automaticOnly) {
    const db = await getMongoDb();
    const [inventory, controls, overrides] = await Promise.all([
      db.collection<BoardInventory>('passenger_board_inventory').findOne({ _id: sessionId }),
      db
        .collection<BoardControlDocument>('passenger_board_controls')
        .find({ sessionId }, { projection: { history: 0 } })
        .toArray(),
      db
        .collection<BoardOverrideDocument>('passenger_board_overrides')
        .find({ sessionId }, { projection: { history: 0 } })
        .toArray(),
    ]);
    for (const station of stations) {
      Object.assign(
        station,
        applyBoardOverrides(
          station,
          overrides.find((value) => value.stationId === station.stationId),
          clock.date,
        ),
      );
      const groups =
        inventory?.stations.find((s) => s.stationId === station.stationId)?.groups || [];
      Object.assign(station, {
        displayGroups: Object.fromEntries(
          groups.map((group) => [
            group.key,
            boardRows(
              station,
              group,
              controls
                .filter((c) => c.stationId === station.stationId && c.groupKey === group.key)
                .map((c) => dailyBoardControl(c, clock.date))[0],
            ),
          ]),
        ),
      });
    }
  }
  const revision = createHash('sha256')
    .update(JSON.stringify({ date: clock.date, offsetMinutes: clock.offsetMinutes, stations }))
    .digest('hex');
  return {
    revision,
    stations,
    clock,
    nextChangeAt: clock.serverUnixMs + (nextChangeMinute * 60 - clock.secondOfDay) * 1000,
  };
}

/** Changes and explicitly scheduled timetable boundaries drive board updates. No polling loop. */
export function startPassengerBoardUpdates(db: Db, onlySessionId?: string) {
  let stopped = false;
  let changes: ChangeStream | undefined;
  const pending = new Set<string>();
  const timers = new Map<string, ReturnType<typeof setTimeout>>();
  const retries = new Map<string, ReturnType<typeof setTimeout>>();
  const failedNotifications = new Set<string>();
  let draining = false;
  const revisions = db.collection<{ _id: string; sessionId: string; revision: string }>(
    'passenger_board_revisions',
  );

  function forget(sessionId: string) {
    clearTimeout(timers.get(sessionId));
    timers.delete(sessionId);
    clearTimeout(retries.get(sessionId));
    retries.delete(sessionId);
    failedNotifications.delete(sessionId);
  }
  function enqueue(sessionId: string) {
    if (stopped || (onlySessionId && onlySessionId !== sessionId)) return;
    pending.add(sessionId);
    void drain();
  }
  async function refresh(sessionId: string) {
    const session = await sessionRepository.findPhysicalLocationSnapshot(sessionId);
    if (!session || session.interpreter.kind !== 'roblox' || !isRobloxSessionLive(session)) {
      forget(sessionId);
      await revisions.deleteOne({ sessionId });
      return;
    }
    const next = await buildPassengerBoards(sessionId, session);
    if (stopped) return;
    clearTimeout(timers.get(sessionId));
    const boundary = setTimeout(
      () => enqueue(sessionId),
      Math.max(1, next.nextChangeAt - Date.now()),
    );
    boundary.unref();
    timers.set(sessionId, boundary);
    const previous = await revisions.findOne({ _id: sessionId });
    if (previous?.revision === next.revision && !failedNotifications.has(sessionId)) return;
    // Persist before publishing: existing bridge heartbeats can repair a lost hint.
    await revisions.updateOne(
      { _id: sessionId },
      { $set: { sessionId, revision: next.revision } },
      { upsert: true },
    );
    failedNotifications.add(sessionId);
    await robloxRuntimeInterpreter.sessionChanged({
      type: 'boards:changed',
      sessionId,
      issuedAt: new Date().toISOString(),
    });
    failedNotifications.delete(sessionId);
    clearTimeout(retries.get(sessionId));
    retries.delete(sessionId);
  }
  async function drain() {
    if (draining || stopped) return;
    draining = true;
    try {
      while (pending.size && !stopped) {
        const sessionId = pending.values().next().value!;
        pending.delete(sessionId);
        try {
          await refresh(sessionId);
        } catch (error) {
          console.error(`[passenger-boards] Event refresh failed for ${sessionId}:`, error);
          if (!retries.has(sessionId) && !stopped) {
            const retry = setTimeout(() => {
              retries.delete(sessionId);
              enqueue(sessionId);
            }, 2000);
            retry.unref();
            retries.set(sessionId, retry);
          }
        }
      }
    } finally {
      draining = false;
    }
  }
  async function resynchronize(placeId?: string) {
    for (const session of await sessionRepository.listLiveRobloxSessionSummaries(
      Date.now(),
      placeId,
    ))
      enqueue(session._id);
  }
  type BoardChange = {
    operationType: string;
    ns?: { coll: string };
    documentKey?: { _id: unknown };
    fullDocument?: { sessionId?: string; placeId?: string };
    changedFields?: string[];
    updateDescription?: { removedFields?: string[] };
  };
  async function changed(change: BoardChange) {
    const collection = change.ns?.coll;
    const keys = [
      ...(change.changedFields || []),
      ...(change.updateDescription?.removedFields || []),
    ];
    if (change.operationType === 'update') {
      if (
        collection === 'sessions' &&
        timers.has(String(change.documentKey?._id)) &&
        keys.every((key) => key === 'updatedAt' || key.startsWith('interpreter.heartbeat'))
      )
        return;
      if (
        collection === 'stations' &&
        !keys.some((key) => key === 'layout' || key.startsWith('layout.'))
      )
        return;
      if (
        collection === 'gsm_r_vehicles' &&
        !keys.some((key) => key === 'binding' || key.startsWith('binding.'))
      )
        return;
    }
    const sessionId =
      collection === 'sessions' ? String(change.documentKey?._id) : change.fullDocument?.sessionId;
    if (collection === 'stations') globalThis.__jopStationCatalogues?.clear();
    if (collection === 'session_timetables') globalThis.__jopSessionTimetableCache?.clear();
    if (collection === 'passenger_board_catalogue_changes')
      globalThis.__jopTimetableCache?.delete(change.fullDocument?.placeId || '');
    if (sessionId) enqueue(sessionId);
    else await resynchronize(change.fullDocument?.placeId);
  }
  async function watch() {
    while (!stopped) {
      try {
        changes = db.watch(
          [
            {
              $match: {
                operationType: { $in: ['insert', 'replace', 'update', 'delete'] },
                'ns.coll': {
                  $in: [
                    'sessions',
                    'stations',
                    'edd_diary_entries',
                    'session_timetables',
                    'gsm_r_vehicles',
                    'session_clocks',
                    'passenger_board_catalogue_changes',
                    'passenger_board_inventory',
                    'passenger_board_controls',
                    'passenger_board_overrides',
                  ],
                },
              },
            },
            {
              $set: {
                changedFields: {
                  $map: {
                    input: {
                      $objectToArray: { $ifNull: ['$updateDescription.updatedFields', {}] },
                    },
                    as: 'field',
                    in: '$$field.k',
                  },
                },
              },
            },
            {
              $project: {
                operationType: 1,
                ns: 1,
                documentKey: 1,
                'fullDocument.sessionId': 1,
                'fullDocument.placeId': 1,
                changedFields: 1,
                'updateDescription.removedFields': 1,
              },
            },
          ],
          { fullDocument: 'updateLookup', maxAwaitTimeMS: 100 },
        );
        const first = await changes.tryNext();
        globalThis.__jopStationCatalogues?.clear();
        globalThis.__jopSessionTimetableCache?.clear();
        globalThis.__jopTimetableCache?.clear();
        await resynchronize();
        if (first) await changed(first as BoardChange);
        for await (const change of changes) await changed(change as BoardChange);
      } catch (error) {
        if (stopped) return;
        console.error('[passenger-boards] Change stream disconnected:', error);
        await new Promise((resolve) => setTimeout(resolve, 1000));
      } finally {
        await changes?.close();
        changes = undefined;
      }
    }
  }
  void watch();
  return async () => {
    stopped = true;
    pending.clear();
    for (const id of new Set([...timers.keys(), ...retries.keys()])) forget(id);
    await changes?.close();
  };
}
