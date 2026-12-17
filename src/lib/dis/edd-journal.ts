import { z } from 'zod';
import { eddTimeSchema, offsetEddTime, timeSeconds, type EddEntry, type EddMessage } from './edd';

export const journalSides = ['arrival', 'departure'] as const;
export type JournalSide = (typeof journalSides)[number];
export const journalColumns = [
  'lineTrack',
  'expectedDeparture',
  'acceptedAt',
  'neighbourDeparture',
  'stationTrack',
  'clearanceAt',
] as const;
export type JournalColumn = (typeof journalColumns)[number];
export type JournalCell = { value: string; date: string; source: string; at: string };
export type JournalCells = Partial<
  Record<JournalSide, Partial<Record<JournalColumn, JournalCell>>>
>;
export const journalEditSchema = z
  .object({
    side: z.enum(journalSides),
    column: z.enum(journalColumns),
    value: z.string().trim().max(16),
  })
  .superRefine((c, ctx) => {
    if (
      !['lineTrack', 'stationTrack'].includes(c.column) &&
      !eddTimeSchema.safeParse(c.value).success
    )
      ctx.addIssue({ code: 'custom', message: 'Čas musí mať formát HH:mm.', path: ['value'] });
  });
export function isJournalEntry(entry: EddEntry) {
  return !!(
    entry.journalStartedAt ||
    entry.actualArrival ||
    entry.actualDeparture ||
    entry.dwell ||
    entry.notes ||
    entry.history.length ||
    Object.keys(entry.journal || {}).length
  );
}
export function journalRows(entry: EddEntry): JournalSide[] {
  return entry.movement === 'origin'
    ? ['departure']
    : entry.movement === 'terminus'
      ? ['arrival']
      : ['arrival', 'departure'];
}
// ŽSR Z 1, column 13. Keep P editable for a late arrival correction.
export function isJournalPassage(entry: EddEntry) {
  return (
    (entry.movement === 'pass' || entry.movement === 'stop') &&
    !!entry.actualDeparture &&
    !entry.actualArrival
  );
}
export function journalDeviation(actual: string, planned: string) {
  return actual && planned
    ? Math.round((((timeSeconds(actual) - timeSeconds(planned) + 129600) % 86400) - 43200) / 60)
    : null;
}
/** Offsets are explicit edits, never an automatic replacement of a blank actual. */
export function parseJournalTime(input: string, planned: string, date: string) {
  if (/^[+-]\d+$/.test(input.trim())) {
    if (!planned) throw new Error('Vlak nemá plánovaný čas pre tento posun.');
    return offsetEddTime(planned, date, Number(input));
  }
  return { time: eddTimeSchema.parse(input), date };
}
/** Only confirmation opens a receiving row. Keep the original offer ID for its marker. */
export function acceptedJournalHistory(history: EddMessage[], stationId: string) {
  const accepted = new Map(
    history
      .filter((m) => m.kind === 'accept' && m.expectedDepartureReply && m.fromStation === stationId)
      .map((m) => [m.replyToId, m]),
  );
  return history
    .flatMap((m) => {
      if (m.kind !== 'expected' || m.toStation !== stationId) return [m];
      const reply = accepted.get(m.id);
      return reply && reply.toStation === m.fromStation
        ? [{ ...m, createdAt: reply.createdAt }]
        : [];
    })
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
}
export function journalOrder(a: EddEntry, b: EddEntry) {
  const start = (r: EddEntry) =>
    r.journalStartedAt || r.history[0]?.at || r.journal?.arrival?.neighbourDeparture?.at || '';
  return start(a).localeCompare(start(b)) || a.$id.localeCompare(b.$id);
}
export function journalMessageUpdates(message: EddMessage, stationId: string) {
  const sent = message.fromStation === stationId;
  if (!sent && message.toStation !== stationId) return [];
  const side: JournalSide = sent ? 'departure' : 'arrival';
  const facts: { side: JournalSide; column: JournalColumn; value: string }[] = [];
  if (message.kind === 'expected')
    facts.push({ side, column: 'expectedDeparture', value: message.time });
  // Acceptance repeats the offered departure in its body; that is NOT its acceptance time.
  if (message.kind === 'accept' && !message.expectedDepartureReply && message.sentOperatingTime)
    facts.push({
      side: sent ? 'arrival' : 'departure',
      column: 'acceptedAt',
      value: message.sentOperatingTime,
    });
  if (message.kind === 'departure' && !sent)
    facts.push({ side, column: 'neighbourDeparture', value: message.time });
  if (message.kind === 'odhlaska')
    facts.push({
      side: sent ? 'arrival' : 'departure',
      column: 'clearanceAt',
      value: message.sentOperatingTime || message.time,
    });
  return facts;
}

/** Remote reports are authoritative; only our outgoing expectation is locally editable. */
export const isTelephoneJournalColumn = (column: string) =>
  column === 'acceptedAt' || column === 'clearanceAt';
export function canEditJournalColumn(
  side: JournalSide,
  column: JournalColumn,
  telephoneWorking = false,
) {
  return (
    (telephoneWorking && isTelephoneJournalColumn(column)) ||
    column === 'lineTrack' ||
    column === 'stationTrack' ||
    (column === 'expectedDeparture' && side === 'departure')
  );
}

/** A highlighted clearance cell is an active entry and blocks archival. */
export function journalClearanceActive(entry: EddEntry, side: JournalSide, telephone: boolean) {
  if (entry.status === 'cancelled' || !isJournalEntry(entry) || !journalRows(entry).includes(side))
    return false;
  const complete =
    ['departed', 'passed'].includes(entry.status) ||
    (entry.movement === 'terminus' && !!entry.actualArrival);
  if (!complete) return true;
  return (
    telephone &&
    !!(side === 'arrival' ? entry.actualArrival : entry.actualDeparture) &&
    !entry.journal?.[side]?.clearanceAt
  );
}

/** New changes apply only after the receiving dispatcher confirms their effective boundary. */
export function confirmedTelephoneMode(
  messages: EddMessage[],
  station: string,
  neighbour: string,
  track?: string,
) {
  return messages
    .filter(
      (message) =>
        (message.kind === 'telephone-start' || message.kind === 'telephone-end') &&
        ((message.fromStation === station && message.toStation === neighbour) ||
          (message.fromStation === neighbour && message.toStation === station)) &&
        (!message.telephoneScope || !!message.acknowledgedAt) &&
        (!message.lineTrack || message.lineTrack === track),
    )
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
}

export function telephoneProcedureApplies(
  mode: EddMessage | undefined,
  column: 'acceptedAt' | 'clearanceAt',
  trainFrom: string,
) {
  if (mode?.kind !== 'telephone-start') return false;
  if (column === 'acceptedAt') return mode.telephoneScope !== 'clearance';
  if (!mode.telephoneScope || mode.telephoneScope === 'full') return true;
  return (
    trainFrom === (mode.telephoneDirection === 'towards-sender' ? mode.toStation : mode.fromStation)
  );
}
