import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseCompactClock } from '../clock';
import { dailyTimetable } from '../gvd-simple';
import {
  editTime,
  pasteCells,
  setDwells,
  shiftFromStop,
  stepTime,
  toggleClock,
} from '../gvd-time-edits';
import { duplicateWorking, exportGvd, importGvd } from '../gvd-tools';
import { splineLine } from '../spline-line';
import { estimateJourney, withConsist } from '../spline-planning';
import {
  changeStopTime,
  dragTimetablePoint,
  timeLocked,
  unfoldStops,
  type TimetableInput,
} from '../timetable';

function sample(): TimetableInput {
  return {
    trainNumber: '1234',
    trainType: 'Os',
    trainLength: 100,
    maxSpeed: 100,
    stops: [
      { station: 'Nadezdovo', arrival: '23:55', departure: '23:55', track: '1' },
      { station: 'solinky', arrival: '23:58', departure: '23:58', track: '', kind: 'pass' },
      { station: 'povina', arrival: '23:59:30', departure: '00:00:30', track: '' },
      { station: 'Ranciska', arrival: '00:04', departure: '00:06', track: '2' },
      { station: 'Teriakovce', arrival: '00:18', departure: '00:18', track: '1' },
    ],
  };
}
test('half minutes work in railway shorthand, compact and full clocks', () => {
  for (const time of [
    '083030',
    '83030',
    '8:30:30',
    '08:30:30',
    '830⁵',
    '08:30⁵',
    '830,5',
    '8.30.5',
  ])
    assert.equal(parseCompactClock(time), '08:30:30', time);
  for (const time of ['830', '8.30', '083000']) assert.equal(parseCompactClock(time), '08:30');
  assert.throws(() => editTime(sample(), 1, 'arrival', '08:11:12', true));
  assert.throws(() => editTime(sample(), 2, 'dwell', '1.25', true));
  assert.throws(() => editTime(sample(), 2, 'dwell', '-0.5', true));
});

test('linked dwell changes move later events up to a fixed departure, including after midnight', () => {
  const locked = toggleClock(sample(), 3, 'departure');
  for (const value of ['1,5', '1.5', '1⁵']) {
    const next = editTime(locked, 2, 'dwell', value, true);
    assert.deepEqual(
      next.stops.map((s) => s.departure),
      ['23:55', '23:58', '00:01', '00:06', '00:18'],
    );
    assert.equal(next.stops[3].arrival, '00:04:30');
    assert.equal(unfoldStops(next.stops)[2].dwell, 1.5);
    assert.deepEqual(stepTime(locked, 2, 'departure', 0.5, true), next);
  }
  assert.equal(locked.stops[2].departure, '00:00:30');
  assert.throws(() => editTime(locked, 2, 'dwell', '4', true), /uzamknutý/);
  assert.throws(() => editTime(locked, 3, 'departure', '00:07', true));
  assert.equal(changeStopTime(locked, 3, 'departure', '00:07'), locked);
  assert.equal(editTime(locked, 2, 'dwell', '1.5', false).stops[3].arrival, '00:04');
});

test('manual entry, toolbar shift and graph use the same event bounds at pinned pass points', () => {
  const locked = toggleClock(sample(), 1, 'arrival');
  assert.ok(timeLocked(locked, 1, 'departure'));
  const moved = shiftFromStop(locked, 0, 0.5);
  assert.equal(moved.stops[0].departure, '23:55:30');
  assert.equal(moved.stops[0].arrival, '23:55:30');
  assert.deepEqual(moved.stops.slice(1), locked.stops.slice(1));
  assert.deepEqual(dragTimetablePoint(locked, 0, 'arrival', 0.5, true).updated, moved);
  assert.equal(dragTimetablePoint(locked, 0, 'departure', 15, true).delta, 3);
  assert.equal(dragTimetablePoint(locked, 1, 'departure', 1, false).delta, 0);
  assert.throws(() => shiftFromStop(locked, 0, 4));
  const free = toggleClock(locked, 1, 'arrival');
  const shifted = editTime(free, 1, 'arrival', '000030', true);
  assert.equal(shifted.stops[1].departure, '00:00:30');
  assert.equal(shifted.stops[4].arrival, '00:20:30');
  assert.equal(shifted.stops[4].departure, '00:20:30');
  assert.equal(editTime(free, 2, 'arrival', '2359', false).stops[2].departure, '00:00:30');
});

test('batch dwell keeps all running times and leaves terminals and passing points paired', () => {
  const train = sample();
  const next = setDwells(train, 0, 1.5);
  const runs = (t: TimetableInput) =>
    unfoldStops(t.stops)
      .slice(1)
      .map((s, i) => s.arrivalMinute - unfoldStops(t.stops)[i].departureMinute);
  assert.deepEqual(runs(next), runs(train));
  assert.deepEqual(
    unfoldStops(next.stops).map((s) => s.dwell),
    [0, 0, 1.5, 1.5, 0],
  );
  assert.equal(setDwells(toggleClock(train, 3, 'departure'), 2, 1.5).stops[3].departure, '00:06');
  assert.throws(() => setDwells(train, 1, 0.25));
});

test('paste, daily reload, copies and return trips retain editable half minutes without moving pinned events', () => {
  const train = toggleClock(sample(), 3, 'departure');
  const pasted = pasteCells(train, 2, 'arrival', '2359\t000030\t12\n0004\t0007\t4');
  assert.equal(pasted.stops[3].departure, '00:06');
  assert.equal(pasted.stops[3].track, '4');
  assert.equal(pasted.stops[2].track, '12');
  assert.equal(pasted.stops[2].departure, '00:00:30');
  assert.throws(() => pasteCells(train, 1, 'arrival', 'abcd\t0001'));
  const [restored] = importGvd(exportGvd([dailyTimetable(pasted)]));
  assert.ok(restored.stops[3].lockDeparture);
  const copy = duplicateWorking(restored, '1235', 30.5);
  assert.equal(copy.stops[0].arrival, '00:25:30');
  assert.equal(copy.stops[3].departure, '00:36:30');
  const back = duplicateWorking(restored, '1236', 60.5, true);
  assert.equal(back.stops[0].station, 'Teriakovce');
  assert.equal(back.stops[0].departure, '00:55:30');
  assert.equal(restored.stops[0].departure, '23:55');
});

test('Spline recalculation respects feasible pins and rejects an impossible pass before applying', () => {
  const line = splineLine();
  const input = withConsist(
    sample(),
    { locomotive: '750', wagons: ['B', 'B', 'B'], connection: 91 },
    100,
  );
  const timed = estimateJourney(input, line, 5).preview;
  const fixed = toggleClock(toggleClock(timed, 1, 'arrival'), 3, 'departure');
  const fresh = estimateJourney(fixed, line, 5).preview;
  assert.deepEqual(fresh.stops, fixed.stops);
  assert.equal(fresh.stops[3].departure, fixed.stops[3].departure);
  assert.equal(fresh.stops[1].departure, fixed.stops[1].arrival);
  assert.throws(() => estimateJourney({ ...fixed, maxSpeed: 20 }, line, 5), /Uzamknut/);
  const delayed = toggleClock(timed, 1, 'arrival');
  Object.assign(delayed.stops[1], { arrival: '23:58:30', departure: '23:58:30' });
  const later = estimateJourney(delayed, line, 5).preview;
  assert.equal(later.stops[1].departure, '23:58:30');
  assert.equal(later.stops[2].arrival, '00:00:30');
});
