import { isDisAdministrator } from '@/lib/dis/permissions';
import { requireDisProfile } from '@/lib/server/dis/appwrite';
import { jsonErrorResponse } from '@/lib/server/http';
import { stationService } from '@/lib/server/services/station-service';
import { robloxPlaceIdSchema } from '@/lib/station/domain';
import { isPublicStation } from '@/lib/station/visibility';

export const runtime = 'nodejs';

export async function GET(request: Request) {
  try {
    const profile = await requireDisProfile(request);
    const includeInternal = isDisAdministrator(profile.role);
    const place = new URL(request.url).searchParams.get('placeId');
    const sessions = await stationService.listLiveRobloxSessions(
      place ? robloxPlaceIdSchema.parse(place) : undefined,
    );
    return Response.json({
      sessions: sessions.map((session) => ({
        ...session,
        stations: session.stations.filter(
          (station) => includeInternal || isPublicStation(station.stationId),
        ),
      })),
    });
  } catch (error) {
    return jsonErrorResponse(error);
  }
}
