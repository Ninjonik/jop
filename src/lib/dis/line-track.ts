import { getStationDisplayName } from '../station/display-name';
import { networkPath, type RailwayNetwork } from './railway-network';
import { stationKey } from './timetable';

/** Resolve the track immediately next to the station. A timetable can disambiguate a branch
 * by listing an intermediate point. Unconfigured and ambiguous legs have no suggestion. */
export function lineTrackLookup(network: RailwayNetwork) {
  const aliases = new Map<string, Set<string>>();
  for (const point of network.points) {
    for (const name of [point.id, point.name, getStationDisplayName(point.id)]) {
      const key = stationKey(name);
      const ids = aliases.get(key) || new Set<string>();
      ids.add(point.id);
      aliases.set(key, ids);
    }
  }
  const cache = new Map<string, string>();
  return (fromName: string, toName: string, side: 'arrival' | 'departure') => {
    const key = JSON.stringify([fromName, toName, side]);
    const cached = cache.get(key);
    if (cached !== undefined) return cached;
    const from = aliases.get(stationKey(fromName)),
      to = aliases.get(stationKey(toName));
    let value = '';
    if (from?.size === 1 && to?.size === 1) {
      const path = networkPath(network, [...from][0], [...to][0]);
      const index = side === 'departure' ? 0 : path.length - 2;
      if (path.length >= 2) {
        const a = path[index],
          b = path[index + 1];
        const section = network.sections.find(
          (s) => (s.from === a && s.to === b) || (s.from === b && s.to === a),
        );
        if (section && !networkPath(network, path[0], path.at(-1)!, section.id).length) {
          const direction =
            section.from === a
              ? section.forwardDirection
              : section.forwardDirection === 'odd'
                ? 'even'
                : section.forwardDirection === 'even'
                  ? 'odd'
                  : undefined;
          const number =
            section.tracks === 1
              ? section.singleTrackNumber
              : direction === 'odd'
                ? section.oddTrackNumber
                : direction === 'even'
                  ? section.evenTrackNumber
                  : undefined;
          if (number) value = String(number);
        }
      }
    }
    cache.set(key, value);
    return value;
  };
}
