import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { PassengerBoardRow } from '../../roblox/passenger-boards';
import {
  applyBoardOverrides,
  boardRows,
  dailyBoardControl,
  type BoardControl,
  type BoardGroup,
} from '../passenger-board-control';

const row = (id: string, extra: Partial<PassengerBoardRow> = {}): PassengerBoardRow => ({
  id,
  number: id,
  category: 'Os',
  time: '12:00',
  expectedMinute: 720,
  destination: 'Žilina',
  via: [],
  track: '1',
  delay: 0,
  atStation: false,
  cancelled: false,
  ...extra,
});
const station = {
  stationId: 'test',
  name: 'Test',
  arrivals: [],
  departures: [
    row('a'),
    row('b', { atStation: true }),
    row('c', { track: '2' }),
    row('d', { cancelled: true }),
  ],
};
const group: BoardGroup = { key: 'departures', mode: 'departures', track: '', capacity: 2 };
const manual: BoardControl = {
  groupKey: group.key,
  mode: 'manual',
  selected: ['b', 'a'],
  hidden: [],
  revision: 1,
};
test('manual selection preserves order and receives fresh operational data', () => {
  const changed = { ...station, departures: station.departures.map((r) => ({ ...r, delay: 15 })) };
  assert.deepEqual(
    boardRows(changed, group, manual).map((r) => [r.id, r.delay]),
    [
      ['b', 15],
      ['a', 15],
    ],
  );
  assert.deepEqual(boardRows(station, group, { ...manual, selected: [] }), []);
  assert.deepEqual(boardRows({ ...station, departures: [] }, group, manual), []);
});
test('adjusted selection pins selected rows, hides others and fills capacity', () => {
  assert.deepEqual(
    boardRows(station, group, { ...manual, mode: 'adjusted', selected: ['c'], hidden: ['a'] }).map(
      (r) => r.id,
    ),
    ['c', 'b'],
  );
  assert.deepEqual(
    boardRows(station, group).map((r) => r.id),
    ['a', 'b'],
  );
});
test('platform automatic policy and manual eligibility retain track and cancellation checks', () => {
  const platform: BoardGroup = { key: 'platform:1', mode: 'platform', track: '1', capacity: 1 };
  assert.deepEqual(
    boardRows(station, platform).map((r) => r.id),
    ['b'],
  );
  assert.deepEqual(
    boardRows(
      { ...station, departures: station.departures.map((row) => ({ ...row, atStation: false })) },
      platform,
    ).map((row) => row.id),
    ['a'],
  );
  assert.deepEqual(
    boardRows(station, platform, { ...manual, selected: ['a'] }).map((r) => r.id),
    ['a'],
  );
  assert.deepEqual(boardRows(station, platform, { ...manual, selected: ['d', 'c'] }), []);
});
test('daily controls expire without losing their concurrency revision', () => {
  assert.equal(
    dailyBoardControl({ ...manual, operatingDate: '2026-12-01' }, '2026-12-02').mode,
    'automatic',
  );
  assert.equal(
    dailyBoardControl({ ...manual, operatingDate: '2026-12-01' }, '2026-12-02').revision,
    1,
  );
  assert.equal(
    dailyBoardControl({ ...manual, operatingDate: '2026-12-02' }, '2026-12-02').mode,
    'manual',
  );
});
test('field locks affect only the chosen movement, expire daily and leave canonical rows intact', () => {
  const overrides = {
    revision: 1,
    operatingDate: '2026-12-02',
    entries: [{ rowId: 'a', track: '9', delay: 20 }],
  };
  const result = applyBoardOverrides(station, overrides, '2026-12-02');
  assert.equal(result.departures.find((r) => r.id === 'a')?.track, '9');
  assert.equal(result.departures.find((r) => r.id === 'a')?.expectedMinute, 740);
  assert.equal(result.departures.find((r) => r.id === 'b')?.track, '1');
  assert.equal(station.departures[0].track, '1');
  assert.equal(applyBoardOverrides(station, overrides, '2026-12-03'), station);
});
test('station-wide removal suppresses both sides of one visit while preserving cancellation and another visit', () => {
  const station = {
    stationId: 'test',
    name: 'Test',
    arrivals: [row('train:0:arrivals')],
    departures: [row('train:0:departures'), row('train:1:departures')],
  };
  const overrides = {
    revision: 1,
    operatingDate: '2026-12-02',
    entries: [{ rowId: 'train:0:departures', track: null, delay: null, hidden: true }],
  };
  const result = applyBoardOverrides(station, overrides, '2026-12-02');
  assert.equal(result.arrivals.length, 0);
  assert.deepEqual(
    result.departures.map((row) => row.id),
    ['train:1:departures'],
  );
  assert.equal(applyBoardOverrides(station, overrides, '2026-12-02', true).arrivals.length, 1);
});
