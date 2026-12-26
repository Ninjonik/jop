import { arrangePanels, landing, panelBounds } from '@/app/components/runtime/relayLayout';
import assert from 'node:assert/strict';
import test from 'node:test';

const sizes = {
  Nadezdovo: { width: 63, height: 17 },
  Kolarovo: { width: 37, height: 18 },
  Vesele: { width: 26, height: 10 },
};
const ids = Object.keys(sizes);

test('the two Nadeždovo faces form one group beside the next station', () => {
  const [nd, ko, ve] = arrangePanels(ids, sizes, {});
  assert.ok(ko.x > nd.x + nd.width);
  assert.ok(ve.x > ko.x + ko.width);
  assert.equal(ko.y + ko.height / 2, nd.y + nd.height / 2);
  assert.deepEqual(panelBounds([nd, ko, ve]), { x: 0, y: -9, width: 129, height: 18 });
});

test('restore negative positions, append a claim and preserve the remaining positions on release', () => {
  const saved = { Nadezdovo: { x: -7.25, y: 13.5 }, Kolarovo: { x: 1.75, y: -14 } };
  const [nd, ko, ve] = arrangePanels(ids, sizes, saved);
  assert.equal(nd.x, -7.25);
  assert.equal(ko.y, -14);
  assert.ok(ve.x > nd.x + nd.width);
  assert.deepEqual(arrangePanels(['Kolarovo'], sizes, saved), [ko]);
  assert.deepEqual(landing(nd, [ko, ve]), saved.Nadezdovo);
});

test('a drop on top of a route control resolves to the nearest free edge', () => {
  const [nd, ko] = arrangePanels(ids, sizes, {});
  const drop = landing({ ...ko, x: nd.x + nd.width - 1 }, [nd]);
  assert.deepEqual(drop, { x: ko.x, y: ko.y });
  const above = landing({ ...ko, x: 1, y: nd.y - ko.height + 1 }, [nd]);
  assert.ok(above.y + ko.height < nd.y);
  assert.equal(above.x, 1);
});

test('ignore malformed or overlapping saved positions and wait for measured station sizes', () => {
  const [nd, ko, ve] = arrangePanels([...ids, 'loading'], sizes, {
    Nadezdovo: { x: 0, y: 0 },
    Kolarovo: { x: 4, y: 3 },
    Vesele: { x: Infinity, y: 0 },
  });
  assert.equal(nd.x, 0);
  assert.ok(ko.x > nd.x + nd.width);
  assert.ok(ve.x > ko.x + ko.width);
  assert.deepEqual(arrangePanels(['loading'], sizes, {}), []);
});
