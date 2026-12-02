'use client';
import { getBrowserSettings } from '@/lib/dis/browser-settings';
/** A user-gesture test and live bell use the same local asset, volume and output device. */
export async function playApproachAudio(sound: HTMLAudioElement) {
  const settings = getBrowserSettings();
  sound.volume = settings.approachVolume;
  if (settings.approachVolume <= 0) throw new Error('Predhláška je stíšená v nastaveniach.');
  if (settings.speaker && 'setSinkId' in sound) await sound.setSinkId(settings.speaker);
  await sound.play();
}
export const approachSoundPath = '/sounds/predhlaska-sekule.wav';
