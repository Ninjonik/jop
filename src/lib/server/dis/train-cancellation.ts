import type { UserProfile } from '@/lib/dis/appwrite-client';
import { canManageTrainCancellations } from '@/lib/dis/permissions';
import { stationKey } from '@/lib/dis/timetable';
import { getStationDisplayName } from '@/lib/station/display-name';
import { z } from 'zod';
import { DisError } from './appwrite';
import { requireLiveSession } from './claims';
import { timetableEntryId } from './edd';
import { diaryEntries, editDiary, projectDiary } from './edd-diary';
import { loadSessionStationIds } from './session-stations';
import { loadOperatingTimetables } from './session-timetables';

const commandSchema = z.object({
  sessionId: z.string().min(1).max(64),
  timetableId: z.string().min(1).max(64),
  fromStation: z.string().min(1).max(128),
  reason: z.string().trim().min(1).max(500),
  restore: z.boolean().default(false),
  expectedRevision: z.number().int().min(0).optional(),
});
export async function manageTrainCancellation(input: unknown, profile: UserProfile) {
  if (!canManageTrainCancellations(profile.role))
    throw new DisError(403, 'Na zrušenie vlaku nemáte oprávnenie.');
  const command = commandSchema.parse(input);
  await requireLiveSession(command.sessionId);
  const train = (await loadOperatingTimetables(command.sessionId)).find(
    (train) => train.$id === command.timetableId,
  );
  if (!train) throw new DisError(404, 'Vlak neexistuje.');
  const index = train.stops.findIndex(
    (stop) => stationKey(stop.station) === stationKey(command.fromStation),
  );
  if (index < 0 || index === train.stops.length - 1)
    throw new DisError(400, 'Vyberte dopravný bod na trase vlaku.');
  const collection = await diaryEntries();
  let entry = await collection.findOne({
    sessionId: command.sessionId,
    timetableId: train.$id,
    'cancellation.fromStation': { $exists: true },
  });
  if (command.restore) {
    if (!entry || command.expectedRevision === undefined)
      throw new DisError(409, 'Obnovte údaje o zrušení vlaku.');
  } else {
    if (entry) throw new DisError(409, 'Vlak už je zrušený. Obnovte údaje.');
    const stop = train.stops[index];
    const stations = await loadSessionStationIds(command.sessionId);
    const stationId =
      stations.find((station) =>
        [station.stationId, getStationDisplayName(station.stationId)].some(
          (name) => stationKey(name) === stationKey(stop.station),
        ),
      )?.stationId || stop.station;
    const id = timetableEntryId({ sessionId: command.sessionId, stationId }, train.$id, index);
    const [projected] = await projectDiary(
      [
        {
          $id: id,
          sessionId: command.sessionId,
          stationId,
          trainNumber: train.trainNumber,
          trainType: train.trainType,
          direction: '',
          schedArrival: stop.arrival,
          schedDeparture: stop.departure,
          actualArrival: '',
          actualDeparture: '',
          track: stop.track,
          delayMinutes: 0,
          status: 'scheduled',
        },
      ],
      new Map([[id, { timetableId: train.$id, movement: index === 0 ? 'origin' : 'stop' }]]),
    );
    entry = await collection.findOne({ sessionId: command.sessionId, $id: projected.$id });
  }
  if (!entry) throw new DisError(409, 'Obnovte údaje o vlaku.');
  return editDiary(
    {
      sessionId: command.sessionId,
      stationId: entry.stationId,
      id: entry.$id,
      expectedRevision: command.restore ? command.expectedRevision : entry.revision,
      action: command.restore ? 'restore-route' : 'cancel-route',
      cancellationFrom: command.fromStation,
      reason: command.reason,
    },
    profile,
  );
}
