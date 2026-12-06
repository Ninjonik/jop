import type { StationDocument } from './domain';

/** Read confirmed snapshots; never infer acoustic events from clicks or polling. */
export function getLineblockAudioState(station: StationDocument) {
  const consent: string[] = [];
  const requests: string[] = [];
  for (const [id, piece] of Object.entries(station.layout.pieces)) {
    if (
      piece.type === 'lineblockAhSig' &&
      piece.state.groups.lineblock?.state.startsWith('sending')
    )
      consent.push(id);
    if (piece.type === 'lineblockAhNoSig' && piece.state.groups.ahConsent?.state === 'requested')
      requests.push(id);
  }
  return {
    scope: `${station.sessionId}:${station.stationId}`,
    consent: consent.sort(),
    requests: requests.sort(),
  };
}
