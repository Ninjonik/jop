import type { ActiveTrainRoute, StationDocument } from '@/lib/station/domain';
import { firstDepartureSection } from '@/lib/station/routes';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { canEditJournalColumn } from '../edd-journal';
test('approach notification selects first monitored section after departure, not earlier or later sections', () => {
  const piece = (type: string, monitored: boolean) => ({
    type,
    state: { groups: monitored ? { occupation: {} } : {} },
  });
  const station = {
    layout: {
      pieces: {
        platform: piece('platform', true),
        signal: piece('departureSignal', true),
        line1: piece('track', true),
        line2: piece('track', true),
      },
    },
  } as unknown as StationDocument;
  const route = {
    routeClass: 'platform-to-premain',
    sourcePieceId: 'signal',
    signalPieceIds: ['signal'],
    path: ['platform', 'signal', 'line1', 'line2'].map((pieceId) => ({ pieceId })),
  } as ActiveTrainRoute;
  assert.equal(firstDepartureSection(station, route), 'line1');
  assert.equal(
    firstDepartureSection(station, { ...route, routeClass: 'premain-to-platform' }),
    null,
  );
  assert.equal(firstDepartureSection(station, { ...route, path: route.path.slice(2) }), null);
});
test('remote journal reports cannot be manually overwritten', () => {
  for (const side of ['arrival', 'departure'] as const) {
    assert.equal(canEditJournalColumn(side, 'neighbourDeparture'), false);
    assert.equal(canEditJournalColumn(side, 'acceptedAt'), false);
    assert.equal(canEditJournalColumn(side, 'clearanceAt'), false);
  }
  assert.equal(canEditJournalColumn('arrival', 'expectedDeparture'), false);
  assert.equal(canEditJournalColumn('departure', 'expectedDeparture'), true);
});
