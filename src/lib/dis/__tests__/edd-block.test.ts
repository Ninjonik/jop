import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { SessionDocument, StationDocument } from '../../station/domain';
import type { EddEntry } from '../edd';
import { blockMethod, projectBlockClearances, type BlockClearance } from '../edd-block';
const session = {
  topology: {
    lineblockLinks: {
      link: {
        id: 'link',
        a: { stationId: 'a', pieceId: 'block' },
        b: { stationId: 'b', pieceId: 'block' },
      },
    },
  },
} as unknown as SessionDocument;
const board = (stationId: string, type: string) =>
  ({ stationId, layout: { pieces: { block: { type } } } }) as unknown as StationDocument;
test('linked RPB and both AH variants use equipment, no link uses telephone documentation', () => {
  assert.equal(blockMethod(session, [board('a', 'lineblock')], 'a', 'b'), 'rpb');
  for (const type of ['lineblockAhNoSig', 'lineblockAhSig'])
    assert.equal(blockMethod(session, [board('a', type)], 'a', 'b'), 'ah');
  assert.equal(blockMethod(session, [], 'a', 'b'), 'unknown');
  assert.equal(blockMethod(session, [], 'a', 'c'), 'telephone');
  assert.equal(
    blockMethod(session, [board('a', 'lineblock'), board('b', 'lineblockAhSig')], 'a', 'b'),
    'unknown',
  );
});
const record = (stationId: string, id = stationId) =>
  ({
    $id: id,
    stationId,
    trainNumber: '3150',
    timetableId: 't1',
    journal: {},
    neighbourStations: stationId === 'a' ? { departure: 'b' } : { arrival: 'a' },
  }) as EddEntry;
const event: BlockClearance = {
  id: 'event',
  linkId: 'link',
  trainNumber: '3150',
  timetableId: 't1',
  fromStation: 'a',
  toStation: 'b',
  enteredAt: '2026-12-02T09:00:00Z',
  at: '2026-12-02T09:10:00Z',
  date: '2026-12-02',
  time: '10:10',
  method: 'rpb',
};
test('completed equipment release projects paired clearance times, never acceptance or movement', () => {
  const [a, b] = projectBlockClearances([record('a'), record('b')], [event], event.date);
  assert.equal(a.journal?.departure?.clearanceAt?.value, '10:10');
  assert.equal(b.journal?.arrival?.clearanceAt?.source, 'block:event');
  assert.equal(a.journal?.departure?.acceptedAt, undefined);
  assert.equal(b.actualArrival, undefined);
  assert.deepEqual(projectBlockClearances([a, b], [event], event.date), [a, b]);
});
test('equipment reports never attach to another day, timetable or ambiguous repeat visit', () => {
  assert.deepEqual(projectBlockClearances([record('a')], [event], '2026-12-03')[0].journal, {});
  assert.deepEqual(
    projectBlockClearances([{ ...record('a'), timetableId: 'other' }], [event], event.date)[0]
      .journal,
    {},
  );
  for (const r of projectBlockClearances([record('a'), record('a', 'second')], [event], event.date))
    assert.deepEqual(r.journal, {});
});
test('unknown radio identity creates no train-specific report and legacy events need a unique match', () => {
  assert.deepEqual(
    projectBlockClearances(
      [record('a'), record('b')],
      [{ ...event, trainNumber: null }],
      event.date,
    ),
    [record('a'), record('b')],
  );
  const noId = { ...event, timetableId: null };
  assert.equal(
    projectBlockClearances([record('a')], [noId], event.date)[0].journal?.departure?.clearanceAt
      ?.value,
    '10:10',
  );
  const wrongNeighbour = { ...record('a'), neighbourStations: { departure: 'c' } };
  assert.deepEqual(projectBlockClearances([wrongNeighbour], [event], event.date)[0].journal, {});
});
