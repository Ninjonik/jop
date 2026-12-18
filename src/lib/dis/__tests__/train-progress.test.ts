import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { EddEntry } from '../edd';
import type { Timetable } from '../timetable';
import { readTpvLayouts, reorderTpvStations } from '../tpv-layout';
import {
  graphTrainStops,
  isFreightTrain,
  lastReportedStop,
  recordedTrainSegments,
  trainCancellation,
  trainOverviewPoints,
  trainProgress,
} from '../train-progress';
const train: Timetable = {
  $id: 't1',
  trainNumber: '3150',
  trainType: 'Os',
  maxSpeed: 100,
  trainLength: 100,
  stops: [
    { station: 'a', arrival: '', departure: '08:00', track: '' },
    { station: 'b', arrival: '08:10', departure: '08:12', track: '', kind: 'pass' },
    { station: 'c', arrival: '08:22', departure: '08:25', track: '', kind: 'stop' },
    { station: 'd', arrival: '08:35', departure: '', track: '' },
  ],
};
function report(station: string, values: Partial<EddEntry>): EddEntry {
  return {
    $id: station,
    sessionId: 's',
    stationId: station,
    trainNumber: '3150',
    trainType: 'Os',
    direction: '',
    schedArrival: '',
    schedDeparture: '',
    actualArrival: '',
    actualDeparture: '',
    track: '',
    status: 'scheduled',
    delayMinutes: 0,
    revision: 1,
    movement: 'stop',
    notes: '',
    history: [],
    eventDates: {},
    timetableId: 't1',
    ...values,
  };
}
test('a journal passage fixes both TPV times without storing a second movement', () => {
  const record = report('b', { actualDeparture: '08:15', movement: 'pass' });
  const stop = trainProgress(train, [record])[1];
  assert.equal(stop.arrival, 495);
  assert.equal(stop.departure, 495);
  assert.ok(stop.arrivalRecorded && stop.departureRecorded);
  assert.equal(record.actualArrival, '');
});
test('six-minute departure delay propagates through future stations', () => {
  const result = trainProgress(train, [report('a', { actualDeparture: '08:06' })]);
  assert.equal(result[1].arrival, 8 * 60 + 16);
  assert.equal(result[3].arrival, 8 * 60 + 41);
  assert.equal(result[1].arrivalRecorded, false);
  assert.equal(lastReportedStop(result)?.station, 'a');
});
test('early passing train keeps its advance; stopping departure waits for booked time', () => {
  const result = trainProgress(train, [report('a', { actualDeparture: '07:54' })]);
  assert.equal(result[1].departure, 8 * 60 + 6);
  assert.equal(result[2].arrival, 8 * 60 + 16);
  assert.equal(result[2].departure, 8 * 60 + 25);
  assert.equal(result[3].arrival, 8 * 60 + 35);
});
test('layover advances departure and downstream estimates without fabricating actuals', () => {
  const records = [report('b', { actualArrival: '08:10', dwell: true })];
  const result = trainProgress(train, records, 8 * 60 + 20);
  assert.equal(result[1].departure, 8 * 60 + 20);
  assert.equal(result[2].arrival, 8 * 60 + 30);
  assert.equal(result[1].departureRecorded, false);
  assert.equal(records[0].actualDeparture, '');
});
test('manual departure takes precedence over a stale layover flag', () => {
  const result = trainProgress(
    train,
    [report('b', { actualArrival: '08:10', actualDeparture: '08:15', dwell: true })],
    8 * 60 + 50,
  );
  assert.equal(result[1].departure, 8 * 60 + 15);
  assert.equal(result[1].dwell, false);
});
test('another timetable with the same train number cannot affect estimates', () => {
  const result = trainProgress(train, [
    report('a', { timetableId: 'other', actualDeparture: '09:00' }),
  ]);
  assert.equal(result[1].arrival, 8 * 60 + 10);
});
test('midnight alignment keeps following-day times ordered', () => {
  const night = {
    ...train,
    stops: [
      { station: 'a', arrival: '', departure: '23:55', track: '' },
      { station: 'b', arrival: '00:05', departure: '', track: '' },
    ],
  };
  const result = trainProgress(night, [report('a', { actualDeparture: '00:01' })]);
  assert.equal(result[1].arrival, 1451);
});
test('future actual departure remains authoritative and acknowledgements remain separate', () => {
  const result = trainProgress(train, [
    report('b', {
      actualArrival: '08:16',
      actualDeparture: '08:18',
      lockedEvents: { arrival: 'msg' },
    }),
  ]);
  assert(result[1].arrivalAcknowledged);
  assert(!result[1].departureAcknowledged);
  assert.equal(result[2].arrival, 8 * 60 + 28);
});
test('empty or malformed layout data is safe and multiple named layouts load', () => {
  assert.deepEqual(readTpvLayouts('bad'), []);
  assert.deepEqual(readTpvLayouts('[{}]'), []);
  const items = [
    { id: 'a', name: 'A', lineId: '', first: 'a', last: 'b', hidden: ['c'] },
    { id: 'b', name: 'B', lineId: 'x', first: '', last: '', hidden: [] },
  ];
  assert.deepEqual(
    readTpvLayouts(JSON.stringify(items)),
    items.map((item) => ({ ...item, order: [], via: '' })),
  );
});
test('freight and passenger categories use distinct graph styles', () => {
  for (const category of ['Mn', 'Nex', 'Pn', 'Vleč']) assert(isFreightTrain(category));
  for (const category of ['Os', 'R', 'EC', 'REX']) assert(!isFreightTrain(category));
});

test('clock alone draws no solid path; a reported departure advances only its next leg', () => {
  assert.deepEqual(recordedTrainSegments(train, [], 600), []);
  assert.deepEqual(recordedTrainSegments(train, [report('a', { actualDeparture: '08:06' })], 491), [
    [
      { station: 'a', minute: 486 },
      { station: 'a', toward: 'b', minute: 491, fraction: 0.5 },
    ],
  ]);
});
test('solid travel requires departure and the next arrival, with no bridge across missing reports', () => {
  const records = [
    report('a', { actualDeparture: '08:06' }),
    report('b', { actualArrival: '08:16' }),
    report('d', { actualArrival: '08:40' }),
  ];
  assert.deepEqual(recordedTrainSegments(train, records, 600).slice(0, 1), [
    [
      { station: 'a', minute: 486 },
      { station: 'b', minute: 496 },
    ],
  ]);
});
test('active layover is horizontal from recorded arrival to now, not future departure', () => {
  const segments = recordedTrainSegments(
    train,
    [report('c', { actualArrival: '08:20', dwell: true })],
    8 * 60 + 23,
  );
  assert.deepEqual(segments.slice(0, 1), [
    [
      { station: 'c', minute: 500 },
      { station: 'c', minute: 503 },
    ],
  ]);
});
test('completed layover uses its recorded departure and stops following clock', () => {
  const segments = recordedTrainSegments(
    train,
    [report('c', { actualArrival: '08:20', actualDeparture: '08:26', dwell: true })],
    600,
  );
  assert.deepEqual(segments[0], [
    { station: 'c', minute: 500 },
    { station: 'c', minute: 506 },
  ]);
});
test('layout station order moves both ways and survives saved preferences', () => {
  assert.deepEqual(reorderTpvStations(['a', 'b', 'c'], 'c', 'a'), ['c', 'a', 'b']);
  assert.deepEqual(reorderTpvStations(['a', 'b', 'c'], 'a', 'b'), ['b', 'a', 'c']);
  const layout = {
    id: 'test',
    name: 'Section',
    lineId: '',
    first: '',
    last: '',
    hidden: [],
    order: ['c', 'a', 'b'],
  };
  assert.deepEqual(readTpvLayouts(JSON.stringify([layout]))[0].order, ['c', 'a', 'b']);
});

test('normalized endpoints and early departure never shift the graph by a day', () => {
  const normalized = {
    ...train,
    stops: train.stops.map((s, i) => ({
      ...s,
      arrival: i === 0 ? s.departure : s.arrival,
      departure: i === 3 ? s.arrival : s.departure,
    })),
  };
  const points = graphTrainStops(normalized, [report('a', { actualDeparture: '07:54' })], 480);
  assert.equal(points[0].arrivalMinute, 474);
  assert.equal(points[0].departureMinute, 474);
  assert(points.every((p) => p.departureMinute < 1440));
});
test('early terminus arrival has no artificial destination layover', () => {
  const terminal = { ...train, stops: [train.stops[0], { ...train.stops[3], departure: '08:35' }] };
  const points = graphTrainStops(terminal, [report('d', { actualArrival: '08:29' })], 600);
  assert.equal(points[1].arrivalMinute, 509);
  assert.equal(points[1].departureMinute, 509);
});
test('a real midnight trip retains numerical next-day coordinates', () => {
  const night = {
    ...train,
    stops: [
      { ...train.stops[0], arrival: '23:55', departure: '23:55' },
      { ...train.stops[3], arrival: '00:05', departure: '00:05' },
    ],
  };
  const points = graphTrainStops(night, [report('a', { actualDeparture: '23:50' })]);
  assert.equal(points[0].departureMinute, 1430);
  assert.equal(points[1].arrivalMinute, 1440);
});
test('origin layover is solid from its persisted start until now', () => {
  const points = recordedTrainSegments(
    train,
    [report('a', { dwell: true, dwellStartedTime: '07:59' })],
    485,
  );
  assert.deepEqual(points, [
    [
      { station: 'a', minute: 479 },
      { station: 'a', minute: 485 },
    ],
  ]);
});
test('confirmed travel bridges ordinary halts without fabricating their records', () => {
  const local = {
    ...train,
    stops: [
      { ...train.stops[0], station: 'kolarovo' },
      { ...train.stops[1], station: 'stefanovo' },
      { ...train.stops[3], station: 'vesele' },
    ],
  };
  const records = [
    report('kolarovo', { actualDeparture: '08:00' }),
    report('vesele', { actualArrival: '08:35' }),
  ];
  const points = recordedTrainSegments(local, records);
  assert.equal(points.length, 1);
  assert.equal(points[0][1].station, 'stefanovo');
  assert.equal(trainProgress(local, records)[1].arrivalRecorded, false);
});
test('overview expands explicit topology but assigns no invented times to inserted points', () => {
  const network = {
    points: [],
    sections: [
      { id: 'ab', from: 'a', to: 'halt', tracks: 1, block: 'unknown', against: false },
      { id: 'bc', from: 'halt', to: 'd', tracks: 1, block: 'unknown', against: false },
    ],
  } as import('../railway-network').RailwayNetwork;
  assert.deepEqual(
    trainOverviewPoints({ ...train, stops: [train.stops[0], train.stops[3]] }, network),
    [{ station: 'a', index: 0 }, { station: 'halt' }, { station: 'd', index: 1 }],
  );
});
test('cancellation is scoped to its timetable and does not erase historical actuals', () => {
  const record = report('a', {
    actualDeparture: '08:00',
    cancellation: { fromStation: 'c', reason: 'QA' },
  });
  assert.equal(trainCancellation(train, [record])?.fromStation, 'c');
  assert.equal(trainCancellation({ ...train, $id: 'other' }, [record]), undefined);
  assert.equal(trainProgress(train, [record])[0].departureRecorded, true);
});

test('an unconfirmed section stays half-solid after its estimated arrival has passed', () => {
  const reports = [report('a', { actualDeparture: '08:06' })];
  const expected = [
    [
      { station: 'a', minute: 486 },
      { station: 'a', toward: 'b', minute: 491, fraction: 0.5 },
    ],
  ];
  assert.deepEqual(recordedTrainSegments(train, reports, 600), expected);
  assert.deepEqual(recordedTrainSegments(train, reports), expected);
  const arrived = [...reports, report('b', { actualArrival: '08:17' })];
  assert.deepEqual(
    recordedTrainSegments(train, arrived, 600).filter(
      (segment) => segment[0].station !== segment.at(-1)?.station,
    ),
    [
      [
        { station: 'a', minute: 486 },
        { station: 'b', minute: 497 },
      ],
    ],
  );
});
test('a completed origin layover stays solid after departure and keeps its stored start', () => {
  const reports = [report('a', { dwellStartedTime: '07:58', actualDeparture: '08:02' })];
  assert.deepEqual(recordedTrainSegments(train, reports, 600)[0], [
    { station: 'a', minute: 478 },
    { station: 'a', minute: 482 },
  ]);
});

test('early confirmed arrival reconciles the entire section without backward halt estimates', () => {
  const local = {
    ...train,
    stops: [
      { ...train.stops[0], departure: '15:00' },
      { ...train.stops[1], arrival: '15:04', departure: '15:04' },
      { ...train.stops[2], arrival: '15:08', departure: '15:08', kind: 'pass' as const },
      { ...train.stops[3], arrival: '15:12' },
    ],
  };
  const records = [
    report('a', { actualDeparture: '15:00' }),
    report('d', { actualArrival: '15:09' }),
  ];
  const p = trainProgress(local, records);
  assert.equal(p[1].arrival, 903);
  assert.equal(p[2].arrival, 906);
  assert.equal(p[3].arrival, 909);
  assert(p[1].reconstructed);
  assert.equal(p[1].arrivalRecorded, false);
  const graph = graphTrainStops(local, records);
  assert(graph.every((s, i) => i === 0 || s.arrivalMinute >= graph[i - 1].departureMinute));
});
test('automatic waiting needs no dwell flag and never fabricates actual departure', () => {
  const p = trainProgress(train, [report('c', { actualArrival: '08:20' })], 510);
  assert(p[2].dwell);
  assert.equal(p[2].departure, 510);
  assert.equal(p[2].departureRecorded, false);
  assert.equal(
    trainProgress(train, [report('d', { actualArrival: '08:30' })], 700)[3].dwell,
    false,
  );
});
test('arrival alone confirms only the incoming half and never a missing departure', () => {
  const paths = recordedTrainSegments(train, [report('b', { actualArrival: '08:10' })]);
  assert(paths.some((path) => path.at(-1)?.station === 'b' && path[0].fraction === 0.5));
  assert.equal(
    trainProgress(train, [report('b', { actualArrival: '08:10' })])[0].departureRecorded,
    false,
  );
});
test('contradictory actuals are flagged without changing either report or adding a day', () => {
  const p = trainProgress(train, [
    report('a', { actualDeparture: '08:10' }),
    report('b', { actualArrival: '08:05' }),
  ]);
  assert.equal(p[0].departure, 490);
  assert.equal(p[1].arrival, 485);
  assert(p[1].inconsistent);
});
test('freight estimates do not automatically erase permitted early running at a stop', () => {
  const p = trainProgress({ ...train, trainType: 'Mn' }, [
    report('a', { actualDeparture: '07:54' }),
  ]);
  assert.equal(p[2].departure, 499);
});
test('an announced departure is retained while an expired waiting estimate advances', () => {
  const record = report('c', {
    actualArrival: '08:20',
    journal: {
      departure: {
        expectedDeparture: { value: '08:27', date: '2026-12-02', source: 'manual', at: 'now' },
      },
    },
  });
  assert.equal(trainProgress(train, [record], 510)[2].departure, 510);
  assert.equal(record.journal?.departure?.expectedDeparture?.value, '08:27');
});

test('a report at the first visit does not start or suppress waiting at a later repeat visit', () => {
  const loop = {
    ...train,
    stops: [train.stops[0], train.stops[1], { ...train.stops[2], station: 'a' }, train.stops[3]],
  };
  const progress = trainProgress(
    loop,
    [
      report('a', { schedArrival: '', schedDeparture: '08:00', actualDeparture: '08:00' }),
      report('b', { actualArrival: '08:10' }),
    ],
    8 * 60 + 15,
  );
  assert.equal(progress[1].dwell, true);
  assert.equal(progress[2].departureRecorded, false);
});
