import type { RailwayNetwork } from '../dis/railway-network';
import type { StationDocument } from './domain';

export function workplacePlan(network: RailwayNetwork, ids: string[]) {
  const groups = new Map<string, string[]>(),
    links = new Map<string, NonNullable<StationDocument['connectingTracks']>>();
  for (const id of ids) {
    const root = network.points.find((p) => p.id === id)?.workplaceId || id;
    if (!ids.includes(root)) continue;
    groups.set(root, [...(groups.get(root) || []), id]);
  }
  for (const s of network.sections) {
    if (!s.connecting || !ids.includes(s.from) || !ids.includes(s.to)) continue;
    const tracks = (
      s.tracks === 1 ? [s.singleTrackNumber] : [s.oddTrackNumber, s.evenTrackNumber]
    ).map(String);
    for (const [id, peer] of [
      [s.from, s.to],
      [s.to, s.from],
    ])
      links.set(id, [...(links.get(id) || []), { peer, tracks }]);
  }
  return { workplaces: [...groups.values()].filter((g) => g.length > 1), links };
}
function pieces(station: StationDocument, track: string) {
  return Object.values(station.layout.pieces).filter(
    (p) => p.trackLabel === track && p.state.groups.occupation,
  );
}
function indication(station: StationDocument, track: string) {
  const states = pieces(station, track).map((p) =>
    p.state.groups.occupation.variant === 'occupied' ? 'occupied' : p.state.groups.occupation.state,
  );
  return states.includes('occupied')
    ? 'occupied'
    : states.includes('reserved')
      ? 'reserved'
      : states.length
        ? 'free'
        : null;
}
type Lookup = (session: string, id: string) => Promise<StationDocument | null | undefined>;
export async function assertConnectingTracks(
  station: StationDocument,
  route: { pieceId: string }[],
  lookup: Lookup,
) {
  for (const { peer, tracks } of station.connectingTracks || []) {
    const touched = tracks.filter((track) =>
      route.some((o) => station.layout.pieces[o.pieceId]?.trackLabel === track),
    );
    if (!touched.length) continue;
    const other = await lookup(station.sessionId, peer);
    for (const track of touched)
      if (!other || indication(other, track) !== 'free' || indication(station, track) !== 'free')
        throw new Error(
          'Spojovacia koľaj ' + track + ' nie je voľná alebo chýba na pulte ' + peer + '.',
        );
  }
}
// Project only for display. Never copy the other panel's locks into persisted state.
export async function connectedView(station: StationDocument, lookup: Lookup) {
  if (!station.connectingTracks?.length) return station;
  const view = structuredClone(station);
  for (const { peer, tracks } of station.connectingTracks) {
    const other = await lookup(station.sessionId, peer);
    if (!other) continue;
    for (const track of tracks) {
      const remote = indication(other, track),
        local = indication(station, track);
      const state =
        remote === 'occupied' || local === 'occupied'
          ? 'occupied'
          : remote === 'reserved' || local === 'reserved'
            ? 'reserved'
            : null;
      if (state)
        for (const p of pieces(view, track))
          p.state.groups.occupation = { state, variant: 'normal' };
    }
  }
  return view;
}
