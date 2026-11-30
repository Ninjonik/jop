import type { ChatContact } from '@/lib/dis/chat';
import { getStationDisplayName } from '@/lib/station/display-name';
import { physicalVehicleTrackLocation } from '@/lib/station/track-location';
import { gsmRRepository } from '../repositories/gsm-r-repository';
import { sessionRepository } from '../repositories/session-repository';
import { isRobloxSessionLive } from '../services/station-service';
import { loadSessionTrackLabels } from './session-stations';

export async function loadContactLocations(sessionId: string) {
  const [session, vehicles, stations] = await Promise.all([
    sessionRepository.findPhysicalLocationSnapshot(sessionId),
    gsmRRepository.listBoundLocations(sessionId),
    loadSessionTrackLabels(sessionId),
  ]);
  const locations: Record<string, NonNullable<ChatContact['location']>> = {};
  if (!session || session.status !== 'active' || !isRobloxSessionLive(session)) return locations;
  for (const vehicle of vehicles) {
    if (!vehicle.binding) continue;
    const location = physicalVehicleTrackLocation(session, vehicle.sensorId, stations);
    locations[vehicle.binding.userId] = {
      stationName: location.stationId ? getStationDisplayName(location.stationId) : null,
      trackLabel: location.trackLabel,
    };
  }
  return locations;
}
