/** Offline by default. --mongo reads representative saved layouts without writing them. */
import assert from 'node:assert/strict';
import { stateGroups, tiles } from '../src/app/data/tiles';
import { stationDocumentSchema, type StationDocument } from '../src/lib/station/domain';
import { createInitialStationLayout, placePieceAt } from '../src/lib/station/layout';
import { invalidateRuntimeRouteGeometry } from '../src/lib/station/route-geometry';
import { buildRouteFromSelection } from '../src/lib/station/routes';

type RouteCase = { source: string; target: string; expected?: string };
function makeStation(layout: StationDocument['layout'], stationId: string): StationDocument {
  return stationDocumentSchema.parse({
    _id: stationId,
    sessionId: 'route-benchmark',
    stationId,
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
}
function linearStation(length: number) {
  const layout = createInitialStationLayout(length + 4, 3, tiles, stateGroups);
  const source = placePieceAt(layout, 'departureButton', 0, 0, tiles, stateGroups)!;
  layout.pieces[placePieceAt(layout, 'departureSignal', 1, 0, tiles, stateGroups)!].rotation = 180;
  for (let x = 2; x < length + 2; x++) placePieceAt(layout, 'track', x, 0, tiles, stateGroups);
  placePieceAt(layout, 'premainSignal', length + 2, 0, tiles, stateGroups);
  const target = placePieceAt(layout, 'shuntButton', length + 3, 0, tiles, stateGroups)!;
  const unreachable = placePieceAt(layout, 'shuntButton', length + 3, 2, tiles, stateGroups)!;
  return {
    station: makeStation(layout, `${length}-tracks`),
    cases: [
      { source, target },
      { source, target: unreachable },
    ],
  };
}
function outcome(station: StationDocument, route: RouteCase, cache: boolean) {
  try {
    return buildRouteFromSelection(
      station,
      route.source,
      route.target,
      tiles,
      'normal',
      true,
      'normal',
      cache,
    );
  } catch (error) {
    if (!(error instanceof Error)) throw error;
    return error.message;
  }
}
function measure(station: StationDocument, cases: RouteCase[], cache: boolean, cold = false) {
  const samples: number[] = [];
  for (let round = 0; round < 20; round++)
    for (const route of cases) {
      if (cold) invalidateRuntimeRouteGeometry(station.sessionId, station.stationId);
      const start = performance.now();
      outcome(station, route, cache);
      samples.push(performance.now() - start);
    }
  samples.sort((a, b) => a - b);
  return {
    medianMs: +samples[Math.floor(samples.length / 2)].toFixed(3),
    p95Ms: +samples[Math.floor(samples.length * 0.95)].toFixed(3),
  };
}
function benchmark(station: StationDocument, cases: RouteCase[]) {
  for (const route of cases)
    assert.deepEqual(outcome(station, route, true), outcome(station, route, false));
  const valid = cases.filter((route) => typeof outcome(station, route, false) !== 'string');
  const invalid = cases.filter((route) => typeof outcome(station, route, false) === 'string');
  const report: Record<string, unknown> = {
    station: station.stationId,
    pieces: Object.keys(station.layout.pieces).length,
  };
  for (const [label, selected] of [
    ['valid', valid],
    ['invalid', invalid],
  ] as const) {
    if (!selected.length) continue;
    const freshIndex = measure(station, selected, false);
    const coldCache = measure(station, selected, true, true);
    // Prime the complete measured working set after the cold-cache run.
    for (const route of cases) outcome(station, route, true);
    const warmCache = measure(station, selected, true);
    report[label] = { pairs: selected.length, freshIndex, coldCache, warmCache };
  }
  console.log(JSON.stringify(report));
}
async function main() {
  for (const size of [100, 500, 1000]) {
    const { station, cases } = linearStation(size);
    benchmark(station, cases);
  }
  if (!process.argv.includes('--mongo')) return;
  const { getMongoDb, getMongoClient } = await import('../src/lib/server/mongo');
  try {
    const collection = (await getMongoDb()).collection<StationDocument>('stations');
    const ids = await collection.distinct('stationId');
    for (const stationId of ids.slice(0, 3)) {
      const saved = await collection.findOne(
        { stationId },
        { projection: { layout: 1, stationId: 1 } },
      );
      if (!saved) continue;
      const station = makeStation(saved.layout, stationId);
      // A reference-layout benchmark; operational records are never changed.
      for (const piece of Object.values(station.layout.pieces)) {
        if (piece.state.groups.occupation)
          piece.state.groups.occupation = { state: 'default', variant: 'normal' };
        if (piece.state.groups.switch)
          piece.state.groups.switch = { state: 'default', variant: 'normal' };
      }
      const pieces = Object.entries(station.layout.pieces);
      const sources = pieces.filter(([, p]) =>
        ['premainSignal', 'premainSignalNoOcp', 'departureButton'].includes(p.type),
      );
      const targets = pieces.filter(([, p]) =>
        ['departureButton', 'shuntButton', 'shuntButtonNoOcp'].includes(p.type),
      );
      const cases: RouteCase[] = [];
      let successes = 0,
        failures = 0;
      for (const [source, sourcePiece] of sources)
        for (const [target, targetPiece] of targets) {
          if (
            source === target ||
            (sourcePiece.type === 'departureButton' && targetPiece.type === 'departureButton')
          )
            continue;
          const route = { source, target };
          const failed = typeof outcome(station, route, false) === 'string';
          if (failed ? failures >= 8 : successes >= 12) continue;
          cases.push(route);
          if (failed) failures++;
          else successes++;
        }
      if (cases.length) benchmark(station, cases);
    }
  } finally {
    await (await getMongoClient()).close();
  }
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
