import type { UserProfile } from '@/lib/dis/appwrite-client';
import { inferMovement, type EddEntry, type EddMovement } from '@/lib/dis/edd';
import { blockMethod } from '@/lib/dis/edd-block';
import { lineTrackLookup } from '@/lib/dis/line-track';
import type { EddRecord } from '@/lib/dis/records';
import { clockSchema, stationKey, type Timetable } from '@/lib/dis/timetable';
import { trainCategorySchema } from '@/lib/dis/train-categories';
import { getStationDisplayName } from '@/lib/station/display-name';
import { isPublicStation } from '@/lib/station/visibility';
import { AppwriteException, Query, type Models } from 'node-appwrite';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { sessionRepository } from '../repositories/session-repository';
import { stationRepository } from '../repositories/station-repository';
import { databaseId, disDatabase, DisError, listDocuments } from './appwrite';
import { requireStationClaim } from './claims';
import { diaryEntries, editDiary, projectDiary } from './edd-diary';
import { getDisUniverseId } from './places';
import { loadRailwayNetwork } from './railway-network';
import { loadSessionStationIds } from './session-stations';
import { loadOperatingTimetables } from './session-timetables';

const identity = z.string().trim().min(1).max(64);
export const scopeSchema = z.object({ sessionId: identity, stationId: identity });
export type DisScope = z.infer<typeof scopeSchema>;
export async function requireStation(scope: DisScope) {
  const [station, session] = await Promise.all([
    stationRepository.findIdentity(scope.sessionId, scope.stationId),
    sessionRepository.findById(scope.sessionId),
  ]);
  if (!station || !session || session.status !== 'active')
    throw new DisError(404, 'Aktívna stanica neexistuje.');
  return station;
}
export async function listEdd(scope: DisScope) {
  await requireStation(scope);
  const records = await listStoredEdd(scope);
  const existingIds = new Set(records.map((record) => record.$id));
  let imported = 0;
  const onward = new Map<string, { nextTransportPoint?: string; nextControlledArea?: string }>();
  const controlledAreas = await loadSessionStationIds(scope.sessionId);
  const suggestedTracks = new Map<string, EddEntry['suggestedLineTracks']>();
  const predecessors = new Map<string, string>();
  const hints = new Map<string, { movement: EddMovement; timetableId: string }>();
  const session = await sessionRepository.findById(scope.sessionId);
  if (
    session?.interpreter.kind === 'roblox' &&
    session.interpreter.universeId === getDisUniverseId()
  ) {
    const [timetables, topology] = await Promise.all([
      loadOperatingTimetables(scope.sessionId),
      loadRailwayNetwork(session.interpreter.placeId).catch((error) => {
        if (error instanceof DisError && error.status === 404) return null;
        throw error;
      }),
    ]);
    const track = topology ? lineTrackLookup(topology.network) : undefined;
    for (const timetable of timetables) {
      imported += (await persistTimetableStops(scope, timetable, 'system:gvd', existingIds))
        .imported;
      timetable.stops.forEach((stop, index) => {
        if (stationKey(stop.station) === stationKey(scope.stationId)) {
          if (track)
            suggestedTracks.set(timetableEntryId(scope, timetable.$id, index), {
              arrival:
                index > 0
                  ? track(timetable.stops[index - 1].station, stop.station, 'arrival')
                  : undefined,
              departure:
                index < timetable.stops.length - 1
                  ? track(stop.station, timetable.stops[index + 1].station, 'departure')
                  : undefined,
            });
          const following = timetable.stops.slice(index + 1);
          const previous = timetable.stops
            .slice(0, index)
            .reverse()
            .map((point) =>
              controlledAreas.find((area) =>
                [area.stationId, getStationDisplayName(area.stationId)].some(
                  (name) => stationKey(name) === stationKey(point.station),
                ),
              ),
            )
            .find(Boolean);
          if (previous)
            predecessors.set(timetableEntryId(scope, timetable.$id, index), previous.stationId);
          const area = following
            .map((point) =>
              controlledAreas.find(
                (area) =>
                  area.stationId !== scope.stationId &&
                  isPublicStation(area.stationId) &&
                  [area.stationId, getStationDisplayName(area.stationId)].some(
                    (name) => stationKey(name) === stationKey(point.station),
                  ),
              ),
            )
            .find(Boolean);
          onward.set(timetableEntryId(scope, timetable.$id, index), {
            nextTransportPoint: following[0]?.station,
            nextControlledArea: area ? getStationDisplayName(area.stationId) : undefined,
          });
          hints.set(timetableEntryId(scope, timetable.$id, index), {
            movement: inferMovement(stop, index, timetable.stops.length),
            timetableId: timetable.$id,
          });
        }
      });
    }
  }
  const standalone = await (
    await diaryEntries()
  )
    .find({ sessionId: scope.sessionId, stationId: scope.stationId, journalStandalone: true })
    .toArray();
  const neighbours = predecessors.size
    ? await (
        await diaryEntries()
      )
        .find({
          sessionId: scope.sessionId,
          stationId: { $in: [...new Set(predecessors.values())] },
          status: { $ne: 'cancelled' },
        })
        .toArray()
    : [];
  const board = await stationRepository.findBySessionAndStationId(scope.sessionId, scope.stationId);
  return [
    ...(await projectDiary(imported ? await listStoredEdd(scope) : records, hints)),
    ...standalone,
  ]
    .filter((record) => !record.supersededBy)
    .map((record) => {
      const previous = neighbours.find(
        (n) =>
          n.stationId === predecessors.get(record.$id) &&
          n.timetableId === record.timetableId &&
          n.trainNumber === record.trainNumber,
      );
      return {
        ...record,
        ...onward.get(record.$id),
        suggestedLineTracks: suggestedTracks.get(record.$id),
        neighbourStations: {
          arrival: predecessors.get(record.$id),
          departure: controlledAreas.find(
            (a) =>
              getStationDisplayName(a.stationId) === onward.get(record.$id)?.nextControlledArea,
          )?.stationId,
        },
        blockWorking:
          session && board
            ? {
                arrival: predecessors.has(record.$id)
                  ? blockMethod(session, [board], scope.stationId, predecessors.get(record.$id)!)
                  : undefined,
                departure: (() => {
                  const next = controlledAreas.find(
                    (a) =>
                      getStationDisplayName(a.stationId) ===
                      onward.get(record.$id)?.nextControlledArea,
                  );
                  return next
                    ? blockMethod(session, [board], scope.stationId, next.stationId)
                    : undefined;
                })(),
              }
            : {},
        ...neighbourMovement(record, previous),
      };
    });
}
function neighbourMovement(record: EddEntry, previous?: EddEntry) {
  if (!previous?.actualDeparture) return {};
  const event =
    previous.history.find(
      (h) => h.action === 'record:departure' || h.action === 'record:passage',
    ) ?? previous.history.at(-1);
  const at = event?.at || previous.journalStartedAt || '';
  const time = previous.actualDeparture;
  const track = previous.journal?.departure?.lineTrack?.value || '';
  return {
    journalStartedAt: record.journalStartedAt || record.history[0]?.at || at,
    incomingDeparture: {
      id: previous.$id + '@' + at,
      from: previous.stationId,
      at,
      time,
      track,
      userId: event?.userId || '',
    },
    journal: {
      ...record.journal,
      arrival: {
        ...record.journal?.arrival,
        neighbourDeparture: {
          value: time,
          date: previous.eventDates?.departure || '',
          source: 'neighbour-record',
          at,
        },
      },
    },
  };
}
export function timetableEntryId(scope: DisScope, timetableId: string, index: number) {
  return createHash('sha256')
    .update(JSON.stringify([scope.sessionId, scope.stationId, timetableId, index]))
    .digest('hex')
    .slice(0, 36);
}
function listStoredEdd(scope: DisScope) {
  return listDocuments<Models.Document & EddRecord>('edd_records', [
    Query.equal('sessionId', scope.sessionId),
    Query.equal('stationId', scope.stationId),
    Query.orderAsc('schedArrival'),
  ]);
}
const createSchema = scopeSchema.extend({
  trainNumber: z.string().trim().min(1).max(32),
  trainType: trainCategorySchema,
  schedArrival: z.union([clockSchema, z.literal('')]),
  schedDeparture: z.union([clockSchema, z.literal('')]),
  track: z.string().trim().max(16),
  direction: z.string().trim().max(128).default(''),
  movement: z.enum(['stop', 'origin', 'terminus', 'pass']).optional(),
});
export async function createEdd(body: unknown, profile: UserProfile) {
  const command = createSchema.parse(body);
  await requireStationClaim(command.sessionId, command.stationId, profile);
  await requireStation(command);
  if ((await listEdd(command)).some((record) => record.trainNumber === command.trainNumber))
    throw new DisError(
      409,
      'Vlak s týmto číslom už v stanici existuje. Vyberte ho v Denníku alebo v Pláne vlakov.',
    );
  if (!command.movement && !command.schedArrival && !command.schedDeparture)
    throw new DisError(400, 'Zadajte aspoň jeden plánovaný čas.');
  const { movement, ...stored } = command;
  // Concurrent submissions for the same manual train must share one identity.
  const manualId = createHash('sha256')
    .update(JSON.stringify(['manual', command.sessionId, command.stationId, command.trainNumber]))
    .digest('hex')
    .slice(0, 36);
  let record;
  try {
    record = await disDatabase().createDocument(databaseId, 'edd_records', manualId, {
      ...stored,
      actualArrival: '',
      actualDeparture: '',
      delayMinutes: 0,
      status: 'scheduled',
      reportedBy: profile.userId,
    });
  } catch (error) {
    if (error instanceof AppwriteException && error.code === 409)
      throw new DisError(
        409,
        'Vlak s týmto číslom už v stanici existuje. Vyberte ho v Denníku alebo v Pláne vlakov.',
      );
    throw error;
  }
  const [entry] = await projectDiary([record as unknown as EddRecord]);
  const journalStartedAt = new Date().toISOString();
  const chosenMovement = movement || entry.movement;
  await (
    await diaryEntries()
  ).updateOne(
    {
      sessionId: command.sessionId,
      stationId: command.stationId,
      $id: entry.$id,
      revision: entry.revision,
    },
    { $set: { movement: chosenMovement, journalStartedAt } },
  );
  return { record: { ...entry, movement: chosenMovement, journalStartedAt } };
}
export async function importTimetable(body: unknown, profile: UserProfile) {
  const command = scopeSchema.extend({ timetableId: identity }).parse(body);
  await requireStationClaim(command.sessionId, command.stationId, profile);
  await requireStation(command);
  const session = await sessionRepository.findById(command.sessionId);
  if (
    !session ||
    session.interpreter.kind !== 'roblox' ||
    session.interpreter.universeId !== getDisUniverseId()
  )
    throw new DisError(400, 'Relácia nemá priradené miesto v tomto universe.');
  const timetable = (await loadOperatingTimetables(command.sessionId)).find(
    (item) => item.$id === command.timetableId,
  );
  if (!timetable) throw new DisError(404, 'Grafikon neexistuje.');
  if (!timetable.stops.some((stop) => stationKey(stop.station) === stationKey(command.stationId)))
    throw new DisError(400, 'Grafikon nemá zastavenie s ID vybranej stanice.');
  return persistTimetableStops(command, timetable, profile.userId);
}

async function persistTimetableStops(
  scope: DisScope,
  timetable: Timetable,
  reportedBy: string,
  existingIds?: Set<string>,
) {
  const stops = timetable.stops
    .map((stop, index) => ({ stop, index }))
    .filter(({ stop }) => stationKey(stop.station) === stationKey(scope.stationId));
  let imported = 0;
  for (const { stop, index } of stops) {
    const id = timetableEntryId(scope, timetable.$id, index);
    if (existingIds?.has(id)) continue;
    try {
      await disDatabase().createDocument(databaseId, 'edd_records', id, {
        sessionId: scope.sessionId,
        stationId: scope.stationId,
        trainNumber: timetable.trainNumber,
        trainType: timetable.trainType,
        direction: `${timetable.stops[0].station} → ${timetable.stops.at(-1)!.station}`.slice(
          0,
          128,
        ),
        schedArrival: stop.arrival,
        schedDeparture: stop.departure,
        track: stop.track,
        actualArrival: '',
        actualDeparture: '',
        delayMinutes: 0,
        status: 'scheduled',
        reportedBy,
      });
      imported++;
    } catch (error) {
      if (!(error instanceof AppwriteException) || error.code !== 409) throw error;
    }
  }
  return { imported };
}
export async function recordEddEvent(body: unknown, profile: UserProfile) {
  const command = scopeSchema
    .extend({
      id: identity,
      event: z.enum(['arrival', 'departure', 'passage']),
      time: z.string().optional(),
      date: z.string().optional(),
      expectedRevision: z.number().int().nonnegative().optional(),
    })
    .parse(body);
  await requireStationClaim(command.sessionId, command.stationId, profile);
  const record = (await listEdd(command)).find((r) => r.$id === command.id);
  if (!record) throw new DisError(404, 'Záznam nepatrí vybranej stanici.');
  return editDiary(
    { ...command, action: 'record', expectedRevision: command.expectedRevision ?? record.revision },
    profile,
  );
}
