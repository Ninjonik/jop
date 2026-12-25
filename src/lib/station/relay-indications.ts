import { crossingHeld } from './level-crossings';
import type { RobloxResolvedSignalAspect, StationDocument } from './domain';
import { resolveRouteSignalAspects } from './route-signal-aspects';
import { buildSignalRoutePlans } from './routes';

// A relay indication summarises a speed aspect. Never feed this back into a physical signal.
export function relayAspect(aspect: RobloxResolvedSignalAspect) {
  return /caution|expect(?:40|60)/i.test(aspect) ? 'caution' : 'departure';
}
export function relayMainIndications(
  station: StationDocument,
  tiles: Parameters<typeof buildSignalRoutePlans>[2],
) {
  const routes = Object.values(station.runtime.activeTrainRoutes).filter(
    (r) => r.routeType === 'normal' && !crossingHeld(station, r),
  );
  const result = new Map<string, string>();
  if (!routes.length) return result;
  const plans = buildSignalRoutePlans(station, routes, tiles);
  const base = new Map<string, RobloxResolvedSignalAspect>();
  for (const id of plans.keys()) {
    const signal = station.layout.pieces[id]?.state.groups.signal;
    base.set(
      id,
      station.runtime.activePrivolavaciaSignals[id]
        ? 'callOn'
        : signal && ['caution', 'departure'].includes(signal.state)
          ? 'proceed'
          : 'danger',
    );
  }
  for (const [id, aspect] of resolveRouteSignalAspects(station, routes, plans, base)) {
    const piece = station.layout.pieces[id];
    if (
      (piece?.type === 'entrySignal' || piece?.type === 'entrySignalNoOcp') &&
      base.get(id) === 'proceed' &&
      piece.state.groups.signal.variant === 'normal'
    )
      result.set(id, relayAspect(aspect));
  }
  return result;
}
