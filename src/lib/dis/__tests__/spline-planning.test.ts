import assert from 'node:assert/strict';
import { test } from 'node:test';
import { calculateRunningTimes } from '../gvd-running-times';
import { dailyTimetable } from '../gvd-simple';
import { exportGvd, importGvd } from '../gvd-tools';
import { validateGvdPlan } from '../gvd-validation';
import { railwayLineSchema } from '../lines';
import { splineLine, splinePlace, splineSections, withSplineLine } from '../spline-line';
import { estimateJourney, splinePattern, withConsist } from '../spline-planning';
import { consistName, consistSchema, splineStock, type Consist } from '../spline-stock';
import { normalizeTimetable, unfoldStops, type TimetableInput } from '../timetable';

const line = splineLine();
const os: Consist = { locomotive: '750', wagons: ['B', 'B', 'B'], connection: 91 };
function draft(reverse = false, consist = os, start = '08:00') {
  return withConsist(
    {
      trainType: 'Os',
      trainNumber: '3150',
      maxSpeed: 100,
      trainLength: 100,
      stops: splinePattern(line, reverse, start, 1),
    },
    consist,
    100,
  );
}
const estimate = (train: TimetableInput) => estimateJourney(train, line, 5);

test('the built-in TPV line is read-only data scoped to Kameňansko, even with no saved lines', () => {
  const existing = [{ ...line, id: '2c16896e-b89c-4017-beb0-dc391ce15c90' }];
  assert.equal(withSplineLine('42', existing), existing);
  const added = withSplineLine(splinePlace, existing);
  assert.equal(existing.length, 1);
  assert.equal(added[0], existing[0]);
  assert.equal(withSplineLine(splinePlace, added).length, 2);
  assert.deepEqual(withSplineLine(splinePlace, [])[0].stations, [
    'Nadezdovo',
    'solinky',
    'povina',
    'ah-prilesie',
    'Ranciska',
    'ah-brekov',
    'brekov',
    'TeriakovskeKlacany',
    'Teriakovce',
  ]);
  assert.equal(railwayLineSchema.parse(line).sections?.length, 16);
});

test('both connecting tracks preserve grades across different board positions and omitted points', () => {
  for (const connection of [91, 92] as const) {
    const through = splineSections(['Nadeždovo', 'Teriakovce'], connection)[0].segments;
    const back = splineSections([...line.stations].reverse(), connection).flatMap(
      (s) => s.segments,
    );
    function grades(segments: typeof through) {
      const spans: { cm: number; grade: number }[] = [];
      for (const { lengthM, gradientPermille } of segments) {
        const last = spans.at(-1),
          cm = Math.round(lengthM * 100);
        assert.ok(cm >= 100);
        if (last && last.grade === gradientPermille) last.cm += cm;
        else spans.push({ cm, grade: gradientPermille });
      }
      return spans;
    }
    assert.deepEqual(
      grades(through),
      grades(
        [...back].reverse().map((s) => ({
          ...s,
          gradientPermille: -s.gradientPermille,
        })),
      ),
    );
    const metres = through.reduce((m, s) => m + s.lengthM, 0);
    assert.ok(Math.abs(metres - (connection === 91 ? 14452.6 : 14164.8)) < 0.2);
    assert.equal(Math.min(...through.map((s) => s.speedKmh)), connection === 91 ? 70 : 40);
  }
  assert.throws(() => splineSections(['Povina', 'Elsewhere'], 91));
  assert.throws(() => splineSections(['Povina', 'povina'], 91));
});

test('directional speed boards are distinct from JOP point speeds and the speed of the train', () => {
  const limits = (connection: 91 | 92, reverse = false) => {
    const train = draft(reverse, { ...os, connection });
    const result = estimate(train).result;
    for (const sample of result.samples) {
      // Check every limit occupied by the consist, including the rear of the train.
      result.trackLimits.forEach(({ distanceM, speedKmh }, i) => {
        const end = result.trackLimits[i + 1]?.distanceM ?? Infinity;
        if (distanceM <= sample.distanceM && end > sample.distanceM - train.trainLength)
          assert.ok(sample.speedKmh <= speedKmh + 0.01);
      });
    }
    return result.trackLimits.map((p) => [Number(p.distanceM.toFixed(2)), p.speedKmh]);
  };
  assert.deepEqual(limits(91), [
    [0, 80],
    [2224.45, 100],
    [3617.17, 80],
    [4058.99, 100],
    [6306.51, 70],
    [7441.05, 100],
    [10656.32, 80],
    [11164.83, 100],
  ]);
  assert.deepEqual(limits(91, true), [
    [0, 100],
    [3287.68, 80],
    [3793.36, 100],
    [7011.47, 70],
    [8145.98, 100],
    [10393.53, 80],
    [10835.24, 100],
    [12228.14, 80],
  ]);
  assert.deepEqual(limits(92).slice(0, 4), [
    [0, 80],
    [406, 40],
    [557.8, 80],
    [2623.75, 100],
  ]);
  assert.deepEqual(limits(92, true).slice(-3), [
    [11591, 80],
    [13607, 40],
    [13758.8, 80],
  ]);
});

test('ordered stock, loading and the maximum length are checked server-side', () => {
  assert.equal(consistName(os), '750 + B + B + B');
  assert.equal(splineStock(os).massT, 206);
  assert.equal(splineStock(os).lengthM, 114);
  const mixed: Consist = {
    locomotive: '753.256',
    wagons: ['Bmee', 'Eas', 'Eas:57'],
    connection: 92,
  };
  assert.equal(splineStock(mixed).massT, 220.4);
  const old = draft();
  const next = withConsist(old, mixed, 90);
  assert.deepEqual(next.stops, old.stops);
  assert.deepEqual(old.planning?.consist, os);
  assert.equal(
    normalizeTimetable({ ...next, trainLength: 2, maxSpeed: 250 }).trainLength,
    splineStock(mixed).lengthM,
  );
  assert.equal(normalizeTimetable({ ...next, maxSpeed: 250 }).maxSpeed, 100);
  assert.equal(consistSchema.safeParse({ ...os, wagons: Array(33).fill('B') }).success, false);
  assert.throws(() =>
    normalizeTimetable({
      ...old,
      planning: { ...old.planning, consist: { ...os, wagons: ['invalid'] } },
    }),
  );
  assert.throws(() =>
    normalizeTimetable({ ...old, planning: { ...old.planning, mode: 'calibrated' } }),
  );
  assert.throws(() => withConsist(old, os, 120));
});

test('level-track acceleration matches the v2911 CabDrive reference runs within 3% or 1 s', () => {
  for (const [count, reference] of [
    [3, [19.4, 35.6, 61, 101.6]],
    [6, [31.5, 60, 110, 217.9]],
  ] as const) {
    const train = draft(false, { ...os, wagons: Array(count).fill('B') });
    train.stops = train.stops.slice(0, 2);
    const section = {
      ...line.sections!.at(-1)!,
      segments: [{ lengthM: 14000, gradientPermille: 0, speedKmh: 100 }],
    };
    const values = calculateRunningTimes(train, [section]).legs[0].acceleration;
    assert.deepEqual(
      values.map((v) => v.speedKmh),
      [40, 60, 80, 100],
    );
    values.forEach((v, i) =>
      assert.ok(Math.abs(v.seconds - reference[i]) < Math.max(1, reference[i] * 0.03)),
    );
  }
});

test('timetable preview accounts for route, load, stops, speed and reserve without editing the input', () => {
  const train = draft();
  const before = JSON.stringify(train);
  const light = estimate(train);
  assert.equal(JSON.stringify(train), before);
  assert.equal(light.minutes, 21);
  assert.ok(Math.abs(light.technicalSeconds - 910) < 2);
  assert.equal(light.result.samples.at(-1)?.speedKmh, 0);
  assert.deepEqual(
    light.preview.stops.filter((s) => s.kind === 'pass').map((s) => s.station),
    ['solinky', 'ah-prilesie', 'ah-brekov'],
  );
  const heavy = estimate(draft(false, { ...os, wagons: Array(6).fill('B') }));
  assert.ok(heavy.minutes > light.minutes);
  assert.ok(
    estimate(draft(false, { ...os, connection: 92 })).technicalSeconds > light.technicalSeconds,
  );
  const limited = estimate({ ...train, maxSpeed: 60 });
  assert.deepEqual(limited.result.trackLimits, light.result.trackLimits);
  assert.ok(
    limited.minutes > light.minutes && limited.result.samples.every((s) => s.speedKmh <= 60.01),
  );
  assert.ok(estimateJourney(train, line, 0).minutes < light.minutes);
  const express = estimate({ ...train, stops: [train.stops[0], train.stops.at(-1)!] });
  assert.ok(express.technicalSeconds < light.technicalSeconds);
  assert.throws(() => estimate(draft(false, { ...os, wagons: Array(20).fill('Eas:57') })));
});

test('reverse overnight plan preserves notes, tracks, locks and dwell with half-minute passages', () => {
  const train = draft(true, os, '23:57:30');
  train.stops[0].arrival = '';
  train.stops.at(-1)!.departure = '';
  Object.assign(train.stops[1], { notes: 'test', track: '1a' });
  const timed = estimate(train).preview;
  const stops = unfoldStops(timed.stops);
  assert.equal(stops[0].departure, '23:57:30');
  assert.equal(stops.at(-1)?.station, 'Nadezdovo');
  assert.ok(stops.at(-1)!.arrivalMinute > 1440);
  assert.equal(stops[1].notes, 'test');
  assert.equal(stops[1].track, '1a');
  for (const stop of stops.slice(1, -1))
    assert.equal(stop.departureMinute - stop.arrivalMinute, stop.kind === 'pass' ? 0 : 1);
  train.stops[1].lockArrival = true;
  assert.throws(() => estimate(train), /Uzamknut/);
});

test('a saved and reloaded daily plan keeps its estimate, with stale inputs flagged and manual trains unaffected', () => {
  const train = estimate(draft()).preview;
  const [loaded] = importGvd(exportGvd([dailyTimetable(train)]));
  assert.equal(loaded.planning?.mode, 'estimated');
  assert.equal(loaded.planning?.daily, true);
  assert.deepEqual(loaded.planning?.consist, os);
  assert.deepEqual(validateGvdPlan(loaded, [], [line]).warnings, []);
  assert.ok(
    validateGvdPlan({ ...loaded, maxSpeed: 60 }, [], [line]).warnings.some((w) =>
      w.message.includes('Prepočítajte'),
    ),
  );
  const manual = dailyTimetable({ ...train, planning: undefined });
  assert.equal(manual.planning?.consist, undefined);
  assert.equal(manual.planning?.mode, 'manual');
  assert.deepEqual(manual.stops, loaded.stops);
  assert.equal(withConsist(train, os, 100).planning?.calculationFingerprint, undefined);
});
