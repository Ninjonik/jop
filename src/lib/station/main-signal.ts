import type { PieceRecord } from './layout';

/** Reuse the departure board symbol: dark at Stop, green/white when cleared. */
export function isMainRouteSignal(piece: PieceRecord | undefined) {
  return !!piece && ['departureSignal', 'departureSignalNoOcp'].includes(piece.type);
}
