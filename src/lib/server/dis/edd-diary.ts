import type { UserProfile } from '@/lib/dis/appwrite-client';
import {
  eddTimeSchema,
  formatEddMessage,
  messageKinds,
  movementPatch,
  stationForms,
  type EddEntry,
  type EddMessage,
  type EddMovement,
} from '@/lib/dis/edd';
import { blockMethod } from '@/lib/dis/edd-block';
import {
  canEditJournalColumn,
  confirmedTelephoneMode,
  isTelephoneJournalColumn,
  journalEditSchema,
  journalMessageUpdates,
  telephoneProcedureApplies,
} from '@/lib/dis/edd-journal';
import { canManageTrainCancellations } from '@/lib/dis/permissions';
import type { EddRecord } from '@/lib/dis/records';
import { stationKey } from '@/lib/dis/timetable';
import { getStationDisplayName } from '@/lib/station/display-name';
import { isPublicStation } from '@/lib/station/visibility';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { getMongoDb } from '../mongo';
import { sessionRepository } from '../repositories/session-repository';
import { stationRepository } from '../repositories/station-repository';
import { DisError } from './appwrite';
import { chatMessagesCollection, sendChat } from './chat';
import { requireLiveSession, requireStationClaim } from './claims';
import { sessionClockSnapshot } from './session-clock';
import { loadSessionStationIds } from './session-stations';
import { loadOperatingTimetables } from './session-timetables';

const identity = z.string().trim().min(1).max(64);
const scope = z.object({ sessionId: identity, stationId: identity });
const date = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((s) => !Number.isNaN(Date.parse(s)) && new Date(s).toISOString().slice(0, 10) === s);
const entryKey = (r: Pick<EddRecord, 'sessionId' | 'stationId' | '$id'>) =>
  JSON.stringify([r.sessionId, r.stationId, r.$id]);
let diaryIndex: Promise<unknown> | undefined;
export async function diaryEntries() {
  const collection = (await getMongoDb()).collection<EddEntry & { _id: string }>(
    'edd_diary_entries',
  );
  // Shared traffic snapshots read one session, without scanning every historical diary.
  diaryIndex ??= Promise.all([
    collection.createIndex({ sessionId: 1 }),
    collection.createIndex(
      { sessionId: 1, timetableId: 1 },
      {
        unique: true,
        name: 'one_train_cancellation',
        partialFilterExpression: { 'cancellation.fromStation': { $exists: true } },
      },
    ),
  ]).catch((error) => {
    diaryIndex = undefined;
    throw error;
  });
  await diaryIndex;
  return collection;
}
let messageIndexes: Promise<unknown> | undefined;
async function messages() {
  const collection = await chatMessagesCollection();
  messageIndexes ??= collection
    .createIndex(
      { sessionId: 1, eddResponseTo: 1 },
      { unique: true, partialFilterExpression: { eddResponseTo: { $type: 'string' } } },
    )
    .catch((error) => {
      messageIndexes = undefined;
      throw error;
    });
  await messageIndexes;
  return collection;
}

/** Retain Appwrite's existing records/IDs. The revisioned overlay owns new actuals and history. */
export async function projectDiary(
  records: EddRecord[],
  hints = new Map<string, { movement: EddMovement; timetableId: string }>(),
) {
  if (!records.length) return [];
  const collection = await diaryEntries();
  const keys = records.map(entryKey);
  const existing = await collection.find({ _id: { $in: keys } }).toArray();
  const byId = new Map(existing.map((record) => [record.$id, record]));
  const missing = records.filter((record) => !byId.has(record.$id));
  const changedHints = [...hints].filter(([id, hint]) => {
    const record = byId.get(id);
    return (
      record &&
      !record.actualArrival &&
      !record.actualDeparture &&
      (record.movement !== hint.movement || record.timetableId !== hint.timetableId)
    );
  });
  if (missing.length) {
    try {
      await collection.bulkWrite(
        missing.map((record) => ({
          updateOne: {
            filter: { _id: entryKey(record) },
            upsert: true,
            update: {
              $setOnInsert: {
                ...record,
                revision: 0,
                movement:
                  hints.get(record.$id)?.movement ||
                  (!record.schedArrival ? 'origin' : !record.schedDeparture ? 'terminus' : 'stop'),
                notes:
                  typeof (record as EddEntry).notes === 'string' ? (record as EddEntry).notes : '',
                history: [],
                eventDates: {},
                ...hints.get(record.$id),
              },
            },
          },
        })),
        { ordered: false },
      );
    } catch (error) {
      if ((error as { code?: number }).code !== 11000) throw error;
    }
  }
  if (changedHints.length)
    await collection.bulkWrite(
      changedHints.map(([id, hint]) => ({
        updateOne: {
          filter: { _id: entryKey({ ...records[0], $id: id }), revision: byId.get(id)!.revision },
          update: { $set: hint, $inc: { revision: 1 } },
        },
      })),
    );
  const result =
    missing.length || changedHints.length
      ? await collection.find({ _id: { $in: keys } }).toArray()
      : existing;
  const indexed = new Map(result.map((record) => [record.$id, record]));
  return records.map((record) => indexed.get(record.$id)!);
}

export const editDiarySchema = scope.extend({
  id: identity,
  expectedRevision: z.number().int().nonnegative(),
  action: z.enum([
    'journal',
    'start',
    'record',
    'correct',
    'details',
    'cancel',
    'restore',
    'train',
    'cancel-route',
    'restore-route',
  ]),
  cancellationFrom: identity.optional(),
  journalEdit: journalEditSchema.optional(),
  telephoneNeighbour: identity.optional(),
  lineTrackContext: z.string().trim().max(16).optional(),
  telephoneWorking: z.boolean().optional(),
  disruption: z
    .object({
      category: z.string().trim().min(1).max(64),
      minutes: z.number().int().min(0).max(1440),
      explanation: z.string().trim().max(500),
    })
    .optional(),
  arrival: eddTimeSchema.optional(),
  departure: eddTimeSchema.optional(),
  arrivalDate: date.optional(),
  departureDate: date.optional(),
  dwell: z.boolean().optional(),
  event: z.enum(['arrival', 'departure', 'passage']).optional(),
  time: eddTimeSchema.optional(),
  date: date.optional(),
  reason: z.string().trim().max(500).default(''),
  track: z.string().trim().max(16).optional(),
  notes: z.string().trim().max(500).optional(),
  movement: z.enum(['stop', 'origin', 'terminus', 'pass']).optional(),
});
export async function editDiary(input: unknown, profile: UserProfile) {
  const c = editDiarySchema.parse(input);
  if (
    ['cancel-route', 'restore-route'].includes(c.action) &&
    canManageTrainCancellations(profile.role)
  )
    await requireLiveSession(c.sessionId);
  else await requireStationClaim(c.sessionId, c.stationId, profile);
  const collection = await diaryEntries();
  const _id = entryKey({ ...c, $id: c.id });
  const entry = await collection.findOne({ _id });
  if (!entry) throw new DisError(404, 'Záznam nepatrí vybranej stanici.');
  if (entry.supersededBy)
    throw new DisError(409, 'Záznam bol zlúčený s vlakom z GVD. Obnovte denník.');
  if (entry.revision !== c.expectedRevision)
    throw new DisError(409, 'Záznam zmenil iný používateľ. Obnovte denník.');
  if (['train', 'record', 'correct'].includes(c.action)) {
    const cancellation = await collection.findOne({
      sessionId: c.sessionId,
      trainNumber: entry.trainNumber,
      ...(entry.timetableId ? { timetableId: entry.timetableId } : {}),
      'cancellation.fromStation': { $exists: true },
    });
    if (cancellation?.cancellation) {
      const train = (await loadOperatingTimetables(c.sessionId)).find((t) =>
        entry.timetableId ? t.$id === entry.timetableId : t.trainNumber === entry.trainNumber,
      );
      const index =
        train?.stops.findIndex((s) => stationKey(s.station) === stationKey(entry.stationId)) ?? -1;
      const cutoff =
        train?.stops.findIndex(
          (s) => stationKey(s.station) === stationKey(cancellation.cancellation!.fromStation),
        ) ?? -1;
      if (
        cutoff >= 0 &&
        (index > cutoff ||
          (index === cutoff &&
            (c.departure || c.dwell || c.event === 'departure' || c.event === 'passage')))
      )
        throw new DisError(409, 'Vlak je v tomto úseku zrušený. Najprv obnovte vlak.');
    }
  }
  const clock = await sessionClockSnapshot(c.sessionId);
  const before = JSON.stringify({
    status: entry.status,
    arrival: entry.actualArrival,
    departure: entry.actualDeparture,
    track: entry.track,
    notes: entry.notes,
    movement: entry.movement,
    dates: entry.eventDates,
    journal: entry.journal,
    disruption: entry.disruption,
  });
  let patch: Partial<EddEntry> = {};
  if (c.action === 'start') {
    patch.journalStartedAt = entry.journalStartedAt || new Date().toISOString();
  } else if (c.action === 'journal') {
    if (!c.journalEdit) throw new DisError(400, 'Vyberte bunku denníka.');
    const { side, column, value } = c.journalEdit;
    if (!canEditJournalColumn(side, column, c.telephoneWorking))
      throw new DisError(403, 'Tento údaj preberá denník zo susednej stanice.');
    if (
      (side === 'arrival' && entry.movement === 'origin') ||
      (side === 'departure' && entry.movement === 'terminus')
    )
      throw new DisError(400, 'Tento druh pohybu nepatrí vlaku.');
    const telephoneMode =
      isTelephoneJournalColumn(column) && c.telephoneNeighbour
        ? await latestTelephoneMode(
            await messages(),
            c.sessionId,
            c.stationId,
            c.telephoneNeighbour,
            entry.journal?.[side]?.lineTrack?.value || c.lineTrackContext,
          )
        : undefined;
    const activeTelephone =
      isTelephoneJournalColumn(column) &&
      (telephoneProcedureApplies(
        telephoneMode,
        column === 'acceptedAt' ? 'acceptedAt' : 'clearanceAt',
        side === 'departure' ? c.stationId : c.telephoneNeighbour || '',
      ) ||
        entry.blockWorking?.[side] === 'telephone');
    if (isTelephoneJournalColumn(column) && !activeTelephone)
      throw new DisError(403, 'Tento údaj je dostupný iba pri telefonickom dorozumievaní.');
    const previous = entry.journal?.[side]?.[column];
    patch.journal = {
      ...entry.journal,
      [side]: {
        ...entry.journal?.[side],
        [column]: {
          value: ['lineTrack', 'stationTrack'].includes(column)
            ? value
            : eddTimeSchema.parse(value),
          date: c.date || clock.date,
          source: isTelephoneJournalColumn(column) ? 'telephone:manual' : 'manual',
          at: new Date().toISOString(),
        },
      },
    };
    patch.journalStartedAt = entry.journalStartedAt || new Date().toISOString();
    if (column === 'stationTrack') patch.track = value;
  } else if (c.action === 'cancel-route' || c.action === 'restore-route') {
    if (!c.reason) throw new DisError(400, 'Uveďte dôvod zmeny.');
    const train = (await loadOperatingTimetables(c.sessionId)).find((t) =>
      entry.timetableId ? t.$id === entry.timetableId : t.trainNumber === entry.trainNumber,
    );
    if (!train) throw new DisError(404, 'Vlak neexistuje.');
    const ownIndex = train.stops.findIndex(
      (s) =>
        stationKey(getStationDisplayName(s.station)) ===
        stationKey(getStationDisplayName(c.stationId)),
    );
    const fromIndex = train.stops.findIndex(
      (s) => stationKey(s.station) === stationKey(c.cancellationFrom || ''),
    );
    if (c.action === 'restore-route') {
      if (!entry.cancellation) throw new DisError(409, 'Vlak nie je zrušený.');
      patch.cancellation = null;
    } else {
      if (ownIndex < 0 || fromIndex < ownIndex || fromIndex >= train.stops.length - 1)
        throw new DisError(400, 'Vyberte dopravný bod na ďalšej trase vlaku.');
      const reports = await collection
        .find({ sessionId: c.sessionId, trainNumber: entry.trainNumber })
        .toArray();
      if (
        reports.some(
          (r) =>
            (!r.timetableId || r.timetableId === train.$id) &&
            r.cancellation &&
            r.$id !== entry.$id,
        )
      )
        throw new DisError(409, 'Zrušenie už zapísala iná stanica.');
      if (
        reports.some((r) => {
          if (r.timetableId && r.timetableId !== train.$id) return false;
          const i = train.stops.findIndex(
            (s) =>
              stationKey(getStationDisplayName(s.station)) ===
              stationKey(getStationDisplayName(r.stationId)),
          );
          return (i >= fromIndex && !!r.actualDeparture) || (i > fromIndex && !!r.actualArrival);
        })
      )
        throw new DisError(409, 'Vlak už prešiel miestom zrušenia. Vyberte neskorší bod.');
      patch.timetableId = train.$id;
      patch.cancellation = { fromStation: train.stops[fromIndex].station, reason: c.reason };
      if (fromIndex === ownIndex) patch.dwell = false;
    }
  } else if (c.action === 'train') {
    let next = { ...entry, eventDates: { ...entry.eventDates } };
    for (const event of ['arrival', 'departure'] as const) {
      const time = c[event];
      if (!time) continue;
      const field = event === 'arrival' ? 'actualArrival' : 'actualDeparture';
      const eventDate = (event === 'arrival' ? c.arrivalDate : c.departureDate) || clock.date;
      if (next[field] === time && next.eventDates[event] === eventDate) continue;
      if (next.lockedEvents?.[event]) throw new DisError(409, 'Potvrdený čas už nemožno meniť.');
      try {
        next = {
          ...next,
          ...movementPatch(next, event, time, !!next[field]),
          eventDates: { ...next.eventDates, [event]: eventDate },
        };
      } catch (error) {
        throw new DisError(409, (error as Error).message);
      }
    }
    if (
      c.dwell &&
      ((!next.actualArrival && next.movement !== 'origin') || next.movement === 'terminus')
    )
      throw new DisError(400, 'Pobyt vyžaduje príchod a pokračovanie vlaku.');
    if (
      next.actualArrival &&
      next.actualDeparture &&
      next.eventDates.arrival + 'T' + next.actualArrival >
        next.eventDates.departure + 'T' + next.actualDeparture
    )
      throw new DisError(400, 'Odchod je pred príchodom. Skontrolujte dátum a čas.');
    patch = {
      actualArrival: next.actualArrival,
      actualDeparture: next.actualDeparture,
      eventDates: next.eventDates,
      status: next.status,
      delayMinutes: next.delayMinutes,
      dwell:
        next.movement !== 'terminus' &&
        !next.actualDeparture &&
        (!!next.actualArrival || !!c.dwell),
      ...((c.dwell || entry.dwellStartedTime) && {
        dwellStartedTime: entry.dwellStartedTime || clock.time.slice(0, 5),
      }),
    };
  } else if (c.action === 'record' || c.action === 'correct') {
    if (
      entry.lockedEvents?.[
        c.event === 'passage' ? 'departure' : (c.event as 'arrival' | 'departure')
      ]
    )
      throw new DisError(409, 'Potvrdený čas už nemožno meniť.');
    if (!c.event) throw new DisError(400, 'Vyberte druh pohybu.');
    const correction = c.action === 'correct';
    if (correction && !(c.event === 'arrival' ? entry.actualArrival : entry.actualDeparture))
      throw new DisError(400, 'Nie je čo opraviť.');
    if (entry.status === 'cancelled') throw new DisError(409, 'Najprv obnovte zrušený vlak.');
    const actualTime = c.time || clock.time.slice(0, 5);
    const actualDate = c.date || clock.date;
    try {
      patch = movementPatch(entry, c.event, actualTime, correction);
    } catch (e) {
      throw new DisError(409, (e as Error).message);
    }
    patch.eventDates = {
      ...entry.eventDates,
      [c.event === 'passage' ? 'departure' : c.event]: actualDate,
    };
    patch.dwell = c.event === 'arrival' && !patch.actualDeparture && entry.movement !== 'terminus';
    const arrivalStamp =
      patch.actualArrival &&
      `${patch.eventDates.arrival || actualDate}T${patch.actualArrival.padEnd(8, ':00')}`;
    const departureStamp =
      patch.actualDeparture &&
      `${patch.eventDates.departure || actualDate}T${patch.actualDeparture.padEnd(8, ':00')}`;
    if (arrivalStamp && departureStamp && arrivalStamp > departureStamp)
      throw new DisError(400, 'Odchod je pred príchodom. Skontrolujte dátum a čas.');
  } else if (c.action === 'details') {
    if (entry.timetableId && c.movement && c.movement !== entry.movement)
      throw new DisError(409, 'Druh pohybu tohto vlaku určuje GVD.');
    if (
      c.movement &&
      c.movement !== entry.movement &&
      (entry.actualArrival || entry.actualDeparture)
    )
      throw new DisError(409, 'Druh pohybu nemožno meniť po zápise času.');
    patch = {
      ...(c.track !== undefined && { track: c.track }),
      ...(c.notes !== undefined && { notes: c.notes }),
      ...(c.disruption && { disruption: c.disruption }),
      ...(c.movement && { movement: c.movement }),
    };
  } else {
    if (!c.reason) throw new DisError(400, 'Uveďte dôvod zmeny.');
    if (c.action === 'cancel' && (entry.actualArrival || entry.actualDeparture))
      throw new DisError(409, 'Vlak so zapísaným pohybom nemožno zrušiť.');
    if (c.action === 'restore' && entry.status !== 'cancelled')
      throw new DisError(409, 'Vlak nie je zrušený.');
    patch.status = c.action === 'cancel' ? 'cancelled' : 'scheduled';
  }
  const result = await collection
    .findOneAndUpdate(
      { _id, revision: c.expectedRevision },
      {
        $set: { ...patch },
        $inc: { revision: 1 },
        $push: {
          history: {
            at: new Date().toISOString(),
            userId: profile.userId,
            operator: profile.name,
            action: c.action + (c.event ? ':' + c.event : ''),
            before,
            after: JSON.stringify(patch),
            reason: c.reason,
            ...(c.action === 'journal' &&
              c.journalEdit &&
              entry.journal?.[c.journalEdit.side]?.[c.journalEdit.column] && {
                cell: {
                  side: c.journalEdit.side,
                  field: c.journalEdit.column,
                  previous: entry.journal[c.journalEdit.side]![c.journalEdit.column]!.value,
                },
              }),
            ...(c.action === 'correct' &&
              c.event && {
                cell: {
                  side: c.event === 'arrival' ? 'arrival' : 'departure',
                  field: 'movement',
                  previous: c.event === 'arrival' ? entry.actualArrival : entry.actualDeparture,
                },
              }),
            operatingDate: clock.date,
            operatingTime: clock.time,
          },
        },
      },
      { returnDocument: 'after' },
    )
    .catch((error) => {
      if ((error as { code?: number }).code === 11000)
        throw new DisError(409, 'Zrušenie už zapísala iná stanica.');
      throw error;
    });
  if (!result) throw new DisError(409, 'Záznam zmenil iný používateľ. Obnovte denník.');
  return { record: result };
}

export async function diaryContacts(sessionId: string, stationId: string) {
  const [stations, session, board] = await Promise.all([
    loadSessionStationIds(sessionId),
    sessionRepository.findById(sessionId),
    stationRepository.findBySessionAndStationId(sessionId, stationId),
  ]);
  const neighbours = new Set<string>();
  for (const link of Object.values(session?.topology.lineblockLinks || {})) {
    if (link.a.stationId === stationId) neighbours.add(link.b.stationId);
    if (link.b.stationId === stationId) neighbours.add(link.a.stationId);
  }
  return stations
    .filter((s) => s.stationId !== stationId && isPublicStation(s.stationId))
    .map((s) => ({
      stationId: s.stationId,
      name: getStationDisplayName(s.stationId),
      neighbour: neighbours.has(s.stationId),
      blockMethod:
        session && board ? blockMethod(session, [board], stationId, s.stationId) : 'unknown',
    }))
    .sort(
      (a, b) => Number(b.neighbour) - Number(a.neighbour) || a.name.localeCompare(b.name, 'sk'),
    );
}

/** Materialize only newly observed message facts. Repeated reads never rewrite the journal.
 * These are reports, not commands to signals or lineblocks. A manual correction wins.
 */
export async function projectJournalAnnouncements(
  records: EddEntry[],
  history: EddMessage[],
  sessionId: string,
  stationId: string,
) {
  const collection = await diaryEntries();
  const result = [...records];
  for (const message of [...history].sort((a, b) => a.createdAt.localeCompare(b.createdAt))) {
    if (!['expected', 'accept', 'departure', 'odhlaska'].includes(message.kind)) continue;
    const facts = journalMessageUpdates(message, stationId).filter(
      (f) => !['acceptedAt', 'clearanceAt'].includes(f.column) || message.telephoneWorking,
    );
    if (!facts.length) continue;
    let entry = result.find((r) => r.trainNumber === message.trainNumber);
    if (!entry) {
      // Reports for unscheduled trains need a journal row too; never invent a timetable.
      const id = createHash('sha256')
        .update(JSON.stringify([sessionId, stationId, message.trainNumber, message.date]))
        .digest('hex')
        .slice(0, 36);
      const initial: EddEntry = {
        $id: id,
        sessionId,
        stationId,
        trainNumber: message.trainNumber,
        trainType: '',
        direction: '',
        schedArrival: '',
        schedDeparture: '',
        actualArrival: '',
        actualDeparture: '',
        track: '',
        delayMinutes: 0,
        status: 'approaching',
        revision: 0,
        movement: 'stop',
        notes: '',
        history: [],
        eventDates: {},
        journalStandalone: true,
      };
      await collection.updateOne(
        { _id: entryKey(initial) },
        { $setOnInsert: initial },
        { upsert: true },
      );
      entry = (await collection.findOne({ _id: entryKey(initial) }))!;
      result.push(entry);
    }
    const journal = structuredClone(entry.journal || {});
    let changed = false;
    for (const fact of facts) {
      const previous = journal[fact.side]?.[fact.column];
      if (
        (previous?.source === 'manual' &&
          fact.column !== 'expectedDeparture' &&
          canEditJournalColumn(fact.side, fact.column, false)) ||
        (previous && previous.at >= message.createdAt)
      )
        continue;
      journal[fact.side] = {
        ...journal[fact.side],
        [fact.column]: {
          value: fact.value.slice(0, 5),
          date: ['acceptedAt', 'clearanceAt'].includes(fact.column)
            ? message.sentOperatingDate || message.date
            : message.date,
          source: message.telephoneWorking ? 'telephone:' + message.id : message.id,
          at: message.createdAt,
        },
      };
      changed = true;
    }
    if (!changed) continue;
    const updated = await collection.findOneAndUpdate(
      { _id: entryKey(entry), revision: entry.revision },
      {
        $set: { journal, journalStartedAt: entry.journalStartedAt || message.createdAt },
        $inc: { revision: 1 },
      },
      { returnDocument: 'after' },
    );
    // Do not overwrite a concurrent manual edit with our older projection.
    const fresh = updated || (await collection.findOne({ _id: entryKey(entry) }));
    if (fresh) result[result.findIndex((r) => r.$id === entry!.$id)] = { ...entry, ...fresh };
  }
  return result.map((record) => {
    if (!record.journal) return record;
    const journal = structuredClone(record.journal);
    for (const side of ['arrival', 'departure'] as const) {
      for (const column of ['acceptedAt', 'clearanceAt'] as const) {
        const cell = journal[side]?.[column];
        if (cell && !cell.source.startsWith('telephone:')) delete journal[side]?.[column];
      }
    }
    return { ...record, journal };
  });
}
export async function listDiaryMessages(sessionId: string, stationId: string) {
  const history = await (
    await messages()
  )
    .find({
      sessionId,
      edd: { $exists: true },
      $or: [
        { 'sender.kind': 'station', 'sender.id': stationId },
        { 'recipient.kind': 'station', 'recipient.id': stationId },
      ],
    })
    .sort({ createdAt: -1, _id: -1 })
    .limit(150)
    .toArray();
  return history.map((message) => message.edd!);
}
export const sendDiarySchema = scope.extend({
  requestId: z.string().uuid(),
  toStation: identity,
  trainNumber: z.string().trim().max(32),
  kind: z.enum(messageKinds),
  time: eddTimeSchema.optional(),
  date: date.optional(),
  text: z.string().trim().max(500).default(''),
  replyToId: z.string().max(64).optional(),
  eddOnly: z.boolean().optional(),
  stationLocative: z.string().trim().min(1).max(128).optional(),
  stationGenitive: z.string().trim().min(1).max(128).optional(),
  wholeTrainConfirmed: z.boolean().optional(),
  passage: z.boolean().optional(),
  lineTrack: z.string().trim().max(16).optional(),
  telephoneWorking: z.boolean().optional(),
  expectedWaitMinutes: z.number().int().min(1).max(1440).optional(),
  alternateConnection: z.string().trim().min(1).max(80).optional(),
  telephoneScope: z.enum(['full', 'clearance', 'directional']).optional(),
  telephoneDirection: z.enum(['towards-recipient', 'towards-sender']).optional(),
});
async function latestTelephoneMode(
  collection: Awaited<ReturnType<typeof messages>>,
  sessionId: string,
  a: string,
  b: string,
  track?: string,
) {
  const history = await collection
    .find({
      sessionId,
      'edd.kind': { $in: ['telephone-start', 'telephone-end'] },
      $or: [
        { 'edd.fromStation': a, 'edd.toStation': b },
        { 'edd.fromStation': b, 'edd.toStation': a },
      ],
    })
    .toArray();
  return confirmedTelephoneMode(
    history.map((message) => message.edd!),
    a,
    b,
    track,
  );
}
export async function sendDiaryMessage(input: unknown, profile: UserProfile) {
  const c = sendDiarySchema.parse(input);
  const modeChange = c.kind === 'telephone-start' || c.kind === 'telephone-end';
  if (!modeChange && !['note', 'occupied'].includes(c.kind) && !c.trainNumber)
    throw new DisError(400, 'Zadajte číslo vlaku.');
  if (
    modeChange &&
    (!c.telephoneScope ||
      (!c.trainNumber && !c.time) ||
      (c.telephoneScope !== 'full' && !c.telephoneDirection))
  )
    throw new DisError(400, 'Vyberte režim, smer a čas alebo prvý vlak.');
  await requireStationClaim(c.sessionId, c.stationId, profile);
  if (!(await diaryContacts(c.sessionId, c.stationId)).some((s) => s.stationId === c.toStation))
    throw new DisError(400, 'Vyberte platnú cieľovú stanicu.');
  if (c.kind === 'odhlaska' && c.alternateConnection && !c.time)
    throw new DisError(400, 'Pri náhradnom spojení zadajte čas príchodu alebo prechodu.');
  if (c.kind === 'odhlaska' && !c.wholeTrainConfirmed)
    throw new DisError(
      400,
      'Potvrďte, že celý vlak uvoľnil oddiel a sú splnené podmienky odhlášky.',
    );
  if (['note', 'correction'].includes(c.kind) && !c.text)
    throw new DisError(400, 'Zadajte text správy.');
  const collection = await messages();
  const _id = createHash('sha256')
    .update(JSON.stringify([profile.userId, c.requestId]))
    .digest('hex');
  const requestDigest = createHash('sha256').update(JSON.stringify(c)).digest('hex');
  const previous = await collection.findOne({ _id });
  if (previous) {
    if (previous.eddDigest !== requestDigest)
      throw new DisError(
        409,
        'Predchádzajúca správa už bola odoslaná. Obnovte denník pred ďalšou správou.',
      );
    return { message: previous.edd! };
  }
  let original: EddMessage | null = null;
  if (c.replyToId) {
    original =
      (await collection.findOne({ sessionId: c.sessionId, 'edd.id': c.replyToId }))?.edd || null;
    const reply = ['accept', 'wait'].includes(c.kind);
    if (
      !original ||
      original.trainNumber !== c.trainNumber ||
      (reply
        ? !['offer', 'expected'].includes(original.kind) ||
          original.toStation !== c.stationId ||
          original.fromStation !== c.toStation
        : original.fromStation !== c.stationId || original.toStation !== c.toStation)
    )
      throw new DisError(400, 'Správa nepatrí tejto výmene.');
    if (c.kind === 'cancel' && original.kind !== 'offer')
      throw new DisError(400, 'Vyberte pôvodnú ponuku vlaku.');
    if (
      reply &&
      (await collection.findOne({
        sessionId: c.sessionId,
        'edd.replyToId': original.id,
        'edd.kind': 'cancel',
      }))
    )
      throw new DisError(409, 'Ponuka bola zrušená. Vyžiadajte novú ponuku.');
  } else if (['accept', 'wait', 'cancel', 'correction'].includes(c.kind))
    throw new DisError(400, 'Vyberte pôvodnú správu.');
  const [equipmentSession, equipmentBoard] = await Promise.all([
    sessionRepository.findById(c.sessionId),
    stationRepository.findBySessionAndStationId(c.sessionId, c.stationId),
  ]);
  const method =
    equipmentSession && equipmentBoard
      ? blockMethod(equipmentSession, [equipmentBoard], c.stationId, c.toStation)
      : 'unknown';
  const track = original?.lineTrack || c.lineTrack;
  const telephoneMode = await latestTelephoneMode(
    collection,
    c.sessionId,
    c.stationId,
    c.toStation,
    track,
  );
  const telephoneWorking =
    telephoneProcedureApplies(
      telephoneMode,
      c.kind === 'odhlaska' ? 'clearanceAt' : 'acceptedAt',
      c.kind === 'odhlaska' || ['accept', 'wait'].includes(c.kind) ? c.toStation : c.stationId,
    ) || method === 'telephone';
  if (
    ['offer', 'accept', 'wait', 'cancel', 'odhlaska'].includes(c.kind) &&
    original?.kind !== 'expected' &&
    method !== 'telephone' &&
    !telephoneWorking
  )
    throw new DisError(
      400,
      'Pri prevádzke TZZ použite obsluhu zariadenia. Telefonickú výmenu označte výslovne.',
    );
  const clock = await sessionClockSnapshot(c.sessionId);
  const name = getStationDisplayName(c.stationId),
    forms = stationForms(name);
  if (
    !forms.known &&
    ['offer', 'odhlaska', 'expected'].includes(c.kind) &&
    (!c.stationLocative || !c.stationGenitive)
  )
    throw new DisError(400, 'Doplňte skloňovaný názov stanice.');
  const acceptedOffer = c.kind === 'accept' ? original : null;
  const destination = stationForms(getStationDisplayName(c.toStation));
  const message: EddMessage = {
    id: _id,
    sessionId: c.sessionId,
    fromStation: c.stationId,
    toStation: c.toStation,
    trainNumber: c.trainNumber,
    kind: c.kind,
    time: acceptedOffer?.time.slice(0, 5) || c.time || clock.time.slice(0, 5),
    date: acceptedOffer?.date || c.date || clock.date,
    createdAt: new Date().toISOString(),
    telephoneWorking,
    ...(c.kind === 'expected' && c.eddOnly && { eddOnly: true }),
    expectedDepartureReply: original?.kind === 'expected' && ['accept', 'wait'].includes(c.kind),
    sentOperatingDate: clock.date,
    sentOperatingTime: clock.time.slice(0, 5),
    operator: profile.name,
    userId: profile.userId,
    stationName: acceptedOffer?.stationName || name,
    stationLocative:
      acceptedOffer?.stationLocative ||
      (forms.known ? forms.stationLocative : c.stationLocative || forms.stationLocative),
    stationGenitive:
      acceptedOffer?.stationGenitive ||
      (forms.known ? forms.stationGenitive : c.stationGenitive || forms.stationGenitive),
    text: c.text,
    ...(c.kind === 'wait' &&
      c.expectedWaitMinutes && { expectedWaitMinutes: c.expectedWaitMinutes }),
    ...(c.kind === 'odhlaska' &&
      c.alternateConnection && {
        alternateConnection: c.alternateConnection,
        receivingStation: destination.stationName,
      }),
    passage: acceptedOffer?.passage ?? c.passage,
    ...(modeChange && {
      telephoneScope: c.telephoneScope,
      telephoneDirection: c.telephoneDirection,
      receivingStation: destination.stationName,
    }),
    lineTrack: acceptedOffer?.lineTrack ?? c.lineTrack,
    ...(c.kind === 'query' && {
      destinationGenitive: destination.stationGenitive,
      receivingStation: destination.stationName,
    }),
    ...(original?.kind === 'expected' && c.kind === 'accept' && { receivingStation: name }),
    ...(c.replyToId && { replyToId: c.replyToId }),
  };
  try {
    const saved = await sendChat(
      {
        sessionId: c.sessionId,
        endpoint: { kind: 'station', id: c.stationId },
        recipient: { kind: 'station', id: c.toStation },
        content: formatEddMessage(message, 'sk'),
        messageId: c.requestId,
      },
      profile,
      {
        edd: message,
        eddDigest: requestDigest,
        ...(['accept', 'wait'].includes(c.kind) && { eddResponseTo: c.replyToId }),
      },
    );
    return { message: saved.message.edd! };
  } catch (error) {
    if ((error as { code?: number }).code === 11000)
      throw new DisError(409, 'Na túto ponuku už bola odoslaná odpoveď. Obnovte denník.');
    throw error;
  }
}

export async function receiveDiaryMessage(input: unknown, profile: UserProfile) {
  const c = scope.extend({ id: identity, acknowledge: z.boolean().default(false) }).parse(input);
  await requireStationClaim(c.sessionId, c.stationId, profile);
  const collection = await messages();
  const filter = { sessionId: c.sessionId, 'edd.toStation': c.stationId, 'edd.id': c.id };
  const now = new Date().toISOString();
  const clock = await sessionClockSnapshot(c.sessionId);
  await collection.updateOne(
    { ...filter, 'edd.deliveredAt': { $exists: false } },
    { $set: { 'edd.deliveredAt': now, 'edd.deliveredOperatingTime': clock.time.slice(0, 5) } },
  );
  if (c.acknowledge) {
    const pending = (await collection.findOne(filter))?.edd;
    if (
      pending?.telephoneScope &&
      !pending.trainNumber &&
      !pending.acknowledgedAt &&
      pending.date + 'T' + pending.time > clock.date + 'T' + clock.time.slice(0, 5)
    )
      throw new DisError(409, 'Potvrďte zmenu až po dosiahnutí času účinnosti.');
    await collection.updateOne(
      { ...filter, 'edd.acknowledgedAt': { $exists: false } },
      {
        $set: {
          'edd.acknowledgedAt': now,
          'edd.acknowledgedBy': profile.name,
          'edd.acknowledgedOperatingTime': clock.time.slice(0, 5),
        },
      },
    );
  }
  const message = await collection.findOne(filter);
  if (!message) throw new DisError(404, 'Správa nepatrí vybranej stanici.');
  if (c.acknowledge && message.edd && ['arrival', 'departure'].includes(message.edd.kind)) {
    const event = message.edd.kind as 'arrival' | 'departure';
    const field = event === 'arrival' ? 'actualArrival' : 'actualDeparture';
    await (
      await diaryEntries()
    ).updateMany(
      {
        sessionId: c.sessionId,
        stationId: message.edd.fromStation,
        trainNumber: message.edd.trainNumber,
        [field]: message.edd.time,
        ['eventDates.' + event]: message.edd.date,
        ['lockedEvents.' + event]: { $exists: false },
      },
      { $set: { ['lockedEvents.' + event]: message.edd.id }, $inc: { revision: 1 } },
    );
  }
  return { message: message.edd! };
}
