'use client';
import { getBrowserSettings } from '@/lib/dis/browser-settings';

export const lineblockSoundPaths = {
  consent: '/sounds/lineblock-consent-vyzva.wav',
  request: '/sounds/lineblock-request-vyzva-continuous.wav',
};

export async function playLineblockAudio(sound: HTMLAudioElement) {
  const settings = getBrowserSettings();
  sound.volume = settings.lineblockVolume;
  if (settings.lineblockVolume <= 0) return;
  if (settings.speaker && 'setSinkId' in sound) await sound.setSinkId(settings.speaker);
  await sound.play();
}

/** BufferSource looping is sample-continuous: no media-element seek/restart gap. */
export function createLineblockRequestPlayer() {
  if (typeof AudioContext === 'undefined') {
    const sound = new Audio(lineblockSoundPaths.request);
    sound.loop = true;
    return {
      play: () => playLineblockAudio(sound),
      stop: () => {
        sound.pause();
        sound.removeAttribute('src');
        sound.load();
      },
    };
  }
  let context: AudioContext | undefined;
  let source: AudioBufferSourceNode | undefined;
  let gain: GainNode | undefined;
  let loading: Promise<void> | undefined;
  let stopped = false;
  const abort = new AbortController();
  return {
    async play() {
      if (stopped) return;
      const settings = getBrowserSettings();
      context ??= new AudioContext();
      gain ??= context.createGain();
      gain.gain.value = settings.lineblockVolume;
      if (settings.lineblockVolume <= 0) return;
      const output = context as AudioContext & { setSinkId?: (id: string) => Promise<void> };
      if (settings.speaker && output.setSinkId) await output.setSinkId(settings.speaker);
      await context.resume();
      if (stopped) return;
      if (!loading) {
        const owner = context,
          amplifier = gain;
        loading = (async () => {
          const response = await fetch(lineblockSoundPaths.request, { signal: abort.signal });
          if (!response.ok) throw new Error('Lineblock sound could not be loaded.');
          const buffer = await owner.decodeAudioData(await response.arrayBuffer());
          if (stopped) return;
          source = owner.createBufferSource();
          source.buffer = buffer;
          source.loop = true;
          source.connect(amplifier);
          amplifier.connect(owner.destination);
          source.start();
        })().catch((error: unknown) => {
          loading = undefined;
          throw error;
        });
      }
      await loading;
    },
    stop() {
      if (stopped) return;
      stopped = true;
      abort.abort();
      source?.stop();
      source?.disconnect();
      gain?.disconnect();
      void context?.close().catch(() => undefined);
    },
  };
}
