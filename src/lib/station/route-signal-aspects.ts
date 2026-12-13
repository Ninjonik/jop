import type { ActiveTrainRoute, RobloxResolvedSignalAspect, StationDocument } from './domain';
import { getSignalFacingDirection, type SignalRoutePlan } from './routes';
import { isDivergingSwitchTraversal } from './switches';

type Speed = 40 | 60 | 80 | 100;
type Requirement = Speed | 0 | null;

/** Local speed and the next signal's requirement are independent quantities. */
export function composeMainSignalAspect(
  local: Speed | null,
  next: Requirement,
  repeat = false,
): RobloxResolvedSignalAspect {
  const suffix = next === 0 ? 'Caution' : next ? `Expect${next}` : 'Proceed';
  const aspect = local
    ? `proceed${local}${suffix}`
    : next === 0
      ? 'caution'
      : next
        ? `expect${next}`
        : 'proceed';
  const repeatsReduction = repeat && next !== null && (local === null || next < local);
  return (aspect + (repeatsReduction ? 'Repeated' : '')) as RobloxResolvedSignalAspect;
}

export function getSignalSectionSpeeds(station: StationDocument, routes: ActiveTrainRoute[]) {
  const speeds = new Map<string, Speed>();
  for (const route of routes) {
    if (route.routeType !== 'normal') continue;
    let controlling: string | null = null;
    for (const step of route.path) {
      const piece = station.layout.pieces[step.pieceId];
      if (!piece) continue;
      const facingMain =
        ['entrySignal', 'entrySignalNoOcp', 'departureSignal', 'departureSignalNoOcp'].includes(
          piece.type,
        ) && getSignalFacingDirection(piece.type, piece.rotation) === route.direction;
      if (facingMain) {
        controlling =
          route.signalPieceIds.includes(step.pieceId) &&
          !route.passedSignalPieceIds.includes(step.pieceId)
            ? step.pieceId
            : null;
      }
      if (controlling && isDivergingSwitchTraversal(piece.type, step.traversalState)) {
        const speed = piece.switchSpeed ?? 40;
        speeds.set(controlling, Math.min(speeds.get(controlling) ?? speed, speed) as Speed);
      }
    }
  }
  return speeds;
}

/** Z1 articles 49, 71–72: repeat a further reduction and announce it upstream. */
export function resolveRouteSignalAspects(
  station: StationDocument,
  routes: ActiveTrainRoute[],
  plans: Map<string, SignalRoutePlan>,
  base: Map<string, RobloxResolvedSignalAspect>,
) {
  const localSpeeds = getSignalSectionSpeeds(station, routes);
  const resolved = new Map(base);
  const requirements = new Map<string, Requirement>();
  const visiting = new Set<string>();
  const resolve = (id: string): Requirement => {
    if (requirements.has(id)) return requirements.get(id)!;
    const aspect = base.get(id);
    if (
      !aspect ||
      aspect === 'danger' ||
      aspect === 'callOn' ||
      aspect === 'shunt' ||
      visiting.has(id)
    )
      return 0;
    const plan = plans.get(id);
    if (!plan) return null;
    visiting.add(id);
    const piece = station.layout.pieces[id];
    const local = localSpeeds.get(id) ?? null;
    const next =
      plan.announcesNext === false
        ? null
        : plan.nextSignalPieceId
          ? resolve(plan.nextSignalPieceId)
          : plan.clearsStation
            ? null
            : 0;
    const repeat = piece?.signalBrakingDistance === 'repeated';
    resolved.set(id, composeMainSignalAspect(local, next, repeat));
    // At insufficient distance, a warning cannot first appear at this signal.
    // Its preceding signal must already announce the further reduction.
    const requirement = repeat && next !== null && (local === null || next < local) ? next : local;
    requirements.set(id, requirement);
    visiting.delete(id);
    return requirement;
  };
  for (const id of plans.keys()) resolve(id);
  return resolved;
}
