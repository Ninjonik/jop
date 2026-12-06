import type { ActiveTrainRoute } from './domain';

export type RouteTrainIdentity = { kind: 'mock' | 'physical'; id: string; trainKey?: string };

/** Identity is established at entry, never guessed from an interior occupancy gap. */
export function assessRouteEntry(
  route: ActiveTrainRoute,
  pieceId: string,
  identities: RouteTrainIdentity[],
  acceptingEntry: boolean,
): 'unrelated' | 'accepted' | 'continuation' | 'intrusion' | 'uncertain' {
  if (!route.reservedOccupations.some((entry) => entry.pieceId === pieceId)) return 'unrelated';
  const unique = [
    ...new Map(identities.map((identity) => [JSON.stringify(identity), identity])).values(),
  ];
  // Multiple locomotives can belong to one consist; do not infer separate trains.
  if (!unique.length) return 'uncertain';
  if (
    unique.length > 1 &&
    (!unique[0].trainKey || unique.some((item) => item.trainKey !== unique[0].trainKey))
  )
    return 'uncertain';
  const identity = unique[0];
  if (route.entryTrain) {
    if (
      unique.some(
        (item) => item.kind === route.entryTrain!.kind && item.id === route.entryTrain!.id,
      )
    )
      return 'continuation';
    if (route.entryTrain.kind === 'physical' && identity.kind === 'physical') {
      if (!route.entryTrain.trainKey || !identity.trainKey) return 'uncertain';
      return route.entryTrain.trainKey === identity.trainKey ? 'continuation' : 'intrusion';
    }
    return 'intrusion';
  }
  const firstSensor = route.path.find((step) => step.occupationState !== null);
  if (firstSensor?.pieceId !== pieceId || !acceptingEntry) return 'uncertain';
  route.entryTrain = identity;
  return 'accepted';
}
