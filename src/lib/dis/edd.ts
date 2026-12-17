import { z } from 'zod';
import type { EddRecord } from './records';

export const eddTimeSchema = z
  .string()
  .transform((value) => {
    const text = value.trim().replace('.', ':');
    return /^\d{3,4}$/.test(text) ? `${text.padStart(4, '0').slice(0, 2)}:${text.slice(-2)}` : text;
  })
  .pipe(z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Čas musí mať formát HH:mm.'));
/** Read old records without rewriting them; new diary commands are minute-only. */
export const recordedEddTimeSchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/);
export const eddClock = (time?: string) => (time ? time.slice(0, 5) : '—');
export type EddHandover = {
  id: string;
  from: string;
  fromId: string;
  date: string;
  time: string;
  text: string;
  to?: string;
  acceptedDate?: string;
  acceptedTime?: string;
};
export type EddMovement = 'stop' | 'origin' | 'terminus' | 'pass';
export type EddEvent = 'arrival' | 'departure' | 'passage';
export type EddAudit = {
  at: string;
  operator: string;
  userId: string;
  action: string;
  before: string;
  after: string;
  reason: string;
  operatingDate: string;
  operatingTime: string;
  cell?: { side: 'arrival' | 'departure'; field: string; previous: string };
};
export type EddEntry = EddRecord & {
  journal?: import('./edd-journal').JournalCells;
  suggestedLineTracks?: Partial<Record<'arrival' | 'departure', string>>;
  neighbourStations?: Partial<Record<'arrival' | 'departure', string>>;
  blockWorking?: Partial<Record<'arrival' | 'departure', import('./edd-block').BlockMethod>>;
  journalStartedAt?: string;
  incomingDeparture?: {
    id: string;
    from: string;
    at: string;
    time: string;
    track: string;
    userId: string;
  };
  journalStandalone?: boolean;
  supersededBy?: string;
  disruption?: { category: string; minutes: number; explanation: string };
  revision: number;
  movement: EddMovement;
  notes: string;
  history: EddAudit[];
  eventDates: Partial<Record<EddEvent, string>>;
  timetableId?: string;
  nextTransportPoint?: string;
  nextControlledArea?: string;
  dwell?: boolean;
  dwellStartedTime?: string;
  cancellation?: { fromStation: string; reason: string } | null;
  lockedEvents?: Partial<Record<'arrival' | 'departure', string>>;
};
export function canRecord(entry: EddEntry, event: EddEvent) {
  if (['cancelled', 'passed'].includes(entry.status)) return false;
  if (event === 'arrival')
    return !entry.actualArrival && ['stop', 'terminus', 'pass'].includes(entry.movement);
  if (entry.status === 'departed') return false;
  if (event === 'passage')
    return entry.movement === 'pass' && !entry.actualArrival && !entry.actualDeparture;
  return !entry.actualDeparture && ['stop', 'origin', 'pass'].includes(entry.movement);
}
export function timeSeconds(time: string) {
  const [h, m, s = 0] = time.split(':').map(Number);
  return h * 3600 + m * 60 + s;
}
export function movementPatch(entry: EddEntry, event: EddEvent, time: string, correction = false) {
  if (!correction && !canRecord(entry, event))
    throw new Error('Úkon nezodpovedá stavu vlaku. Obnovte denník.');
  if (
    (event === 'arrival' && !['stop', 'terminus', 'pass'].includes(entry.movement)) ||
    (event === 'departure' && !['stop', 'origin', 'pass'].includes(entry.movement)) ||
    (event === 'passage' && entry.movement !== 'pass')
  )
    throw new Error('Tento druh pohybu nepatrí vlaku.');
  // Backfilling arrival must preserve the already-recorded departure's deviation.
  const backfillArrival = event === 'arrival' && !!entry.actualDeparture;
  const planned =
    event === 'arrival' && !backfillArrival ? entry.schedArrival : entry.schedDeparture;
  const observed = backfillArrival ? entry.actualDeparture : time;
  const delay = planned
    ? ((timeSeconds(observed) - timeSeconds(planned) + 129600) % 86400) - 43200
    : 0;
  return {
    actualArrival: event === 'arrival' ? time : entry.actualArrival,
    actualDeparture: event === 'arrival' ? entry.actualDeparture : time,
    status:
      event === 'passage'
        ? ('passed' as const)
        : event === 'arrival'
          ? entry.actualDeparture
            ? ('departed' as const)
            : ('arrived' as const)
          : ('departed' as const),
    delayMinutes: Math.max(0, Math.round(delay / 60)),
  };
}

export const messageKinds = [
  'offer',
  'telephone-start',
  'telephone-end',
  'accept',
  'wait',
  'expected',
  'arrival',
  'departure',
  'odhlaska',
  'query',
  'occupied',
  'cancel',
  'correction',
  'note',
] as const;
export type EddMessageKind = (typeof messageKinds)[number];
export const messageLabels: Record<EddMessageKind, string> = {
  offer: 'Ponuka vlaku',
  'telephone-start': 'Zaviesť telefonické dorozumievanie',
  'telephone-end': 'Ukončiť telefonické dorozumievanie',
  accept: 'Prijatie vlaku',
  wait: 'Čakajte',
  expected: 'Predvídaný odchod',
  arrival: 'Hlásenie príchodu',
  departure: 'Hlásenie odchodu',
  odhlaska: 'Odhláška (uvoľnenie oddielu)',
  query: 'Dopyt na vlak',
  occupied: 'Trať obsadená',
  cancel: 'Zrušenie prijatia',
  correction: 'Oprava správy',
  note: 'Voľná správa',
};
export type EddMessage = {
  id: string;
  sessionId: string;
  fromStation: string;
  toStation: string;
  trainNumber: string;
  kind: EddMessageKind;
  time: string;
  date: string;
  createdAt: string;
  operator: string;
  userId: string;
  stationName: string;
  stationLocative: string;
  stationGenitive: string;
  text: string;
  replyToId?: string;
  deliveredAt?: string;
  acknowledgedAt?: string;
  acknowledgedBy?: string;
  expectedDepartureReply?: boolean;
  eddOnly?: boolean;
  passage?: boolean;
  lineTrack?: string;
  expectedWaitMinutes?: number;
  alternateConnection?: string;
  telephoneScope?: 'full' | 'clearance' | 'directional';
  telephoneDirection?: 'towards-recipient' | 'towards-sender';
  destinationGenitive?: string;
  receivingStation?: string;
  telephoneWorking?: boolean;
  sentOperatingDate?: string;
  sentOperatingTime?: string;
  deliveredOperatingTime?: string;
  acknowledgedOperatingTime?: string;
};
// Only verified local names are declined automatically. Other places use explicit editable forms.
const forms: Record<string, [string, string]> = {
  Kolárovo: ['Kolárove', 'Kolárova'],
  Veselé: ['Veselom', 'Veselého'],
  Milošov: ['Milošove', 'Milošova'],
  Lubina: ['Lubine', 'Lubiny'],
  Klenov: ['Klenove', 'Klenova'],
  Nadeždovo: ['Nadeždove', 'Nadeždova'],
  Kameňany: ['Kameňanoch', 'Kameňan'],
  Prílohy: ['Prílohách', 'Príloh'],
  Streženice: ['Streženiciach', 'Streženíc'],
  Rančiská: ['Rančiskách', 'Rančísk'],
  Teriakovce: ['Teriakovciach', 'Teriakoviec'],
  'Teriakovské Kľačany': ['Teriakovských Kľačanoch', 'Teriakovských Kľačian'],
};
export function stationForms(name: string = '') {
  const key = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').trim().toLowerCase();
  const pair = Object.hasOwn(forms, name)
    ? forms[name]
    : Object.entries(forms).find(([s]) => key(s) === key(name))?.[1];
  return {
    stationName: name,
    stationLocative: pair?.[0] || name,
    stationGenitive: pair?.[1] || name,
    known: !!pair,
  };
}
/** English is a game translation. Prescribed Slovak patterns: D2 483–484; Z1 746. Other notices are labelled game adaptations. */
export function formatEddMessage(
  m: EddMessage,
  locale: 'sk' | 'en',
  acknowledgement = false,
): string {
  const n = m.trainNumber,
    t = m.time.slice(0, 5),
    who = acknowledgement ? m.acknowledgedBy || '' : m.operator;
  if (m.telephoneScope && (m.kind === 'telephone-start' || m.kind === 'telephone-end')) {
    const start = m.kind === 'telephone-start';
    const at = m.trainNumber
      ? (locale === 'sk' ? 'Vlakom ' : 'From train ') + n
      : (locale === 'sk' ? 'Od ' : 'From ') + t;
    const pair =
      locale === 'sk'
        ? 'medzi stanicami ' + m.stationName + ' a ' + m.receivingStation
        : 'between ' + m.stationName + ' and ' + m.receivingStation;
    const track = m.lineTrack
      ? locale === 'sk'
        ? ' po ' + m.lineTrack + '. traťovej koľaji'
        : ' on line track ' + m.lineTrack
      : '';
    const towardsSender = m.telephoneDirection === 'towards-sender';
    const directionFrom = towardsSender ? m.receivingStation || '' : m.stationName;
    const directionTo = towardsSender ? m.stationName : m.receivingStation || '';
    const direction =
      locale === 'sk'
        ? 'z ' +
          stationForms(directionFrom).stationGenitive +
          ' do ' +
          stationForms(directionTo).stationGenitive
        : 'from ' + directionFrom + ' to ' + directionTo;
    const instruction =
      locale === 'sk'
        ? start
          ? m.telephoneScope === 'clearance'
            ? 'dávajte ' + pair + track + ' telefonické odhlášky v smere ' + direction
            : 'zavádzam ' +
              pair +
              track +
              ' telefonické dorozumievanie' +
              (m.telephoneScope === 'directional'
                ? ', telefonické odhlášky dávajte len v smere ' + direction
                : '')
          : 'je ' +
            pair +
            track +
            ' obnovená jazda vlakov podľa traťového zabezpečovacieho zariadenia'
        : start
          ? m.telephoneScope === 'clearance'
            ? 'give telephone clearances ' + pair + track + ' towards ' + direction
            : 'I am introducing telephone working ' +
              pair +
              track +
              (m.telephoneScope === 'directional'
                ? ', give telephone clearances only towards ' + direction
                : '')
          : 'working under the line-block equipment is restored ' + pair + track;
    const wording = at + ' ' + instruction + '.';
    return (
      wording +
      (acknowledgement ? (locale === 'sk' ? ' Rozumiem, ' : ' Understood, ') : ' ') +
      who +
      '.' +
      (!acknowledgement && m.text ? ' ' + m.text : '')
    );
  }
  if (m.kind === 'odhlaska' && m.alternateConnection) {
    const receiver = m.receivingStation || m.toStation;
    const identity =
      locale === 'sk'
        ? 'Tu stanica ' + (acknowledgement ? receiver : m.stationName) + ', výpravca ' + who + '. '
        : 'This is ' +
          (acknowledgement ? receiver : m.stationName) +
          ' station, dispatcher ' +
          who +
          '. ';
    const report =
      locale === 'sk'
        ? 'Vlak ' + n + ' v ' + m.stationLocative + ' o ' + t
        : 'Train ' + n + ' at ' + m.stationName + ' at ' + t;
    return (
      identity +
      report +
      (acknowledgement ? (locale === 'sk' ? ', rozumel ' : ', understood ') : '. ') +
      who +
      '.'
    );
  }
  if (acknowledgement) {
    if (m.kind === 'odhlaska')
      return locale === 'sk'
        ? `Vlak ${n} v ${m.stationLocative}, rozumel ${who}.`
        : `Train ${n} at ${m.stationName}, understood. ${who}.`;
    return locale === 'sk'
      ? `Rozumel: ${formatEddMessage(m, locale)} — ${who}.`
      : `Understood: ${formatEddMessage(m, locale)} — ${who}.`;
  }
  const track = m.lineTrack
    ? locale === 'sk'
      ? ' po ' + m.lineTrack + '. koľaji'
      : ' on track ' + m.lineTrack
    : '';
  const atStation = (/^v/i.test(m.stationLocative) ? 'vo ' : 'v ') + m.stationLocative;
  const movement = m.passage ? ' s prechodom ' + atStation : ' s odchodom z ' + m.stationGenitive;
  const report =
    locale === 'sk'
      ? 'Vlak ' +
        n +
        (m.passage ? ' prejde ' + atStation : ' odíde z ' + m.stationGenitive) +
        ' o ' +
        t +
        track +
        '.'
      : 'Train ' +
        n +
        (m.passage ? ' will pass ' : ' will depart ') +
        m.stationName +
        ' at ' +
        t +
        track +
        '.';
  if (m.expectedDepartureReply && m.kind === 'accept')
    return (
      report +
      (locale === 'sk' ? ' Rozumiem, ' : ' Understood, ') +
      (m.receivingStation || who) +
      '.'
    );
  if (m.expectedDepartureReply) {
    return locale === 'en'
      ? `Expected departure for train ${n} ${m.kind === 'accept' ? 'acknowledged' : 'declined'}. ${who}.`
      : `Predvídaný odchod vlaku ${n} ${m.kind === 'accept' ? 'potvrdený' : 'odmietnutý'}. ${who}.`;
  }
  if (locale === 'en') {
    const messages: Record<EddMessageKind, string> = {
      'telephone-start': 'Telephone working started.',
      'telephone-end': 'Telephone working ended.',
      offer:
        'Will you accept train ' +
        n +
        (m.passage ? ' passing ' : ' departing ') +
        m.stationName +
        ' at ' +
        t +
        track +
        '?',
      accept:
        'Yes, I accept train ' +
        n +
        (m.passage ? ' passing ' : ' departing ') +
        m.stationName +
        ' at ' +
        t +
        track +
        '.',
      wait:
        'No, wait.' +
        (m.expectedWaitMinutes ? ' Expected wait: ' + m.expectedWaitMinutes + ' min.' : ''),
      expected: report,
      arrival: `Train ${n} arrived at ${m.stationName} at ${t}.`,
      departure:
        'Train ' + n + (m.passage ? ' passed ' : ' departed ') + m.stationName + ' at ' + t + '.',
      odhlaska: `Train ${n} at ${m.stationName}.`,
      query:
        'Has train ' +
        n +
        (m.receivingStation ? ' arrived at ' + m.receivingStation : ' arrived') +
        '?',
      occupied: 'Section occupied.',
      cancel: `Acceptance and expected departure of train ${n} cancelled.`,
      correction: `Correction: ${m.text}`,
      note: m.text,
    };
    return `${messages[m.kind]} ${who}.${m.text && !['note', 'correction'].includes(m.kind) ? ` ${m.text}` : ''}`;
  }
  const messages: Record<EddMessageKind, string> = {
    'telephone-start': 'Zavedené telefonické dorozumievanie.',
    'telephone-end': 'Ukončené telefonické dorozumievanie.',
    offer: 'Prijmete' + track + ' vlak ' + n + movement + ' o ' + t + '?',
    accept: 'Áno, prijímam' + track + ' vlak ' + n + movement + ' o ' + t + '.',
    wait:
      'Nie, čakajte.' +
      (m.expectedWaitMinutes ? ' Predpokladané čakanie: ' + m.expectedWaitMinutes + ' min.' : ''),
    expected: report,
    arrival: `Vlak ${n} prišiel do stanice ${m.stationName} o ${t}.`,
    departure:
      'Vlak ' +
      n +
      (m.passage ? ' prešiel ' + atStation : ' odišiel zo stanice ' + m.stationName) +
      ' o ' +
      t +
      '.',
    odhlaska: `Vlak ${n} v ${m.stationLocative}.`,
    query: 'Došiel vlak ' + n + (m.destinationGenitive ? ' do ' + m.destinationGenitive : '') + '?',
    occupied: 'Trať obsadená.',
    cancel: `Ruším prijatie a predvídaný odchod vlaku ${n}.`,
    correction: `Oprava: ${m.text}`,
    note: m.text,
  };
  return `${messages[m.kind]} ${who}.${m.text && !['note', 'correction'].includes(m.kind) ? ` ${m.text}` : ''}`;
}

export function inferMovement(stop: { kind?: string }, index: number, length: number): EddMovement {
  return index === 0
    ? 'origin'
    : index === length - 1
      ? 'terminus'
      : stop.kind === 'pass'
        ? 'pass'
        : 'stop';
}

export type EddReply = {
  stationId: string;
  message: EddMessage;
  kind: EddMessageKind;
  request: number;
};

/** Minute offset from a planned movement, retaining the operating date across midnight. */
export function offsetEddTime(planned: string, date: string, offsetMinutes: number) {
  const time = eddTimeSchema.parse(planned.slice(0, 5));
  if (!Number.isInteger(offsetMinutes) || Math.abs(offsetMinutes) > 1440)
    throw new Error('Zadajte posun od −1440 do 1440 minút.');
  const stamp = new Date(date + 'T' + time + ':00Z');
  if (!Number.isFinite(stamp.getTime())) throw new Error('Skontrolujte dátum pohybu.');
  stamp.setUTCMinutes(stamp.getUTCMinutes() + offsetMinutes);
  return { time: stamp.toISOString().slice(11, 16), date: stamp.toISOString().slice(0, 10) };
}

/** Explicit preset submission; requestId is retained for retries of this exact message. */
export type EddSendCommand = {
  expectedWaitMinutes?: number;
  alternateConnection?: string;
  telephoneScope?: EddMessage['telephoneScope'];
  telephoneDirection?: EddMessage['telephoneDirection'];
  passage?: boolean;
  lineTrack?: string;
  sessionId: string;
  stationId: string;
  requestId: string;
  toStation: string;
  trainNumber: string;
  kind: EddMessageKind;
  time?: string;
  date?: string;
  text: string;
  replyToId?: string;
  telephoneWorking?: boolean;
  wholeTrainConfirmed: boolean;
  stationLocative: string;
  stationGenitive: string;
};
