import type { StationDocument } from './domain';
import { getPieceAnchor, isLineblockPieceType } from './layout';

/** Presentation only: IDs, board labels and wiring are never changed. */
export function getLineblockEndpoints(station: StationDocument) {
  return Object.entries(station.layout.pieces)
    .filter(([, piece]) => isLineblockPieceType(piece.type))
    .map(([pieceId, piece]) => {
      const position = getPieceAnchor(station.layout, pieceId);
      const side =
        position.x < station.layout.width / 3
          ? 'left'
          : position.x >= (station.layout.width * 2) / 3
            ? 'right'
            : 'centre';
      const premainId = station.layout.connections[pieceId];
      const track =
        piece.trackLabel?.trim() ||
        (premainId ? station.layout.pieces[premainId]?.trackLabel?.trim() : undefined);
      return {
        stationId: station.stationId,
        pieceId,
        side,
        track,
        label:
          piece.state.texts.name ||
          Object.values(piece.state.texts).find((text) => text.trim()) ||
          (piece.type === 'lineblock'
            ? 'RPB'
            : piece.type === 'lineblockAhSig'
              ? 'AH-83'
              : 'AH-82A'),
        ...position,
      };
    })
    .sort((a, b) => a.x - b.x || a.y - b.y || a.pieceId.localeCompare(b.pieceId));
}

export function formatLineblockEndpoint(
  endpoint: ReturnType<typeof getLineblockEndpoints>[number],
  t: (key: string) => string,
) {
  return [
    t(
      endpoint.side === 'left'
        ? 'Ľavá strana'
        : endpoint.side === 'right'
          ? 'Pravá strana'
          : 'Stred',
    ),
    endpoint.track ? `TK ${endpoint.track}` : t('TK nepriradená'),
    `${t('Poloha')} ${endpoint.x + 1},${endpoint.y + 1}`,
    endpoint.label,
  ].join(' · ');
}
