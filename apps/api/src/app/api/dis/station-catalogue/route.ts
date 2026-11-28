import { requireDisProfile } from '@/lib/server/dis/appwrite';
import { requireLiveSession } from '@/lib/server/dis/claims';
import { disResponse } from '@/lib/server/dis/http';
import { loadSessionStationIds } from '@/lib/server/dis/session-stations';
import { loadOperatingTimetables } from '@/lib/server/dis/session-timetables';
import { getStationDisplayName } from '@/lib/station/display-name';
import { sessionIdSchema } from '@/lib/station/domain';
import { isPublicStation } from '@/lib/station/visibility';

export async function GET(request: Request) {
  return disResponse(async () => {
    await requireDisProfile(request);
    const sessionId = sessionIdSchema.parse(new URL(request.url).searchParams.get('sessionId'));
    await requireLiveSession(sessionId);
    const [stations, timetables] = await Promise.all([
      loadSessionStationIds(sessionId),
      loadOperatingTimetables(sessionId),
    ]);
    const counts = new Map<string, number>();
    for (const timetable of timetables) {
      for (const station of new Set(timetable.stops.map((stop) => stop.station)))
        counts.set(station, (counts.get(station) ?? 0) + 1);
    }
    return {
      stations: stations
        .filter((station) => isPublicStation(station.stationId))
        .map((station) => ({
          stationId: station.stationId,
          name: getStationDisplayName(station.stationId),
          trainCount: counts.get(station.stationId) ?? 0,
        })),
    };
  });
}
