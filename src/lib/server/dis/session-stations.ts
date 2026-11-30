import { stationRepository } from '../repositories/station-repository';

type StationId = { sessionId: string; stationId: string };
type StationTracks = StationId & {
  tracks: { pieceId: string; type: string; texts: Record<string, string> }[];
};
type Catalogue = {
  labels?: ReturnType<typeof stationRepository.listSessionTrackLabels>;
  ids?: Promise<StationId[]>;
  tracks?: Promise<StationTracks[]>;
};
declare global {
  var __jopStationCatalogues: Map<string, Catalogue> | undefined;
}
const catalogues = (globalThis.__jopStationCatalogues ??= new Map());
export function invalidateSessionStationCatalogue(sessionId: string) {
  catalogues.delete(sessionId);
}
function catalogueFor(sessionId: string) {
  let catalogue = catalogues.get(sessionId);
  if (!catalogue) {
    catalogue = {};
    catalogues.set(sessionId, catalogue);
  }
  return catalogue;
}
/** Cache layout-derived summaries, never canonical station/runtime documents. */
export function loadSessionStationIds(sessionId: string): Promise<StationId[]> {
  const catalogue = catalogueFor(sessionId);
  if (!catalogue.ids) {
    const pending = stationRepository.listSessionStationIds([sessionId]);
    catalogue.ids = pending;
    void pending.catch(() => {
      if (catalogue.ids === pending) catalogue.ids = undefined;
    });
  }
  return catalogue.ids;
}
export function loadSessionStationTracks(sessionId: string): Promise<StationTracks[]> {
  const catalogue = catalogueFor(sessionId);
  if (!catalogue.tracks) {
    const pending = stationRepository.listSessionStationTracks([sessionId]);
    catalogue.tracks = pending;
    void pending.catch(() => {
      if (catalogue.tracks === pending) catalogue.tracks = undefined;
    });
  }
  return catalogue.tracks;
}

export function loadSessionTrackLabels(sessionId: string) {
  const catalogue = catalogueFor(sessionId);
  if (!catalogue.labels) {
    const pending = stationRepository.listSessionTrackLabels(sessionId);
    catalogue.labels = pending;
    void pending.catch(() => {
      if (catalogue.labels === pending) catalogue.labels = undefined;
    });
  }
  return catalogue.labels;
}
