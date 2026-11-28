import type { JopStationSummary } from '@/lib/dis/jop-bridge';
import { getStationDisplayName } from '@/lib/station/display-name';
import { sessionRepository } from '../repositories/session-repository';
import { isRobloxSessionLive } from '../services/station-service';
import { loadSessionStationTracks } from './session-stations';

export async function loadJopData(universeId: string, placeId: string, includeClosed = false) {
  const now = Date.now();
  const summaries = await sessionRepository.listDisSessionSummaries(
    universeId,
    placeId,
    includeClosed,
    now,
  );
  const sessions = includeClosed
    ? summaries
    : summaries.filter((session) => isRobloxSessionLive(session, now));
  const stationTracks = (
    await Promise.all(sessions.map((session) => loadSessionStationTracks(session._id)))
  ).flat();
  const stations: JopStationSummary[] = stationTracks.map((station) => ({
    sessionId: station.sessionId,
    stationId: station.stationId,
    name: getStationDisplayName(station.stationId),
    trackCount: station.tracks.length,
    tracks: station.tracks.map((track) => ({
      pieceId: track.pieceId,
      type: track.type,
      label: Object.values(track.texts).join(' ') || track.pieceId,
      hasPlatform: /peron|platform/.test(track.type),
    })),
  }));
  const stationIds = new Map<string, string[]>();
  for (const station of stations) {
    const ids = stationIds.get(station.sessionId) ?? [];
    ids.push(station.stationId);
    stationIds.set(station.sessionId, ids);
  }
  return {
    placeId,
    stations,
    sessions: sessions.map((session) => ({
      sessionId: session._id,
      title: session.title || session.name || session._id,
      createdAt: session.createdAt || null,
      status: session.status,
      isLive: isRobloxSessionLive(session, now),
      stationIds: stationIds.get(session._id) ?? [],
    })),
  };
}
