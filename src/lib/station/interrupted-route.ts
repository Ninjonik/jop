import type { ActiveTrainRoute } from './domain';

/** Occupation cuts a route only when free reservations remain on both sides. */
export function isRouteInterrupted(
  route: ActiveTrainRoute,
  enteredPieceId: string,
  occupiedPieceIds: ReadonlySet<string>,
): boolean {
  const enteredIndex = route.path.findIndex((step) => step.pieceId === enteredPieceId);
  if (enteredIndex < 0) return false;
  const reserved = new Set(route.reservedOccupations.map((entry) => entry.pieceId));
  if (!reserved.has(enteredPieceId)) return false;
  const freeIndices = route.path.flatMap((step, index) =>
    reserved.has(step.pieceId) && !occupiedPieceIds.has(step.pieceId) ? [index] : [],
  );
  return (
    freeIndices.some((index) => index < enteredIndex) &&
    freeIndices.some((index) => index > enteredIndex)
  );
}
