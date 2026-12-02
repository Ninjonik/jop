import assert from 'node:assert/strict';
import { test } from 'node:test';
import { passengerBoardProjection, passengerBoardStations } from '../../roblox/passenger-boards';
import type { EddEntry } from '../edd';
import { newPlanning } from '../gvd-planning';
import { canManageTrainCancellations } from '../permissions';
import type { Timetable } from '../timetable';
const train: Timetable = {
  $id: 'train',
  trainNumber: '100',
  trainType: 'Os',
  maxSpeed: 80,
  trainLength: 100,
  stops: [
    { station: 'a', arrival: '23:50', departure: '23:50', track: '1' },
    { station: 'b', arrival: '00:05', departure: '00:10', track: '2' },
    { station: 'c', arrival: '00:30', departure: '00:30', track: '1' },
  ],
};
const record = (patch: Partial<EddEntry>): EddEntry => ({
  $id: 'record',
  timetableId: 'train',
  sessionId: 'session',
  stationId: 'a',
  trainNumber: '100',
  trainType: 'Os',
  direction: '',
  schedArrival: '23:50',
  schedDeparture: '23:50',
  actualArrival: '',
  actualDeparture: '',
  track: '1',
  delayMinutes: 0,
  status: 'scheduled',
  revision: 1,
  movement: 'origin',
  notes: '',
  history: [],
  eventDates: {},
  ...patch,
});
function boards(records: EddEntry[] = [], minute = 5, trains = [train]) {
  return passengerBoardStations(trains, records, ['a', 'b', 'c'], [], '2026-12-01', minute);
}
test('midnight forecasts preserve ordered stops, delays and stable revisions between ticks', () => {
  const records = [record({ actualDeparture: '23:57' })];
  const b = boards(records)[1];
  assert.equal(b.departures[0].delay, 7);
  assert.equal(b.departures[0].time, '00:10');
  assert.equal(b.departures[0].expectedMinute, 17);
  assert.deepEqual(b.departures[0].via, ['C']);
  assert.deepEqual(boards(records, 5), boards(records, 5.2));
  assert.equal(boards(records)[0].departures.length, 0);
});
test('cancelled services remain visible from cancellation point and restore cleanly', () => {
  const cancelled = record({ cancellation: { fromStation: 'b', reason: 'Porucha' } });
  assert.equal(boards([cancelled])[0].departures[0].cancelled, false);
  assert.equal(boards([cancelled])[1].departures[0].cancelled, true);
  assert.equal(boards([cancelled])[2].arrivals[0].cancelled, true);
  assert.equal(boards()[1].departures[0].cancelled, false);
});
test("today's overdue uncompleted services stay visible beyond two hours", () => {
  const delayed = {
    ...train,
    stops: [
      { station: 'a', arrival: '08:00', departure: '08:00', track: '1' },
      { station: 'b', arrival: '08:30', departure: '08:35', track: '2' },
    ],
  };
  const result = passengerBoardStations([delayed], [], ['a', 'b'], [], '2026-12-01', 12 * 60);
  assert.equal(result[0].departures.length, 1);
  assert.equal(result[1].arrivals.length, 1);
  assert.equal(
    passengerBoardStations([delayed], [], ['a', 'b'], [], '2026-12-01', 22 * 60)[0].departures
      .length,
    1,
  );
});
test('only passenger public stops display; pass, operational and freight services stay absent', () => {
  assert.equal(boards([], 5, [{ ...train, trainType: 'Sv' }])[1].departures.length, 0);
  assert.equal(
    boards([], 5, [
      { ...train, stops: train.stops.map((s, i) => (i === 1 ? { ...s, kind: 'pass' } : s)) },
    ])[1].departures.length,
    0,
  );
});
test('physical unknown track is blank rather than a guessed scheduled platform', () => {
  const result = passengerBoardStations(
    [train],
    [],
    ['b'],
    [{ trainNumber: '100', stationId: 'b', trackLabel: null }],
    '2026-12-01',
    5,
  );
  assert.equal(result[0].departures[0].track, '');
  assert.equal(result[0].departures[0].atStation, true);
});
test('shift management has cancellation permission without extending it to ordinary drivers', () => {
  assert.equal(canManageTrainCancellations('operations_dispatcher'), true);
  assert.equal(canManageTrainCancellations('dispatcher_manager'), true);
  assert.equal(canManageTrainCancellations('driver'), false);
  assert.equal(canManageTrainCancellations('dispatcher'), false);
});

test('overnight trains use the origin service date rather than dropping at midnight', () => {
  const planning = { ...newPlanning(), validFrom: '2026-11-30', validTo: '2026-11-30' };
  assert.equal(boards([], 5, [{ ...train, planning }])[1].departures.length, 1);
  assert.equal(
    boards([], 5, [{ ...train, planning: { ...planning, excludedDates: ['2026-11-30'] } }])[1]
      .departures.length,
    0,
  );
});
test('saved station IDs resolve to timetable names before matching actuals', () => {
  const named = {
    ...train,
    stops: train.stops.map((stop, index) =>
      index === 1 ? { ...stop, station: 'Kolárovo' } : stop,
    ),
  };
  const actual = record({
    stationId: 'kolarovo',
    schedArrival: '00:05',
    schedDeparture: '00:10',
    actualArrival: '00:06',
  });
  const result = passengerBoardStations([named], [actual], ['kolarovo'], [], '2026-12-01', 5);
  assert.equal(result[0].arrivals.length, 0);
  assert.equal(result[0].departures[0].delay, 1);
});

test('idle projection sleeps until its next actual display boundary', () => {
  assert.equal(
    passengerBoardProjection([], [], ['a'], [], '2026-12-01', 60).nextChangeMinute,
    1440,
  );
  const lateTrain = {
    ...train,
    stops: [
      { station: 'a', arrival: '22:00', departure: '22:00', track: '1' },
      { station: 'b', arrival: '22:30', departure: '22:30', track: '1' },
    ],
  };
  const result = passengerBoardProjection([lateTrain], [], ['a', 'b'], [], '2026-12-01', 60);
  assert.equal(result.stations[0].departures.length, 0);
  assert.equal(
    result.nextChangeMinute,
    1200,
    'next event is the 20:00 window entry, without five-second checks',
  );
});
test('an active dwell schedules its next visible delay-minute transition', () => {
  const result = passengerBoardProjection(
    [train],
    [record({ dwell: true })],
    ['a', 'b'],
    [],
    '2026-12-01',
    5,
  );
  assert.equal(result.nextChangeMinute, 6);
});
