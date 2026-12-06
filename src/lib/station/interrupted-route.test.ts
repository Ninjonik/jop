import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ActiveTrainRoute } from './domain';
import { assessRouteEntry, type RouteTrainIdentity } from './interrupted-route';

const physical = (id: string, trainKey?: string): RouteTrainIdentity => ({
  kind: 'physical',
  id,
  trainKey,
});
function route() {
  return {
    path: ['a', 'b', 'c', 'd', 'e'].map((pieceId) => ({ pieceId, occupationState: 'reserved' })),
    reservedOccupations: ['a', 'b', 'c', 'd', 'e'].map((pieceId) => ({ pieceId })),
  } as ActiveTrainRoute;
}
test('accepted train continues despite gaps, tail re-entry, out-of-order reports and signal danger', () => {
  const active = route();
  const train = [physical('engine', 'train-1')];
  assert.equal(assessRouteEntry(active, 'a', train, true), 'accepted');
  for (const pieceId of ['d', 'b', 'c', 'a', 'e', 'c']) {
    assert.equal(assessRouteEntry(active, pieceId, train, false), 'continuation');
  }
  assert.equal(assessRouteEntry(active, 'c', [physical('engine')], false), 'continuation');
});
test('a different positively identified train intrudes even without a reservation gap', () => {
  const active = route();
  assessRouteEntry(active, 'a', [physical('one', 'train-1')], true);
  assert.equal(assessRouteEntry(active, 'c', [physical('two', 'train-2')], false), 'intrusion');
});
test('unidentified, unestablished and mixed reports do not cancel or claim the route', () => {
  const active = route();
  assert.equal(assessRouteEntry(active, 'c', [physical('one', 'train-1')], true), 'uncertain');
  assert.equal(active.entryTrain, undefined);
  assert.equal(assessRouteEntry(active, 'a', [], true), 'uncertain');
  assert.equal(assessRouteEntry(active, 'a', [physical('one')], false), 'uncertain');
  assessRouteEntry(active, 'a', [physical('one', 'train-1')], true);
  assert.equal(assessRouteEntry(active, 'c', [physical('two')], false), 'uncertain');
  assert.equal(
    assessRouteEntry(active, 'c', [physical('one', 'train-1'), physical('two', 'train-2')], false),
    'uncertain',
  );
});
test('multiple registered locomotives on the same train are continuation', () => {
  const active = route();
  assessRouteEntry(active, 'a', [physical('one', 'train-1')], true);
  assert.equal(assessRouteEntry(active, 'c', [physical('two', 'train-1')], false), 'continuation');
  assert.equal(
    assessRouteEntry(active, 'c', [physical('one', 'train-1'), physical('two', 'train-1')], false),
    'continuation',
  );
});
test('mock identities, persisted entry and released sections', () => {
  const active = route();
  assessRouteEntry(active, 'a', [{ kind: 'mock', id: 'one' }], true);
  const reloaded = structuredClone(active);
  assert.equal(
    assessRouteEntry(reloaded, 'c', [{ kind: 'mock', id: 'one' }], false),
    'continuation',
  );
  assert.equal(assessRouteEntry(reloaded, 'c', [{ kind: 'mock', id: 'two' }], false), 'intrusion');
  reloaded.reservedOccupations = reloaded.reservedOccupations.filter(
    (entry) => entry.pieceId !== 'c',
  );
  assert.equal(assessRouteEntry(reloaded, 'c', [{ kind: 'mock', id: 'two' }], false), 'unrelated');
});
