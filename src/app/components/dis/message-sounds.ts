'use client';

import { getBrowserSettings } from '@/lib/dis/browser-settings';

const soundPaths = {
  departureOffer: '/sounds/windows-98-notify.wav',
  actualDeparture: '/sounds/windows_98_tada.mp3',
  incoming: '/sounds/telephone-ring-iskra.ogg',
  outgoing: '/sounds/telephone-pickup.ogg',
} as const;

/** Plays short local UI cues without making chat delivery depend on audio support. */
export function playMessageSound(kind: keyof typeof soundPaths) {
  if (typeof Audio === 'undefined') return;
  const settings = getBrowserSettings();
  if (
    (kind === 'incoming' && !settings.incomingMessageSounds) ||
    (kind === 'outgoing' && !settings.outgoingMessageSounds)
  )
    return;

  const audio = new Audio(soundPaths[kind]);
  audio.volume =
    kind === 'actualDeparture'
      ? settings.actualVolume
      : kind === 'departureOffer'
        ? settings.predictionVolume
        : settings.messageVolume;
  void (async () => {
    if (settings.speaker && 'setSinkId' in audio)
      await audio.setSinkId(settings.speaker).catch(() => undefined);
    try {
      await audio.play();
    } catch (error) {
      if (!(error instanceof DOMException) || error.name !== 'NotAllowedError') return;
      const retry = () => {
        window.removeEventListener('pointerdown', retry);
        window.removeEventListener('keydown', retry);
        void audio.play().catch(() => undefined);
      };
      window.addEventListener('pointerdown', retry, { once: true });
      window.addEventListener('keydown', retry, { once: true });
      setTimeout(() => {
        window.removeEventListener('pointerdown', retry);
        window.removeEventListener('keydown', retry);
      }, 10000);
    }
  })();
}

export function playOnce(id: string, kind: keyof typeof soundPaths) {
  const key = 'dis-sound:' + id;
  const play = () => {
    try {
      const previous = JSON.parse(localStorage.getItem('dis-cues') || '[]') as string[];
      if (previous.includes(key)) return;
      localStorage.setItem('dis-cues', JSON.stringify([...previous.slice(-199), key]));
    } catch {}
    playMessageSound(kind);
  };
  if (typeof navigator !== 'undefined' && navigator.locks)
    void navigator.locks.request('dis-cues', play).catch(play);
  else play();
}
const heardDepartureOffers = new Set<string>();

export function playDepartureOfferSound(
  id: string,
  kind: 'departureOffer' | 'actualDeparture' = 'departureOffer',
) {
  if (heardDepartureOffers.has(id)) return;
  if (heardDepartureOffers.size >= 300) {
    const oldest = heardDepartureOffers.values().next().value;
    if (oldest) heardDepartureOffers.delete(oldest);
  }
  heardDepartureOffers.add(id);
  playOnce(id, kind);
}
