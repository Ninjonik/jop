'use client';
import { getBrowserSettings } from '@/lib/dis/browser-settings';

export const lineblockSoundPaths = {
  consent: '/sounds/lineblock-consent-vyzva.wav',
  request: '/sounds/lineblock-request-vyzva-loop.wav',
};

export async function playLineblockAudio(sound: HTMLAudioElement) {
  const settings = getBrowserSettings();
  sound.volume = settings.lineblockVolume;
  if (settings.lineblockVolume <= 0) return;
  if (settings.speaker && 'setSinkId' in sound) await sound.setSinkId(settings.speaker);
  await sound.play();
}
