import type { SessionDocument, StationDocument } from '../station/domain';
import { isAhLineblockPieceType, isLineblockPieceType } from '../station/layout';
import type { EddEntry } from './edd';

export type BlockMethod = 'telephone' | 'rpb' | 'ah' | 'unknown';
export type BlockTrain = {
  trainNumber: string;
  timetableId?: string | null;
  fromStation: string;
  toStation: string;
  enteredAt: string;
  releaseMethod?: 'rpb' | 'ah';
};
export type BlockClearance = Omit<BlockTrain, 'trainNumber'> & {
  trainNumber: string | null;
  id: string;
  linkId: string;
  at: string;
  date: string;
  time: string;
  method: 'rpb' | 'ah';
};
/** No linked equipment means telephone documentation; ambiguous parallel equipment is never guessed. */
export function blockMethod(
  session: SessionDocument,
  stations: StationDocument[],
  from: string,
  to: string,
): BlockMethod {
  const links = Object.values(session.topology.lineblockLinks).filter(
    (l) =>
      (l.a.stationId === from && l.b.stationId === to) ||
      (l.b.stationId === from && l.a.stationId === to),
  );
  if (!links.length) return 'telephone';
  const methods = links.map((l) => {
    const a = stations.find((s) => s.stationId === l.a.stationId)?.layout.pieces[l.a.pieceId]?.type;
    const b = stations.find((s) => s.stationId === l.b.stationId)?.layout.pieces[l.b.pieceId]?.type;
    if (a && !b)
      return isAhLineblockPieceType(a) ? 'ah' : isLineblockPieceType(a) ? 'rpb' : 'unknown';
    if (b && !a)
      return isAhLineblockPieceType(b) ? 'ah' : isLineblockPieceType(b) ? 'rpb' : 'unknown';
    if (!a || !b) return 'unknown';
    if (isAhLineblockPieceType(a) && isAhLineblockPieceType(b)) return 'ah';
    if (
      isLineblockPieceType(a) &&
      isLineblockPieceType(b) &&
      !isAhLineblockPieceType(a) &&
      !isAhLineblockPieceType(b)
    )
      return 'rpb';
    return 'unknown';
  });
  return methods.every((m) => m === methods[0]) ? (methods[0] as BlockMethod) : 'unknown';
}
export function projectBlockClearances(
  records: EddEntry[],
  events: BlockClearance[],
  operatingDate: string,
): EddEntry[] {
  if (!events.length) return records;
  const result = [...records];
  const byTrain = new Map<string, number[]>();
  records.forEach((r, index) => {
    const key = r.stationId + ':' + r.trainNumber;
    byTrain.set(key, [...(byTrain.get(key) || []), index]);
  });
  for (const event of events) {
    if (event.date !== operatingDate || !event.trainNumber) continue;
    for (const station of [event.fromStation, event.toStation]) {
      const candidates: number[] = (byTrain.get(station + ':' + event.trainNumber) || []).filter(
        (i) => !event.timetableId || result[i].timetableId === event.timetableId,
      );
      if (candidates.length !== 1) continue;
      const index = candidates[0],
        record = result[index];
      const side = event.toStation === station ? 'arrival' : 'departure';
      const neighbour = record.neighbourStations?.[side];
      if (neighbour && neighbour !== (side === 'arrival' ? event.fromStation : event.toStation))
        continue;
      const old = record.journal?.[side]?.clearanceAt;
      if (old && old.at > event.at) continue;
      result[index] = {
        ...record,
        journal: {
          ...record.journal,
          [side]: {
            ...record.journal?.[side],
            clearanceAt: {
              value: event.time,
              date: event.date,
              at: event.at,
              source: 'block:' + event.id,
            },
          },
        },
      };
    }
  }
  return result;
}
