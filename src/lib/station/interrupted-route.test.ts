import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ActiveTrainRoute } from './domain';
import { isRouteInterrupted } from './interrupted-route';

const route = {
  path: ['a', 'b', 'c', 'd', 'e'].map((pieceId) => ({ pieceId })),
  reservedOccupations: ['a', 'b', 'c', 'd', 'e'].map((pieceId) => ({ pieceId })),
} as ActiveTrainRoute;

test('an interior occupation splits free reservations', () => {
  assert.equal(isRouteInterrupted(route, 'c', new Set(['c'])), true);
  assert.equal(isRouteInterrupted(route, 'd', new Set(['c', 'd'])), true);
});
test('normal entry and contiguous progress do not interrupt a route', () => {
  assert.equal(isRouteInterrupted(route, 'a', new Set(['a'])), false);
  assert.equal(isRouteInterrupted(route, 'c', new Set(['a', 'b', 'c'])), false);
  const released = { ...route, reservedOccupations: route.reservedOccupations.slice(2) };
  assert.equal(isRouteInterrupted(released, 'c', new Set(['c'])), false);
});
test('terminal, unrelated, and already released occupation do not cut reservations', () => {
  assert.equal(isRouteInterrupted(route, 'e', new Set(['e'])), false);
  assert.equal(isRouteInterrupted(route, 'other', new Set(['other'])), false);
  const released = {
    ...route,
    reservedOccupations: route.reservedOccupations.filter((r) => r.pieceId !== 'c'),
  };
  assert.equal(isRouteInterrupted(released, 'c', new Set(['c'])), false);
});
