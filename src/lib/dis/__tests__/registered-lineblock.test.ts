import type { RegisteredLineblockTransit } from '@/lib/roblox/gsm-r';
import { sessionDocumentSchema, type StationDocument } from '@/lib/station/domain';
import { detectedLineClearance } from '@/lib/station/lineblock-detection';
import { registeredLineblockProgress } from '@/lib/station/registered-lineblock';
import assert from 'node:assert/strict';
import { test } from 'node:test';

const transit: RegisteredLineblockTransit = {
  id: 'crossing',
  linkId: 'link',
  fromStation: 'b',
  toStation: 'a',
  receivingPieceId: 'block',
  trainNumber: '9001',
  timetableId: null,
  enteredAt: '2026-12-04T10:00:00Z',
  arrived: false,
};
const station = {
  stationId: 'a',
  layout: {
    connections: {},
    pieces: {
      platform: { type: 'track', trackLabel: '1', state: { groups: { occupation: {} } } },
      entry: { type: 'entrySignal' },
      throat: { type: 'track' },
    },
  },
} as unknown as StationDocument;
function session(
  ...contacts: {
    pieceId: string;
    distance: number | null;
    stationId?: string;
    sensorId?: string;
    observedAt?: string;
  }[]
) {
  return sessionDocumentSchema.parse({
    _id: 'session',
    status: 'active',
    mockMode: false,
    createdAt: '',
    updatedAt: '',
    interpreter: { kind: 'mock' },
    topology: { lineblockLinks: {} },
    runtime: {
      trains: {},
      lineblocks: {},
      physicalOccupations: Object.fromEntries(
        contacts.map((contact, index) => [
          index,
          {
            stationId: contact.stationId ?? 'a',
            pieceId: contact.pieceId,
            traversalState: null,
            occupied: true,
            eventId: String(index),
            observedAt: contact.observedAt ?? '2026-12-04T10:01:00Z',
            vehicles: [
              {
                sensorId: contact.sensorId ?? '00000000-0000-4000-8000-000000000001',
                distanceToFront: contact.distance,
              },
            ],
          },
        ]),
      ),
    },
  });
}

test('registered arrival uses the measured front on a labelled track while the rear remains at entry', () => {
  const result = registeredLineblockProgress(
    transit,
    '00000000-0000-4000-8000-000000000001',
    session({ pieceId: 'entry', distance: 10 }, { pieceId: 'platform', distance: -10 }),
    station,
  );
  assert.equal(result.arrived, true);
  assert.equal(result.id, transit.id);
  assert.equal(transit.arrived, false);
});
test('unrelated trains, unknown direction, throat tracks and old reports cannot prove arrival', () => {
  for (const current of [
    session({ pieceId: 'platform', distance: 0, sensorId: '00000000-0000-4000-8000-000000000002' }),
    session({ pieceId: 'platform', distance: null }, { pieceId: 'entry', distance: null }),
    session({ pieceId: 'throat', distance: 0 }),
    session({ pieceId: 'platform', distance: 0, observedAt: '2026-12-04T09:00:00Z' }),
    session({ pieceId: 'platform', distance: 0, stationId: 'b' }),
    session({ pieceId: 'entry', distance: -10 }, { pieceId: 'platform', distance: 10 }),
  ])
    assert.equal(
      registeredLineblockProgress(
        transit,
        '00000000-0000-4000-8000-000000000001',
        current,
        station,
      ),
      transit,
    );
});

test('receiving-board aliases do not require a separate arrival detector or track number', () => {
  const junction = structuredClone(station);
  delete junction.layout.pieces.platform.trackLabel;
  junction.layout.pieces.block = {
    type: 'lineblock',
    rotation: 0,
    mirrored: false,
    state: { groups: {}, texts: {} },
    lineblockDetection: { linePieceIds: ['entry'], arrivalPieceIds: ['platform'] },
  };
  junction.layout.pieces.entry.state = {
    groups: { occupation: { state: 'default', variant: 'normal' } },
    texts: {},
  };
  for (const contacts of [
    [
      { pieceId: 'entry', distance: -5 },
      { pieceId: 'platform', distance: -5 },
    ],
    [
      { pieceId: 'platform', distance: -5 },
      { pieceId: 'entry', distance: -5 },
    ],
  ]) {
    const current = session(...contacts);
    assert.equal(
      registeredLineblockProgress(
        transit,
        '00000000-0000-4000-8000-000000000001',
        current,
        junction,
      ).arrived,
      true,
    );
    // Reaching the boundary cannot release an occupied RPB line.
    assert.equal(detectedLineClearance(junction, current, 'block', transit.enteredAt), false);
  }
});

test('junction arrival groups are independent of track names and line clearance', () => {
  const junction = structuredClone(station);
  junction.layout.pieces.throat.state = {
    groups: { occupation: { state: 'default', variant: 'normal' } },
    texts: {},
  };
  junction.layout.pieces.entry.state = {
    groups: { occupation: { state: 'default', variant: 'normal' } },
    texts: {},
  };
  junction.layout.pieces.block = {
    type: 'lineblock',
    rotation: 0,
    mirrored: false,
    state: { groups: {}, texts: {} },
    lineblockDetection: { linePieceIds: ['entry'], arrivalPieceIds: ['throat'] },
  };
  const current = session({ pieceId: 'entry', distance: 10 }, { pieceId: 'throat', distance: -10 });
  const arrived = registeredLineblockProgress(
    transit,
    '00000000-0000-4000-8000-000000000001',
    current,
    junction,
  );
  assert.equal(arrived.arrived, true);
  assert.equal(detectedLineClearance(junction, current, 'block', transit.enteredAt), false);
  for (const report of Object.values(current.runtime.physicalOccupations)) {
    if (report.pieceId === 'entry') report.occupied = false;
  }
  assert.equal(detectedLineClearance(junction, current, 'block', transit.enteredAt), true);
  // Missing reports and obsolete free reports never establish rear clearance.
  assert.equal(detectedLineClearance(junction, session(), 'block', transit.enteredAt), false);
  for (const report of Object.values(current.runtime.physicalOccupations))
    report.observedAt = transit.enteredAt;
  assert.equal(detectedLineClearance(junction, current, 'block', transit.enteredAt), false);
  // A shared circuit mapped to two boards ties the measured front: remain unknown.
  assert.equal(
    registeredLineblockProgress(
      transit,
      '00000000-0000-4000-8000-000000000001',
      session(
        { pieceId: 'throat', distance: 0 },
        { pieceId: 'shared', stationId: 'b', distance: 0 },
      ),
      junction,
    ),
    transit,
  );
  junction.layout.pieces.block.lineblockDetection!.linePieceIds.push('throat');
  assert.equal(
    registeredLineblockProgress(transit, '00000000-0000-4000-8000-000000000001', current, junction),
    transit,
  );
});
