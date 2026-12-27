import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyMeasuredRoute, dailyTimetable } from '../gvd-simple';
import { exportGvd, importGvd } from '../gvd-tools';
import { validateGvdPlan } from '../gvd-validation';
import { railwayLineSchema } from '../lines';
import {
  isSplineLine,
  kolarovoLineId,
  splineLine,
  splineLineId,
  splinePlace,
  splineProfileFor,
  splineSections,
  splineSpan,
  throughLineId,
  usesConnector,
  withSplineLine,
} from '../spline-line';
import { estimateJourney, splinePattern, withConsist } from '../spline-planning';

const all = withSplineLine(splinePlace, []);
const full = splineLine(91, throughLineId);
const east = splineLine(91, kolarovoLineId);

test('the three built-in profiles share one Nadeždovo and exclude future branches', () => {
  assert.equal(all.length, 3);
  assert.ok(all.every((l) => isSplineLine(railwayLineSchema.parse(l).id)));
  assert.equal(withSplineLine(splinePlace, all), all);
  assert.deepEqual(withSplineLine(splinePlace, [splineLine()]), all);
  assert.deepEqual(withSplineLine('42', []), []);
  assert.deepEqual(full.stations, [...splineLine().stations.reverse(), ...east.stations.slice(1)]);
  assert.equal(new Set(full.stations).size, 15);
  assert.equal(full.sections?.length, 28);
  assert.deepEqual(east.stations, [
    'Nadezdovo',
    'Chym',
    'vadan',
    'Vesele',
    'mytna',
    'stefanovo',
    'Kolarovo',
  ]);
  assert.deepEqual(splineSpan('Veselé', 'odb. Chým'), ['Vesele', 'vadan', 'Chym']);
  assert.deepEqual(splineSpan('Nadeždovo', 'Nadezdovo'), []);
  assert.deepEqual(splineSpan('Chym', 'Streženice'), []);
  assert.equal(splineProfileFor(['Klenov', 'Veselé']), undefined);
  assert.equal(splineProfileFor(['Teriakovce', 'Nadeždovo']), splineLineId);
  assert.equal(splineProfileFor(['Vadaň z', 'Štefanovo z']), kolarovoLineId);
  assert.equal(splineProfileFor(['Rančiská', 'Kolárovo']), throughLineId);
  assert.throws(() => splineSections(['Nadezdovo', 'Veselé'], 91, splineLineId));
});

test('all directed endpoint pairs work for freight, including junctions and block posts', () => {
  let pairs = 0;
  for (const from of full.stations)
    for (const to of full.stations) {
      if (from === to) continue;
      const path = splineSpan(from, to);
      assert.deepEqual(splineSpan(to, from), [...path].reverse());
      const profile = all.find((l) => l.id === splineProfileFor(path))!;
      const stops = splinePattern({ ...profile, stations: path }, false, '23:57:30', 1.5, path);
      assert.equal(stops[0].kind, 'stop');
      assert.equal(stops.at(-1)?.kind, 'stop');
      assert.ok(stops.slice(1, -1).every((s) => s.kind === 'pass'));
      const draft = withConsist(
        { trainType: 'Mn', trainNumber: '80112', maxSpeed: 80, trainLength: 100, stops },
        { locomotive: '753.256', wagons: ['Eas', 'Eas:57'], connection: 91 },
        80,
      );
      const journey = estimateJourney(draft, profile, 5);
      assert.equal(journey.preview.stops[0].station, from);
      assert.equal(journey.preview.stops.at(-1)?.station, to);
      assert.equal(journey.result.legs.length, path.length - 1);
      assert.ok(journey.minutes > 0 && Number.isInteger(journey.minutes * 2));
      assert.equal(
        usesConnector([from, to]),
        path.includes('solinky') && path.includes('Nadezdovo'),
      );
      pairs++;
    }
  assert.equal(pairs, 210);
});

test('full and partial journeys retain the physical distances, Chým turnout and posted speeds', () => {
  const length = (route: string[], connection: 91 | 92) =>
    Number(
      splineSections(route, connection)
        .flatMap((s) => s.segments)
        .reduce((sum, v) => sum + v.lengthM, 0)
        .toFixed(2),
    );
  for (const track of [91, 92] as const) {
    assert.equal(length(['Nadeždovo', 'Kolárovo'], track), 11571.93);
    assert.equal(length([...east.stations].reverse(), track), 11571.93);
    assert.equal(length(['Teriakovce', 'Kolárovo'], track), track === 91 ? 26024.53 : 25736.73);
    assert.equal(length([...full.stations].reverse(), track), length(full.stations, track));
  }
  const input = {
    trainType: 'Pn' as const,
    trainNumber: '53022',
    maxSpeed: 80,
    trainLength: 100,
    stops: [],
  };
  const manual = applyMeasuredRoute(input, east, '23:59:30');
  assert.ok(manual.stops.slice(1, -1).every((s) => s.kind === 'pass'));
  const draft = withConsist(
    {
      ...manual,
      stops: splinePattern(east, false, '23:59:30', 1.5, ['vadan', 'mytna', 'stefanovo']),
    },
    { locomotive: '750', wagons: ['Eas', 'Eas:57'], connection: 91 },
    80,
  );
  const journey = estimateJourney(draft, east, 5);
  assert.deepEqual(
    journey.result.trackLimits.map((x) => x.speedKmh),
    [80, 100, 40, 100, 50, 70, 80],
  );
  const v = journey.preview.stops[3];
  assert.equal(v.kind, 'stop');
  assert.notEqual(v.departure, v.arrival);
  const [saved] = importGvd(exportGvd([dailyTimetable(journey.preview)]));
  assert.equal(saved.planning?.lineId, east.id);
  assert.deepEqual(validateGvdPlan(saved, [], all).warnings, []);
});
