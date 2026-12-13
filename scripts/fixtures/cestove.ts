import { stateGroups, tiles } from '@/app/data/tiles';
import { stationDocumentSchema, type ActiveTrainRoute } from '@/lib/station/domain';
import { createInitialStationLayout, placePieceAt } from '@/lib/station/layout';
import { buildRouteFromSelection } from '@/lib/station/routes';
export function cestoveFixture(reverse = false, noOcp = false, diverging = false) {
  const layout = createInitialStationLayout(18, 5, tiles, stateGroups);
  const place = (type: string, x: number, y = 2) =>
    placePieceAt(layout, type, reverse ? 17 - x : x, y, tiles, stateGroups)!;
  const destinationRow = diverging ? 1 : 2;
  const approach = place(noOcp ? 'premainSignalNoOcp' : 'premainSignal', 0);
  layout.pieces[approach].rotation = reverse ? 0 : 180;
  const entry = place('entrySignal', 1);
  layout.pieces[entry].rotation = reverse ? 180 : 0;
  const sc = place(noOcp ? 'departureSignalNoOcp' : 'departureSignal', 5, destinationRow);
  const departure = place('departureSignal', 10, destinationRow);
  for (const id of [sc, departure]) layout.pieces[id].rotation = reverse ? 0 : 180;
  layout.pieces[sc].signalRole = 'route';
  const scButton = place('departureButton', 4, destinationRow);
  const departureButton = place('departureButton', 9, destinationRow);
  const oppositeEntry = place('entrySignal', 15, destinationRow);
  layout.pieces[oppositeEntry].rotation = reverse ? 0 : 180;
  const outward = place('premainSignal', 16, destinationRow);
  layout.pieces[outward].rotation = reverse ? 180 : 0;
  for (const x of [2, 3, 6, 7, 8, 11, 12, 13, 14, 17])
    if (!diverging || x !== 3) place('track', x, x < 3 ? 2 : destinationRow);
  const turnout = diverging ? place('singleSwitch', 3, 1) : null;
  const station = stationDocumentSchema.parse({
    _id: 'cestove-test',
    sessionId: 'cestove-test',
    stationId: 'cestove-test',
    revision: 0,
    layout,
    runtime: {
      pendingActions: {},
      lineblockPremainLinks: {},
      premainSignalStates: {},
      activeTrainRoutes: {},
      switchAlignments: {},
      routeSelection: null,
    },
    createdAt: '2026-12-13T12:00:00Z',
    updatedAt: '2026-12-13T12:00:00Z',
  });
  const build = (from: string, to: string, id = from): ActiveTrainRoute => ({
    ...buildRouteFromSelection(station, from, to, tiles),
    id,
    passedSignalPieceIds: [],
    createdAt: station.createdAt,
  });
  for (const [id, text] of [
    [approach, 'PrS'],
    [entry, 'S'],
    [sc, 'Sc3'],
    [departure, 'L3'],
    [outward, 'PrL'],
    [oppositeEntry, 'L'],
  ])
    layout.pieces[id].state.texts.text = text;
  // The parsed station owns its own layout; label it too.
  for (const id of [approach, entry, sc, departure, outward, oppositeEntry])
    station.layout.pieces[id].state.texts.text = layout.pieces[id].state.texts.text;
  return {
    station,
    approach,
    entry,
    sc,
    scButton,
    departure,
    departureButton,
    oppositeEntry,
    outward,
    turnout,
    build,
  };
}
