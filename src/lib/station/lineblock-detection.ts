import { tiles } from '@/app/data/tiles';
import type { SessionDocument, StationDocument } from './domain';
import { getLineblockPremainLinksFromLayout } from './layout';
import { getApproachDetectionSections, getPremainEntryLinks } from './routes';

/** Detection belongs to a boundary, independently of operational track names. */
export function lineblockDetectionSections(station: StationDocument, lineblockPieceId: string) {
  const authored = station.layout.pieces[lineblockPieceId]?.lineblockDetection;
  const premain = getLineblockPremainLinksFromLayout(station.layout)[lineblockPieceId];
  const entryId = premain
    ? getPremainEntryLinks(station, tiles).get(premain.premainSignalPieceId)
    : undefined;
  const issues: string[] = [];
  let linePieceIds: string[] = [];
  if (authored) {
    linePieceIds = authored.linePieceIds;
  } else if (premain && entryId) {
    const approach = getApproachDetectionSections(station, entryId, tiles);
    if (approach) linePieceIds = approach;
    else issues.push('Nejednoznačná geometria prichádzajúcej trate. Priraďte úseky výslovne.');
  }
  const arrivalPieceIds = authored
    ? authored.arrivalPieceIds
    : ((entryId ? getApproachDetectionSections(station, entryId, tiles, true) : null) ??
      Object.keys(station.layout.pieces).filter((id) => {
        const piece = station.layout.pieces[id];
        return piece.type.startsWith('track') && !!piece.trackLabel?.trim();
      }));
  if (!linePieceIds.length) issues.push('Chýbajú úseky prichádzajúcej trate.');
  if (!arrivalPieceIds.length) issues.push('Chýbajú úseky za hranicou dopravne.');
  for (const id of [...linePieceIds, ...arrivalPieceIds]) {
    if (!station.layout.pieces[id]?.state.groups.occupation)
      issues.push(`Priradený úsek ${id} chýba alebo nemá detekciu obsadenia.`);
  }
  if (linePieceIds.some((id) => arrivalPieceIds.includes(id)))
    issues.push('Úsek nemôže byť súčasne traťou aj úsekom za jej hranicou.');
  return {
    linePieceIds,
    arrivalPieceIds,
    issues,
    explicit: !!authored,
    lineAssignmentValid:
      linePieceIds.length > 0 &&
      linePieceIds.every(
        (id) =>
          !!station.layout.pieces[id]?.state.groups.occupation && !arrivalPieceIds.includes(id),
      ),
  };
}

/** Missing reports are unknown, never a clear track circuit. All traversals must clear. */
export function detectedLineClearance(
  station: StationDocument,
  session: SessionDocument,
  lineblockPieceId: string,
  since: string,
) {
  const sections = lineblockDetectionSections(station, lineblockPieceId);
  if (!sections.lineAssignmentValid) return false;
  return sections.linePieceIds.every((pieceId) => {
    const reports = Object.values(session.runtime.physicalOccupations).filter(
      (report) => report.stationId === station.stationId && report.pieceId === pieceId,
    );
    return (
      reports.length > 0 &&
      reports.every(
        (report) => !report.occupied && Date.parse(report.observedAt) > Date.parse(since),
      )
    );
  });
}
