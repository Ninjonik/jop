import { physicalVehicleContacts, type PhysicalOccupationSession } from './physical-trains';
import { isPublicStation } from './visibility';

export type TrackLabelStation = {
  stationId: string;
  pieces: { pieceId: string; trackLabel?: string }[];
};

/** A contact display must not guess across boards or differently labelled tracks. */
export function physicalVehicleTrackLocation(
  session: PhysicalOccupationSession,
  sensorId: string,
  stations: TrackLabelStation[],
): { stationId: string | null; trackLabel: string | null } {
  const contacts = physicalVehicleContacts(session, sensorId);
  const stationIds = [...new Set(contacts.map((contact) => contact.stationId))];
  if (stationIds.length !== 1 || !isPublicStation(stationIds[0]))
    return { stationId: null, trackLabel: null };
  const stationId = stationIds[0];
  const pieces = new Map(
    stations
      .find((station) => station.stationId === stationId)
      ?.pieces.map((piece) => [piece.pieceId, piece.trackLabel?.trim() || null]),
  );
  const labels = new Set(contacts.map((contact) => pieces.get(contact.pieceId) ?? null));
  return { stationId, trackLabel: labels.size === 1 ? [...labels][0] : null };
}
