import {
  getAhBlockSignalLinksFromLayout,
  getLevelCrossingTrackPieceIds,
  getLineblockPremainLinksFromLayout,
  getPrivolavaciaSignalLinksFromLayout,
  isTrackCrossingPieceType,
  type StationLayout,
} from './layout';
import { getPieceAnchor, staticRouteGeometry } from './route-geometry';

/** Authored wiring only. Occupation, direction locks and resolved aspects remain live. */
export function getLayoutWiring(layout: StationLayout) {
  return staticRouteGeometry(layout, 'layout-wiring', () => {
    const crossingPieceIds = Object.entries(layout.pieces)
      .filter(([, piece]) => isTrackCrossingPieceType(piece.type))
      .map(([id]) => id);
    const crossingsByColumn = new Map<number, string[]>();
    const crossingTracks = new Map<string, string[]>();
    for (const id of crossingPieceIds) {
      const x = getPieceAnchor(layout, id).x;
      const column = crossingsByColumn.get(x) ?? [];
      column.push(id);
      crossingsByColumn.set(x, column);
      crossingTracks.set(id, getLevelCrossingTrackPieceIds(layout, id));
    }
    return {
      lineblockPremainLinks: getLineblockPremainLinksFromLayout(layout),
      ahBlockSignals: getAhBlockSignalLinksFromLayout(layout),
      privolavaciaSignals: getPrivolavaciaSignalLinksFromLayout(layout),
      crossingPieceIds,
      crossingsByColumn,
      crossingTracks,
    };
  });
}
