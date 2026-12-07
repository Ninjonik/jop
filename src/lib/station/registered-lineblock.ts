import type { RegisteredLineblockTransit } from '@/lib/roblox/gsm-r';
import type { SessionDocument, StationDocument } from './domain';
import { lineblockDetectionSections } from './lineblock-detection';
import {
  frontmostContact,
  physicalVehicleContacts,
  physicalVehicleStation,
} from './physical-trains';

/** Reuse measured front location; a cancelled entrance route is not arrival evidence. */
export function registeredLineblockProgress(
  transit: RegisteredLineblockTransit,
  sensorId: string,
  session: SessionDocument,
  station: StationDocument,
): RegisteredLineblockTransit {
  if (transit.arrived || station.stationId !== transit.toStation) return transit;
  if (physicalVehicleStation(session, sensorId) !== transit.toStation) return transit;
  const contacts = physicalVehicleContacts(session, sensorId).filter(
    (contact) =>
      contact.stationId === transit.toStation &&
      Date.parse(contact.observedAt) >= Date.parse(transit.enteredAt),
  );
  const front = frontmostContact(contacts);
  if (!front) return transit;
  if (
    front.distanceToFront !== null &&
    contacts.some(
      (contact) =>
        contact.pieceId !== front.pieceId &&
        contact.distanceToFront !== null &&
        Math.abs(contact.distanceToFront - front.distanceToFront!) <= 0.000001,
    )
  )
    return transit; // A tied detector report cannot prove which section the front reached.
  const sections = lineblockDetectionSections(station, transit.receivingPieceId);
  if (!sections.arrivalPieceIds.includes(front.pieceId)) return transit;
  if (sections.explicit && sections.issues.length) return transit;
  return { ...transit, arrived: true };
}
