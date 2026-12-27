import type { EddSnapshot } from '@/app/components/dis/EddWorkstation';
import type { ChatMessage } from '@/lib/dis/chat';
import {
  defaultGameClock,
  gameClockSecond,
  operatingClockParts,
  type GameClockSettings,
} from '@/lib/dis/clock';
import {
  canRecord,
  eddTimeSchema,
  formatEddMessage,
  movementPatch,
  stationForms,
  type EddEntry,
  type EddHandover,
  type EddMessage,
} from '@/lib/dis/edd';
import type { BlockMethod } from '@/lib/dis/edd-block';
import {
  acceptedJournalHistory,
  canEditJournalColumn,
  confirmedTelephoneMode,
  journalEditSchema,
  journalMessageUpdates,
  telephoneProcedureApplies,
} from '@/lib/dis/edd-journal';
import { seedRailwayNetwork } from '@/lib/dis/railway-network';
import { invalidateDisReads } from '@/lib/dis/read-cache';
import { splineLine, splinePlace, withSplineLine } from '@/lib/dis/spline-line';
import { estimateJourney, splinePattern, withConsist } from '@/lib/dis/spline-planning';
import type { Timetable } from '@/lib/dis/timetable';
const sessionId = 'edd-preview';
const rows: EddEntry[] = [];
const handovers = new Map<string, EddHandover[]>();
for (const stationId of ['kolarovo', 'vesele'])
  for (const [trainNumber, movement, schedArrival, schedDeparture] of [
    ['5849', stationId === 'kolarovo' ? 'origin' : 'stop', '15:00', '15:01'],
    ['3150', 'terminus', '15:12', ''],
    ['6206', 'pass', '15:20', '15:20'],
    ['90001', 'stop', '15:30', '15:32'],
  ] as const)
    rows.push({
      $id: `${stationId}-${trainNumber}`,
      sessionId,
      stationId,
      trainNumber,
      trainType: 'Os',
      movement,
      schedArrival,
      schedDeparture,
      actualArrival: '',
      actualDeparture: '',
      track: trainNumber === '90001' ? '' : '1',
      status: 'scheduled',
      direction: 'Kolárovo → Veselé',
      nextTransportPoint:
        movement === 'terminus' ? undefined : stationId === 'kolarovo' ? 'Štefanovo z' : 'Kolárovo',
      nextControlledArea:
        movement === 'terminus' ? undefined : stationId === 'kolarovo' ? 'Veselé' : 'Kolárovo',
      delayMinutes: 0,
      revision: 0,
      notes: '',
      history: [],
      eventDates: {},
    });
const stop = (
  station: string,
  arrival: string,
  departure: string,
  kind: 'stop' | 'pass' = 'stop',
) => ({ station, arrival, departure, track: station === 'stefanovo' ? '' : '1', kind });
const timetables: Timetable[] = [
  {
    $id: 'preview-5849',
    trainNumber: '5849',
    trainType: 'Os',
    maxSpeed: 100,
    trainLength: 180,
    stops: [
      stop('kolarovo', '', '15:01'),
      stop('stefanovo', '15:05', '15:05', 'pass'),
      stop('vesele', '15:10', ''),
    ],
  },
  {
    $id: 'preview-3150',
    trainNumber: '3150',
    trainType: 'Os',
    maxSpeed: 100,
    trainLength: 180,
    stops: [
      stop('vesele', '', '15:00'),
      stop('stefanovo', '15:08', '15:08', 'pass'),
      stop('kolarovo', '15:12', ''),
    ],
  },
  {
    $id: 'preview-6206',
    trainNumber: '6206',
    trainType: 'Os',
    maxSpeed: 100,
    trainLength: 180,
    stops: [
      stop('lubina', '', '15:10'),
      stop('kolarovo', '15:20', '15:20', 'pass'),
      stop('stefanovo', '15:24', '15:24', 'pass'),
      stop('vesele', '15:28', ''),
    ],
  },
  {
    $id: 'preview-90001',
    trainNumber: '90001',
    trainType: 'Mn',
    maxSpeed: 80,
    trainLength: 180,
    stops: [
      stop('lubina', '', '15:20'),
      stop('kolarovo', '15:30', '15:32'),
      stop('stefanovo', '15:36', '15:36', 'pass'),
      stop('vesele', '15:40', ''),
    ],
  },
];
if (new URLSearchParams(location.search).has('spline')) {
  const line = splineLine();
  const draft = withConsist(
    {
      trainNumber: '3152',
      trainType: 'Os',
      maxSpeed: 100,
      trainLength: 114,
      stops: splinePattern(line, false, '15:03', 1),
    },
    { locomotive: '750', wagons: ['B', 'B', 'B'], connection: 91 },
    100,
  );
  timetables.push({ $id: 'preview-3152', ...estimateJourney(draft, line, 5).preview });
}
for (const row of rows) {
  const train = timetables.find((t) => t.trainNumber === row.trainNumber)!;
  const index = train.stops.findIndex((s) => s.station === row.stationId);
  const point = train.stops[index];
  row.timetableId = train.$id;
  row.schedArrival = point.arrival;
  row.schedDeparture = point.departure;
  row.movement =
    index === 0
      ? 'origin'
      : index === train.stops.length - 1
        ? 'terminus'
        : point.kind === 'pass'
          ? 'pass'
          : 'stop';
  row.trainType = train.trainType;
  row.direction =
    train.stops[0].station === 'vesele' ? 'Veselé → Kolárovo' : 'Lubina / Kolárovo → Veselé';
}
// One upstream +6 report demonstrates propagation without turning estimates into actuals.
Object.assign(
  rows.find((r) => r.stationId === 'kolarovo' && r.trainNumber === '5849')!,
  { actualDeparture: '15:07', status: 'departed', revision: 1 },
);
const messages: EddMessage[] = [];
const plainMessages: ChatMessage[] = [];
export function previewChatHistory(stationId: string, target: string): ChatMessage[] {
  return [
    ...plainMessages,
    ...messages.map((edd) => ({
      _id: edd.id,
      clientMessageId: [...requests.entries()].find(([, message]) => message.id === edd.id)?.[0],
      sessionId,
      sender: { kind: 'station' as const, id: edd.fromStation, name: edd.fromStation },
      recipient: { kind: 'station' as const, id: edd.toStation, name: edd.toStation },
      senderUserId: edd.userId,
      senderName: edd.operator,
      senderRole: 'dispatcher' as const,
      content: formatEddMessage(edd, 'sk'),
      createdAt: edd.createdAt,
      edd,
    })),
  ]
    .filter(
      (message) =>
        (target === 'all' && message.recipient.kind === 'session') ||
        (message.sender.id === stationId && message.recipient.id === target) ||
        (message.sender.id === target && message.recipient.id === stationId),
    )
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}
export function previewPlainMessage(stationId: string, target: string, content: string) {
  plainMessages.push({
    _id: crypto.randomUUID(),
    sessionId,
    sender: { kind: 'station', id: stationId, name: stationId },
    recipient:
      target === 'all'
        ? { kind: 'session', id: 'all', name: 'Celá relácia' }
        : { kind: 'station', id: target, name: target },
    senderName: stationId === 'kolarovo' ? 'Novák' : 'Kováč',
    senderUserId: stationId,
    content,
    createdAt: new Date().toISOString(),
  });
}
const requests = new Map<string, EddMessage>();
const preferences = new Map<string, unknown>();
export let failNext = false;
export function simulateFailure() {
  failNext = true;
}
const sampleStart = operatingClockParts();
let gameClock: GameClockSettings = { ...defaultGameClock };
let blockMode: BlockMethod = 'rpb';
let offsetMinutes =
  15 * 60 +
  15 -
  (Number(sampleStart.minuteTime.slice(0, 2)) * 60 + Number(sampleStart.minuteTime.slice(3, 5)));
function clock() {
  return {
    sessionId,
    offsetMinutes,
    gameClock,
    gameSecondOfDay: gameClockSecond(gameClock, offsetMinutes),
    configured: false,
    serverUnixMs: Date.now(),
    ...operatingClockParts(offsetMinutes),
  };
}
if (new URLSearchParams(location.search).has('demo')) {
  rows.forEach((r, i) => {
    if (r.trainNumber !== '3150')
      r.journalStartedAt = new Date(Date.now() - (i + 1) * 60000).toISOString();
  });
  Object.assign(rows[3], { actualDeparture: '15:32', status: 'departed' });
  rows[2].incomingDeparture = {
    id: 'demo-actual',
    from: 'chym',
    at: new Date().toISOString(),
    time: '15:13',
    track: '2',
    userId: 'other',
  };
  messages.push({
    id: 'demo-expected',
    sessionId,
    fromStation: 'chym',
    toStation: 'vesele',
    trainNumber: '3150',
    kind: 'expected',
    time: '15:17',
    date: clock().date,
    createdAt: new Date().toISOString(),
    operator: 'Hosť',
    userId: 'other',
    ...stationForms('odb. Chým'),
    text: '',
    lineTrack: '1',
  });
}
export async function disFetch<T>(url: string, init: RequestInit = {}): Promise<T> {
  await new Promise((resolve) => setTimeout(resolve, 50));
  const parsed = new URL(url, location.origin),
    path = parsed.pathname;
  const c = init.body ? JSON.parse(String(init.body)) : null;
  if (c && failNext) {
    failNext = false;
    throw new Error('Skúšobné zlyhanie uloženia. Skúste znova.');
  }
  if (path === '/api/dis/railway-network')
    return { network: seedRailwayNetwork('113144512557419'), updatedAt: null } as T;
  if (path === '/api/dis/session-timetables')
    return { timetables: structuredClone(timetables) } as T;
  if (path === '/api/dis/traffic')
    return structuredClone({
      timetables,
      placeId: '113144512557419',
      records: rows,
      drivers: [
        {
          sessionId,
          userId: 'sample-driver',
          userName: 'Novák · SAMPLE',
          trainNumber: '5849',
          trainType: 'Os',
          timetableId: 'preview-5849',
          tonnage: 210,
        },
      ],
      clock: clock(),
    }) as T;
  if (path === '/api/dis/lines')
    return {
      lines: [
        ...withSplineLine(splinePlace, []),
        {
          id: '52a915da-d070-4b08-b742-3a2d806ae258',
          placeId: '113144512557419',
          name: 'Kolárovo — Veselé',
          stations: ['lubina', 'kolarovo', 'stefanovo', 'vesele'],
        },
      ],
    } as T;
  if (path === '/api/dis/session-clock') {
    if (c) {
      offsetMinutes = c.offsetMinutes;
      gameClock = c.gameClock || gameClock;
    }
    return { clock: clock() } as T;
  }
  if (path === '/api/dis/preferences') {
    if (c) preferences.set(c.key, c.value);
    return { value: preferences.get(c?.key || parsed.searchParams.get('key')!) || null } as T;
  }
  if (path !== '/api/dis/edd') throw new Error('Unknown fixture API');
  const stationId = c?.stationId || parsed.searchParams.get('stationId')!;
  const all = parsed.searchParams.get('workplace') === '1';
  if (!c)
    return structuredClone({
      canWrite: true,
      operator: stationId === 'kolarovo' ? 'Novák' : 'Kováč',
      records: rows
        .filter((r) => all || r.stationId === stationId)
        .map((r) => ({
          ...r,
          blockWorking: { arrival: blockMode, departure: blockMode },
          neighbourStations: {
            arrival: r.stationId === 'kolarovo' ? 'vesele' : 'kolarovo',
            departure: r.stationId === 'kolarovo' ? 'vesele' : 'kolarovo',
          },
          suggestedLineTracks: { arrival: '1', departure: '2' },
        })),
      handovers: handovers.get(stationId) || [],
      messages: messages
        .filter((m) => all || m.fromStation === stationId || m.toStation === stationId)
        .slice()
        .reverse(),
      contacts: [
        {
          stationId: stationId === 'kolarovo' ? 'vesele' : 'kolarovo',
          name: stationId === 'kolarovo' ? 'Veselé' : 'Kolárovo',
          neighbour: true,
          blockMethod: blockMode,
        },
      ],
    } satisfies EddSnapshot) as T;
  if (c.command === 'create') {
    rows.push({
      ...rows[0],
      ...c,
      $id: crypto.randomUUID(),
      movement:
        c.movement || (!c.schedArrival ? 'origin' : !c.schedDeparture ? 'terminus' : 'stop'),
      journalStartedAt: new Date().toISOString(),
      actualArrival: '',
      actualDeparture: '',
      history: [],
      revision: 0,
      eventDates: {},
    });
  } else if (c.command === 'handover') {
    const history = handovers.get(stationId) || [];
    const current = clock();
    const pending = history.find((item) => !item.to);
    if (c.action === 'offer' && !pending)
      history.push({
        id: crypto.randomUUID(),
        from: 'Novák',
        fromId: 'sample-outgoing',
        date: current.date,
        time: current.minuteTime,
        text: c.text,
      });
    if (c.action === 'accept' && pending && pending.id === c.id)
      Object.assign(pending, {
        to: 'Kováč',
        acceptedDate: current.date,
        acceptedTime: current.minuteTime,
      });
    const updated = c.action === 'withdraw' ? history.filter((item) => item.id !== c.id) : history;
    handovers.set(stationId, updated);
    invalidateDisReads(['/api/dis/edd']);
    return { handovers: updated } as T;
  } else if (c.command === 'record' || c.command === 'edit') {
    const r = rows.find((r) => r.$id === c.id && r.stationId === stationId)!;
    if (r.revision !== c.expectedRevision)
      throw new Error('Záznam zmenil iný používateľ. Obnovte denník.');
    const before = JSON.stringify({
      actualArrival: r.actualArrival,
      actualDeparture: r.actualDeparture,
      track: r.track,
      notes: r.notes,
      status: r.status,
    });
    const action = c.action || 'record';
    if (action === 'start') r.journalStartedAt ||= new Date().toISOString();
    else if (action === 'journal') {
      const { side, column, value } = journalEditSchema.parse(c.journalEdit);
      if (!canEditJournalColumn(side, column, c.telephoneWorking))
        throw new Error('Tento údaj preberá denník zo susednej stanice.');
      r.journal = {
        ...r.journal,
        [side]: {
          ...r.journal?.[side],
          [column]: {
            value: ['lineTrack', 'stationTrack'].includes(column)
              ? value
              : eddTimeSchema.parse(value),
            date: c.date || clock().date,
            source: 'manual',
            at: new Date().toISOString(),
          },
        },
      };
      r.journalStartedAt ||= new Date().toISOString();
      if (column === 'stationTrack') r.track = value;
    } else if (action === 'cancel-route' || action === 'restore-route') {
      if (!c.reason) throw new Error('Uveďte dôvod zmeny.');
      r.cancellation =
        action === 'restore-route' ? null : { fromStation: c.cancellationFrom, reason: c.reason };
    } else if (action === 'train') {
      const next = structuredClone(r);
      for (const event of ['arrival', 'departure'] as const) {
        if (!c[event]) continue;
        const field = event === 'arrival' ? 'actualArrival' : 'actualDeparture';
        const eventDate = c[event + 'Date'] || clock().date;
        if (next[field] === c[event] && next.eventDates[event] === eventDate) continue;
        if (next.lockedEvents?.[event]) throw new Error('Potvrdený čas už nemožno meniť.');
        Object.assign(
          next,
          movementPatch(next, event, eddTimeSchema.parse(c[event]), !!next[field]),
        );
        next.eventDates[event] = eventDate;
      }
      if (
        next.actualArrival &&
        next.actualDeparture &&
        next.eventDates.arrival! + 'T' + next.actualArrival >
          next.eventDates.departure! + 'T' + next.actualDeparture
      )
        throw new Error('Odchod je pred príchodom. Skontrolujte dátum a čas.');
      Object.assign(r, next, {
        dwell: c.dwell,
        dwellStartedTime: r.dwellStartedTime || (c.dwell ? clock().minuteTime : undefined),
      });
    } else if (['record', 'correct'].includes(action)) {
      if (action === 'record' && !canRecord(r, c.event))
        throw new Error('Úkon nezodpovedá stavu vlaku. Obnovte denník.');
      if (action === 'correct' && !c.reason) throw new Error('Uveďte dôvod opravy.');
      Object.assign(
        r,
        movementPatch(
          r,
          c.event,
          eddTimeSchema.parse(c.time || clock().minuteTime),
          action === 'correct',
        ),
      );
    } else if (action === 'details')
      Object.assign(
        r,
        Object.fromEntries(
          Object.entries({
            track: c.track,
            notes: c.notes,
            movement: c.movement,
            disruption: c.disruption,
          }).filter(([, v]) => v !== undefined),
        ),
      );
    else {
      if (!c.reason) throw new Error('Uveďte dôvod zmeny.');
      r.status = action === 'cancel' ? 'cancelled' : 'scheduled';
    }
    r.history.push({
      at: new Date().toISOString(),
      operator: stationId === 'kolarovo' ? 'Novák' : 'Kováč',
      userId: stationId,
      action: action + (c.event ? ':' + c.event : ''),
      before,
      after: JSON.stringify({
        actualArrival: r.actualArrival,
        actualDeparture: r.actualDeparture,
        track: r.track,
        notes: r.notes,
        status: r.status,
      }),
      reason: c.reason || '',
      operatingDate: clock().date,
      operatingTime: clock().time,
    });
    r.revision++;
  } else if (c.command === 'send') {
    const source = messages.find((m) => m.id === c.replyToId);
    const mode = confirmedTelephoneMode(
      messages,
      stationId,
      c.toStation,
      source?.lineTrack || c.lineTrack,
    );
    const telephoneWorking =
      telephoneProcedureApplies(
        mode,
        c.kind === 'odhlaska' ? 'clearanceAt' : 'acceptedAt',
        c.kind === 'odhlaska' || ['accept', 'wait'].includes(c.kind) ? c.toStation : stationId,
      ) || blockMode === 'telephone';
    if (
      blockMode !== 'telephone' &&
      ['offer', 'accept', 'wait', 'cancel', 'odhlaska'].includes(c.kind) &&
      !telephoneWorking &&
      source?.kind !== 'expected'
    )
      throw new Error(
        'Pri prevádzke TZZ použite obsluhu zariadenia. Telefonickú výmenu označte výslovne.',
      );
    if (requests.has(c.requestId)) return { message: requests.get(c.requestId) } as T;
    if (c.kind === 'odhlaska' && !c.wholeTrainConfirmed)
      throw new Error('Potvrďte, že celý vlak uvoľnil oddiel a sú splnené podmienky odhlášky.');
    if (['correction', 'note'].includes(c.kind) && !c.text) throw new Error('Zadajte text správy.');
    const original = messages.find((m) => m.id === c.replyToId);
    if (c.kind === 'accept' && !original) throw new Error('Vyberte pôvodnú správu.');
    const forms = stationForms(stationId === 'kolarovo' ? 'Kolárovo' : 'Veselé');
    const m: EddMessage = {
      ...c,
      telephoneWorking,
      expectedDepartureReply: source?.kind === 'expected' && ['accept', 'wait'].includes(c.kind),
      id: crypto.randomUUID(),
      fromStation: stationId,
      createdAt: new Date().toISOString(),
      date: clock().date,
      time: eddTimeSchema.parse(c.time || clock().minuteTime),
      operator: stationId === 'kolarovo' ? 'Novák' : 'Kováč',
      userId: stationId,
      ...forms,
      ...((c.telephoneScope || c.kind === 'query' || c.alternateConnection) && {
        receivingStation:
          c.toStation === 'vesele' ? 'Veselé' : c.toStation === 'kolarovo' ? 'Kolárovo' : 'Lubina',
      }),
      ...(c.kind === 'query' && {
        destinationGenitive:
          c.toStation === 'vesele'
            ? 'Veselého'
            : c.toStation === 'kolarovo'
              ? 'Kolárova'
              : 'Lubiny',
      }),
      ...(c.kind === 'accept' && original
        ? {
            time: original.time,
            passage: original.passage,
            lineTrack: original.lineTrack,
            receivingStation: forms.stationName,
            stationName: original.stationName,
            stationLocative: original.stationLocative,
            stationGenitive: original.stationGenitive,
          }
        : {}),
    };
    requests.set(c.requestId, m);
    messages.push(m);
    m.sentOperatingDate = clock().date;
    m.sentOperatingTime = clock().minuteTime;
    for (const r of rows.filter((r) => r.trainNumber === m.trainNumber)) {
      for (const event of acceptedJournalHistory(messages, r.stationId).filter(
        (x) =>
          x.id === m.id ||
          (m.kind === 'accept' && x.id === m.replyToId && r.stationId === m.fromStation),
      ))
        for (const f of journalMessageUpdates(event, r.stationId)) {
          if (['acceptedAt', 'clearanceAt'].includes(f.column) && !m.telephoneWorking) continue;
          r.journal = {
            ...r.journal,
            [f.side]: {
              ...r.journal?.[f.side],
              [f.column]: { value: f.value, date: m.date, source: event.id, at: event.createdAt },
            },
          };
          r.journalStartedAt ||= m.createdAt;
        }
    }
    return { message: m } as T;
  } else if (c.command === 'receive') {
    const m = messages.find((m) => m.id === c.id && m.toStation === stationId)!;
    if (
      c.acknowledge &&
      m.telephoneScope &&
      !m.trainNumber &&
      !m.acknowledgedAt &&
      m.date + 'T' + m.time > clock().date + 'T' + clock().minuteTime
    )
      throw new Error('Potvrďte zmenu až po dosiahnutí času účinnosti.');
    m.deliveredAt ||= new Date().toISOString();
    if (c.acknowledge) {
      m.acknowledgedAt ||= new Date().toISOString();
      m.acknowledgedBy = stationId === 'kolarovo' ? 'Novák' : 'Kováč';
    }
    if (c.acknowledge && ['arrival', 'departure'].includes(m.kind)) {
      const event = m.kind as 'arrival' | 'departure';
      const record = rows.find(
        (r) =>
          r.stationId === m.fromStation &&
          r.trainNumber === m.trainNumber &&
          (event === 'arrival' ? r.actualArrival : r.actualDeparture) === m.time &&
          r.eventDates[event] === m.date,
      );
      if (record) {
        record.lockedEvents = { ...record.lockedEvents, [event]: m.id };
        record.revision++;
      }
    }
    invalidateDisReads(['/api/dis/edd']);
    return { message: m } as T;
  }
  return {} as T;
}

export function advancePreviewClock() {
  offsetMinutes += 1;
  invalidateDisReads(['/api/dis/traffic', '/api/dis/session-clock', '/api/dis/edd']);
}

export function previewOverlap() {
  if (timetables.some((t) => t.$id === 'preview-overlap')) return;
  const original = timetables[0];
  timetables.push({ ...structuredClone(original), $id: 'preview-overlap', trainNumber: '3190' });
  rows.push({
    ...structuredClone(rows.find((r) => r.stationId === 'kolarovo' && r.trainNumber === '5849')!),
    $id: 'overlap-3190',
    timetableId: 'preview-overlap',
    trainNumber: '3190',
  });
}

export function previewEarlyArrival() {
  const departure = rows.find((r) => r.trainNumber === '3150' && r.stationId === 'vesele')!;
  const arrival = rows.find((r) => r.trainNumber === '3150' && r.stationId === 'kolarovo')!;
  Object.assign(departure, { actualDeparture: '15:00', revision: departure.revision + 1 });
  Object.assign(arrival, { actualArrival: '15:09', revision: arrival.revision + 1 });
  invalidateDisReads(['/api/dis/traffic', '/api/dis/edd']);
}
export function previewWaiting() {
  const row = rows.find((r) => r.trainNumber === '90001' && r.stationId === 'kolarovo')!;
  Object.assign(row, { actualArrival: '15:29', actualDeparture: '', revision: row.revision + 1 });
  const real = operatingClockParts(0).minuteTime;
  offsetMinutes = 15 * 60 + 35 - Number(real.slice(0, 2)) * 60 - Number(real.slice(3));
  invalidateDisReads(['/api/dis/traffic', '/api/dis/session-clock', '/api/dis/edd']);
}

export function previewBlockWorking(mode: BlockMethod) {
  blockMode = mode;
  for (const r of rows) r.blockWorking = { arrival: mode, departure: mode };
  invalidateDisReads(['/api/dis/edd']);
}
