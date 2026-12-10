import type { RegisteredLineblockTransit } from '@/lib/roblox/gsm-r';
import type { SessionDocument, StationDocument } from './domain';
import { lineblockDetectionSections } from './lineblock-detection';
import {
  frontmostContact,
  physicalVehicleContacts,
  physicalVehicleStation,
} from './physical-trains';

/** Receiving-side contact is evidence; the service separately requires full RPB clearance. */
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
  const sections = lineblockDetectionSections(station, transit.receivingPieceId);
  if (sections.explicit && sections.issues.length) return transit;
  // One physical detector can legitimately drive the entry signal and the next
  // board element. Their equal front measurements are aliases, not conflicting
  // stations. Keep cross-station ambiguity rejected by physicalVehicleStation.
  const reachedArrival = contacts.some(
    (contact) =>
      sections.arrivalPieceIds.includes(contact.pieceId) &&
      (contact === front ||
        (front.distanceToFront !== null &&
          contact.distanceToFront !== null &&
          Math.abs(contact.distanceToFront - front.distanceToFront) <= 0.000001)),
  );
  if (!reachedArrival) return transit;
  return { ...transit, arrived: true };
}
