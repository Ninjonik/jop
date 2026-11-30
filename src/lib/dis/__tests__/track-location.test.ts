import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  deserializeStationLayout,
  serializeStationLayout,
  sessionDocumentSchema,
} from '../../station/domain';
import type { StationLayout } from '../../station/layout';
import { physicalVehicleTrackLocation } from '../../station/track-location';

const sensorId = '00000000-0000-4000-8000-000000000001';
function session(...sections: [string, string, boolean?][]) {
  return sessionDocumentSchema.parse({
    _id: 'tracks',
    status: 'active',
    mockMode: true,
    createdAt: '2026-11-20T12:00:00Z',
    updatedAt: '2026-11-20T12:00:00Z',
    interpreter: { kind: 'mock' },
    topology: { lineblockLinks: {} },
    runtime: {
      trains: {},
      lineblocks: {},
      physicalOccupations: Object.fromEntries(
        sections.map(([stationId, pieceId, occupied = true], index) => [
          String(index),
          {
            stationId,
            pieceId,
            occupied,
            traversalState: 'occupied',
            eventId: String(index),
            observedAt: '2026-11-20T12:00:00Z',
            vehicles: [{ sensorId, distanceToFront: index }],
          },
        ]),
      ),
    },
  });
}
const stations = [
  {
    stationId: 'a',
    pieces: [
      { pieceId: 'one', trackLabel: '1a' },
      { pieceId: 'two', trackLabel: '1a' },
      { pieceId: 'three', trackLabel: '2' },
      { pieceId: 'legacy' },
    ],
  },
];
const locate = (...sections: [string, string, boolean?][]) =>
  physicalVehicleTrackLocation(session(...sections), sensorId, stations);

test('one labelled track resolves over multiple occupied tiles', () => {
  assert.deepEqual(locate(['a', 'one'], ['a', 'two']), { stationId: 'a', trackLabel: '1a' });
  assert.deepEqual(locate(['a', 'one'], ['a', 'three', false]), {
    stationId: 'a',
    trackLabel: '1a',
  });
});
test('conflicting, missing and legacy labels preserve the station but leave track unknown', () => {
  for (const pieceId of ['three', 'legacy', 'missing'])
    assert.deepEqual(locate(['a', 'one'], ['a', pieceId]), { stationId: 'a', trackLabel: null });
  assert.deepEqual(locate(['a', 'legacy']), { stationId: 'a', trackLabel: null });
});
test('multiple boards, internal sections and missing reports never guess location', () => {
  for (const sections of [
    [],
    [['inter', 'one']],
    [
      ['a', 'one'],
      ['inter', 'two'],
    ],
    [
      ['a', 'one'],
      ['b', 'two'],
    ],
  ] as [string, string][][])
    assert.deepEqual(locate(...sections), { stationId: null, trackLabel: null });
});
test('optional labels survive serialization and legacy pieces remain valid', () => {
  const layout: StationLayout = {
    width: 1,
    height: 1,
    map: [['one.0']],
    connections: {},
    pieces: {
      one: { type: 'filler', rotation: 0, mirrored: false, state: { groups: {}, texts: {} } },
    },
  };
  assert.equal(
    deserializeStationLayout(serializeStationLayout(layout)).pieces.one.trackLabel,
    undefined,
  );
  layout.pieces.one.trackLabel = '12a';
  assert.equal(
    deserializeStationLayout(serializeStationLayout(layout)).pieces.one.trackLabel,
    '12a',
  );
  layout.pieces.one.trackLabel = '123456';
  assert.throws(() => serializeStationLayout(layout));
});
