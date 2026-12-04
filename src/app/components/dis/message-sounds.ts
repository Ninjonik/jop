'use client';

import { getBrowserSettings } from '@/lib/dis/browser-settings';

const soundPaths = {
  departureOffer: '/sounds/telephone-pickup.ogg',
  incoming: '/sounds/telephone-ring-iskra.ogg',
  outgoing: '/sounds/telephone-pickup.ogg',
} as const;

/** Plays short local UI cues without making chat delivery depend on audio support. */
export function playMessageSound(kind: keyof typeof soundPaths) {
  if (typeof Audio === 'undefined') return;
  const settings = getBrowserSettings();
  if (
    (kind !== 'outgoing' && !settings.incomingMessageSounds) ||
    (kind === 'outgoing' && !settings.outgoingMessageSounds)
  )
    return;

  const audio = new Audio(soundPaths[kind]);
  audio.volume = settings.messageVolume;
  void (async () => {
    if (settings.speaker && 'setSinkId' in audio)
      await audio.setSinkId(settings.speaker).catch(() => undefined);
    try {
      if (kind === 'departureOffer')
        audio.addEventListener(
          'ended',
          () => {
            void audio.play().catch(() => undefined);
          },
          { once: true },
        );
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

const heardDepartureOffers = new Set<string>();

export function playDepartureOfferSound(id: string) {
  if (heardDepartureOffers.has(id)) return;
  if (heardDepartureOffers.size >= 300) {
    const oldest = heardDepartureOffers.values().next().value;
    if (oldest) heardDepartureOffers.delete(oldest);
  }
  heardDepartureOffers.add(id);
  playMessageSound('departureOffer');
}
