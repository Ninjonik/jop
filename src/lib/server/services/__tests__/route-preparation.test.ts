import { stateGroups, tiles } from '@/app/data/tiles';
import {
  sessionDocumentSchema,
  stationDocumentSchema,
  type SessionDocument,
  type StationDocument,
} from '@/lib/station/domain';
import { createInitialStationLayout, placePieceAt } from '@/lib/station/layout';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { routePreparationFingerprint } from '../route-preparation';

test('preparation compares railway changes without restarting for sensor timestamps or unrelated traffic', () => {
  const layout = createInitialStationLayout(2, 1, tiles, stateGroups);
  const pieceId = placePieceAt(layout, 'track', 0, 0, tiles, stateGroups)!;
  const station = stationDocumentSchema.parse({
    _id: 'station',
    sessionId: 'session',
    stationId: 'station',
    revision: 0,
    layout,
    runtime: {
      pendingActions: {},
      activeTrainRoutes: {},
      switchAlignments: {},
      lineblockPremainLinks: {},
      premainSignalStates: {},
      routeSelection: null,
    },
    createdAt: '',
    updatedAt: '',
  }) as StationDocument;
  const session = sessionDocumentSchema.parse({
    _id: 'session',
    createdAt: '',
    updatedAt: '',
    status: 'active',
    mockMode: true,
    topology: { lineblockLinks: {} },
    runtime: { trains: {}, lineblocks: {}, physicalOccupations: {} },
  }) as SessionDocument;
  session.runtime.physicalOccupations.one = {
    stationId: 'station',
    pieceId,
    occupied: true,
    traversalState: null,
    vehicles: [],
    eventId: 'one',
    observedAt: 'one',
  };
  const before = routePreparationFingerprint(station, session);
  session.runtime.physicalOccupations.one.observedAt = 'two';
  session.runtime.physicalOccupations.one.eventId = 'two';
  session.runtime.physicalOccupations.other = {
    ...session.runtime.physicalOccupations.one,
    stationId: 'other',
  };
  station.revision++;
  station.updatedAt = 'later';
  station.runtime.physicalTrainLabels = { [pieceId]: { text: 'Os 123' } };
  station.runtime.routeSelection = {
    mode: 'build',
    routeType: 'normal',
    sourcePieceId: pieceId,
    sourcePieceType: 'departureButton',
    sourceControl: 'normal',
    selectedAt: '',
    commandId: 'other-selection',
  };
  assert.equal(routePreparationFingerprint(station, session), before);
  session.runtime.physicalOccupations.one.occupied = false;
  assert.notEqual(routePreparationFingerprint(station, session), before);
  const free = routePreparationFingerprint(station, session);
  delete session.runtime.physicalOccupations.one;
  assert.equal(
    routePreparationFingerprint(station, session),
    free,
    'free sensor reports do not affect availability',
  );
  station.runtime.switchAlignments[pieceId] = {
    traversableState: '0',
    motorPositions: {},
    updatedAt: 'one',
  };
  const aligned = routePreparationFingerprint(station, session);
  station.runtime.switchAlignments[pieceId].updatedAt = 'two';
  assert.equal(routePreparationFingerprint(station, session), aligned);
  station.runtime.switchAlignments[pieceId].traversableState = '1';
  assert.notEqual(routePreparationFingerprint(station, session), aligned);
});
