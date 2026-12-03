import { stateGroups, tiles } from '@/app/data/tiles';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  createInitialStationLayout,
  getPieceAnchor as originalAnchor,
  getPieceCells as originalCells,
  placePieceAt,
  type StationLayout,
} from '../layout';
import {
  getPieceAnchor,
  getPieceCells,
  indexRouteGeometry,
  invalidateRuntimeRouteGeometry,
  staticRouteGeometry,
} from '../route-geometry';

function fixture() {
  const layout = createInitialStationLayout(5, 2, tiles, stateGroups);
  const pieceId = placePieceAt(layout, 'track', 1, 0, tiles, stateGroups);
  return { layout, pieceId };
}

test('runtime geometry survives snapshots and visual changes but retains fresh piece state', () => {
  const { layout, pieceId } = fixture();
  const key = JSON.stringify(['cache-test', 'one']);
  const first = indexRouteGeometry(layout, key, tiles);
  const sentinel = staticRouteGeometry(first, 'test', () => ({}));
  const changed = structuredClone(layout);
  changed.pieces[pieceId].state.groups.occupation.state = 'occupied';
  const next = indexRouteGeometry(changed, key, tiles);
  assert.equal(
    staticRouteGeometry(next, 'test', () => ({})),
    sentinel,
  );
  assert.equal(next.pieces[pieceId].state.groups.occupation.state, 'occupied');
  assert.deepEqual(getPieceAnchor(next, pieceId), { x: 1, y: 0 });
  assert.deepEqual(getPieceCells(next, pieceId), [[1, 0]]);
  assert.notEqual(
    staticRouteGeometry(
      indexRouteGeometry(layout, JSON.stringify(['cache-test', 'two']), tiles),
      'test',
      () => ({}),
    ),
    sentinel,
  );
  invalidateRuntimeRouteGeometry('cache-test');
  assert.notEqual(
    staticRouteGeometry(indexRouteGeometry(layout, key, tiles), 'test', () => ({})),
    sentinel,
  );
});

test('geometry invalidates for every structural input and tile catalogue replacement', () => {
  const { layout, pieceId } = fixture();
  const changes = [
    (changed: typeof layout) => {
      changed.width++;
    },
    (changed: typeof layout) => {
      changed.height++;
    },
    (changed: typeof layout) => {
      [changed.map[0][1], changed.map[0][2]] = [changed.map[0][2], changed.map[0][1]];
    },
    (changed: typeof layout) => {
      changed.pieces[pieceId].rotation = 180;
    },
    (changed: typeof layout) => {
      changed.pieces[pieceId].mirrored = true;
    },
    (changed: typeof layout) => {
      changed.pieces[pieceId].type = 'trackNoOcp';
    },
    (changed: typeof layout) => {
      changed.connections['test'] = pieceId;
    },
  ];
  for (const change of changes) {
    const key = JSON.stringify(['structural-test', 'one']);
    const first = indexRouteGeometry(layout, key, tiles);
    const sentinel = staticRouteGeometry(first, 'test', () => ({}));
    const changed = structuredClone(layout);
    change(changed);
    assert.notEqual(
      staticRouteGeometry(indexRouteGeometry(changed, key, tiles), 'test', () => ({})),
      sentinel,
    );
    assert.equal(
      staticRouteGeometry(first, 'test', () => ({})),
      sentinel,
      'an in-flight search keeps its own geometry',
    );
  }
  const key = JSON.stringify(['structural-test', 'one']);
  const sentinel = staticRouteGeometry(indexRouteGeometry(layout, key, tiles), 'test', () => ({}));
  assert.notEqual(
    staticRouteGeometry(indexRouteGeometry(layout, key, { ...tiles }), 'test', () => ({})),
    sentinel,
  );
});

test('editor geometry is fresh even when the same layout object is mutated', () => {
  const { layout, pieceId } = fixture();
  const first = indexRouteGeometry(layout);
  const sentinel = staticRouteGeometry(first, 'test', () => ({}));
  [layout.map[0][1], layout.map[0][2]] = [layout.map[0][2], layout.map[0][1]];
  const next = indexRouteGeometry(layout);
  assert.deepEqual(getPieceAnchor(next, pieceId), { x: 2, y: 0 });
  assert.notEqual(
    staticRouteGeometry(next, 'test', () => ({})),
    sentinel,
  );
});

test('search geometry matches layout traversal and rebuilds for edited maps', () => {
  const layout: StationLayout = {
    width: 3,
    height: 2,
    pieces: {},
    connections: {},
    map: [
      ['a.0', 'b.0', 'a.1'],
      ['b.1', 'a.2', 'c.0'],
    ],
  };
  const view = indexRouteGeometry(layout);
  for (const id of ['a', 'b', 'c', 'missing']) {
    assert.deepEqual(getPieceCells(view, id), originalCells(layout, id));
    assert.deepEqual(getPieceAnchor(view, id), originalAnchor(layout, id));
  }
  layout.map[0][0] = 'c.1';
  const edited = indexRouteGeometry(layout);
  assert.deepEqual(getPieceCells(edited, 'c'), originalCells(layout, 'c'));
  assert.deepEqual(getPieceCells(view, 'c'), [[2, 1]]);
});

test('large cached plans use bounded LRU storage and layout changes invalidate them', async () => {
  const { getStaticRoutePlan, setStaticRoutePlan } = await import('../route-geometry');
  const { layout, pieceId } = fixture();
  const key = JSON.stringify(['plan-eviction', 'station']);
  const indexed = indexRouteGeometry(layout, key, tiles);
  for (let i = 0; i < 128; i++) setStaticRoutePlan(indexed, `plan-${i}`, { i });
  assert.deepEqual(getStaticRoutePlan(indexed, 'plan-0'), { i: 0 });
  setStaticRoutePlan(indexed, 'plan-new', { i: 128 });
  assert.equal(getStaticRoutePlan(indexed, 'plan-1'), undefined);
  assert.deepEqual(getStaticRoutePlan(indexed, 'plan-0'), { i: 0 });
  layout.pieces[pieceId].rotation = 180;
  const updated = indexRouteGeometry(layout, key, tiles);
  assert.equal(getStaticRoutePlan(updated, 'plan-0'), undefined);
  assert.deepEqual(
    getStaticRoutePlan(indexed, 'plan-0'),
    { i: 0 },
    'in-flight searches retain their original plans',
  );
});
