import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { RobloxResolvedSignalAspect } from '../domain';
import { getPremainAspect } from '../signal-aspects';

test('the distant announces unrestricted entrance passage even when the entrance warns of a stop ahead', () => {
  for (const aspect of ['caution', 'proceed', 'expect40', 'expect60', 'expect80', 'expect100'] as const) {
    assert.equal(getPremainAspect(aspect), 'proceed', aspect);
  }
});

test('the distant announces the entrance speed rather than the following signal aspect', () => {
  const cases: [RobloxResolvedSignalAspect, RobloxResolvedSignalAspect][] = [
    ['proceed40Caution', 'expect40'],
    ['proceed40Proceed', 'expect40'],
    ['proceed40Expect40', 'expect40'],
    ['proceed40Expect60', 'expect40'],
    ['proceed40Expect80', 'expect40'],
    ['proceed40Expect100', 'expect40'],
    ['proceed60', 'expect60'],
    ['proceed80', 'expect80'],
    ['proceed100', 'expect100'],
  ];
  for (const [entry, distant] of cases) assert.equal(getPremainAspect(entry), distant, entry);
});

test('stop, call-on and missing entrance links retain distant caution', () => {
  for (const aspect of ['danger', 'callOn', null, undefined] as const) {
    assert.equal(getPremainAspect(aspect), 'caution');
  }
});
