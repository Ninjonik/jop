import { globalChatContact, type ChatEndpoint } from '@/lib/dis/chat';
import { chatSystemText, type ChatSystemEvent } from '@/lib/dis/chat-system';
import { getStationDisplayName } from '@/lib/station/display-name';
import type { SessionDocument, StationDocument } from '@/lib/station/domain';
import { physicalVehicleStation } from '@/lib/station/physical-trains';
import { randomUUID } from 'node:crypto';
import { chatMessagesCollection } from '../dis/chat';
import { gsmRRepository } from '../repositories/gsm-r-repository';

/** Uses the ordinary alarm delivery and station-scoped RADIOSTOP history. */
export async function sendInterruptedRouteAlarm(
  station: StationDocument,
  session: SessionDocument,
) {
  const stationId = station.stationId;
  const sensorIds = [
    ...new Set(
      Object.values(session.runtime.physicalOccupations)
        .filter((entry) => entry.stationId === stationId && entry.occupied)
        .flatMap((entry) => (entry.vehicles ?? []).map((vehicle) => vehicle.sensorId)),
    ),
  ];
  const vehicles = sensorIds.length
    ? await gsmRRepository.listBySensors(session._id, sensorIds)
    : [];
  const audience: ChatEndpoint[] = [{ kind: 'station', id: stationId }];
  for (const vehicle of vehicles) {
    if (
      vehicle.binding &&
      physicalVehicleStation(session, vehicle.sensorId) === stationId &&
      !audience.some(
        (endpoint) => endpoint.kind === 'driver' && endpoint.id === vehicle.binding!.userId,
      )
    ) {
      audience.push({ kind: 'driver', id: vehicle.binding.userId });
    }
  }
  const id = randomUUID();
  const system: ChatSystemEvent = {
    kind: 'radiostop',
    eventId: id,
    actorName: 'Zabezpečovacie zariadenie',
    scope: 'station',
    areaName: getStationDisplayName(stationId),
  };
  await (
    await chatMessagesCollection()
  ).insertOne({
    _id: id,
    sessionId: session._id,
    sender: { kind: 'station', id: stationId, name: system.areaName },
    recipient: globalChatContact,
    senderUserId: 'system',
    senderName: system.actorName,
    announcement: 'alarm',
    content: chatSystemText(system),
    system,
    audience,
    createdAt: new Date().toISOString(),
  });
}
