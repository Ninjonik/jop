import { DisError, requireDisProfile } from '@/lib/server/dis/appwrite';
import { disResponse } from '@/lib/server/dis/http';
import { loadJopData } from '@/lib/server/dis/jop-data';
import { getDisUniverseId } from '@/lib/server/dis/places';
export async function GET(request: Request) {
  return disResponse(async () => {
    await requireDisProfile(request);
    const placeId = new URL(request.url).searchParams.get('placeId');
    if (!placeId || !/^[1-9]\d*$/.test(placeId)) throw new DisError(400, 'Vyberte platné miesto.');
    const includeClosed = new URL(request.url).searchParams.get('includeClosed') === 'true';
    return loadJopData(getDisUniverseId(), placeId, includeClosed);
  });
}
