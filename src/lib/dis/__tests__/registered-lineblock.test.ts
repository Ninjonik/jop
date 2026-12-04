import type { RegisteredLineblockTransit } from '@/lib/roblox/gsm-r';
import { sessionDocumentSchema, type StationDocument } from '@/lib/station/domain';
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
    pieces: {
      platform: { type: 'track', trackLabel: '1' },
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
test('unrelated trains, unknown direction, tied reports, throat tracks and old reports cannot prove arrival', () => {
  for (const current of [
    session({ pieceId: 'platform', distance: 0, sensorId: '00000000-0000-4000-8000-000000000002' }),
    session({ pieceId: 'platform', distance: null }, { pieceId: 'entry', distance: null }),
    session({ pieceId: 'platform', distance: 0 }, { pieceId: 'entry', distance: 0 }),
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
