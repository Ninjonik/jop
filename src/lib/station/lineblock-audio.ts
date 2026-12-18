import type { StationDocument } from './domain';

/** Read confirmed snapshots; never infer acoustic events from clicks or polling. */
export function getLineblockAudioState(station: StationDocument) {
  const consent: string[] = [];
  const requests: string[] = [];
  const indications: Record<string, string> = {};
  for (const [id, piece] of Object.entries(station.layout.pieces)) {
    const groups = piece.state.groups;
    const state = groups.lineblock?.state;
    if (piece.type === 'lineblock' && state && state !== 'default') {
      indications[id] = state.replace('AwaitingConfirmation', '');
    } else if (groups.ahConsent && groups.ahFree) {
      const consent = groups.ahConsent.state;
      const free = groups.ahFree.state;
      if ((consent === 'sending' || consent === 'receiving') && free !== 'request')
        indications[id] = consent + ':' + free;
    }
    if (
      piece.type === 'lineblockAhSig' &&
      piece.state.groups.lineblock?.state.startsWith('sending')
    )
      consent.push(id);
    if (piece.type === 'lineblockAhNoSig' && piece.state.groups.ahConsent?.state === 'requested')
      requests.push(id);
  }
  return {
    indications,
    scope: `${station.sessionId}:${station.stationId}`,
    consent: consent.sort(),
    requests: requests.sort(),
  };
}
