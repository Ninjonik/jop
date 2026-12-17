'use client';
import { getBrowserSettings } from '@/lib/dis/browser-settings';

const soundPaths = {
  departureOffer: '/sounds/windows-98-notify.wav',
  incoming: '/sounds/telephone-ring-iskra.ogg',
  outgoing: '/sounds/telephone-pickup.ogg',
} as const;
type Cue = keyof typeof soundPaths;
const pending = new Map<string, () => void>();
const recent = new Set<string>();
const playing = new Set<HTMLAudioElement>();

function retryAfterGesture() {
  window.removeEventListener('pointerdown', retryAfterGesture);
  window.removeEventListener('keydown', retryAfterGesture);
  const retry = [...pending.values()];
  pending.clear();
  for (const play of retry) play();
}

async function playCue(kind: Cue, key: string, retry: () => void) {
  if (typeof Audio === 'undefined') return false;
  const settings = getBrowserSettings();
  const volume = kind === 'departureOffer' ? settings.predictionVolume : settings.messageVolume;
  if (
    !volume ||
    (kind === 'incoming' && !settings.incomingMessageSounds) ||
    (kind === 'outgoing' && !settings.outgoingMessageSounds)
  )
    return true;
  const audio = new Audio(soundPaths[kind]);
  audio.volume = volume;
  const release = () => playing.delete(audio);
  audio.onended = audio.onerror = release;
  playing.add(audio);
  try {
    if (settings.speaker && 'setSinkId' in audio)
      await audio.setSinkId(settings.speaker).catch(() => undefined);
    await audio.play();
    return true;
  } catch (error) {
    release();
    if (
      error instanceof Error &&
      error.name === 'NotAllowedError' &&
      typeof window !== 'undefined'
    ) {
      pending.set(key, retry);
      window.addEventListener('pointerdown', retryAfterGesture);
      window.addEventListener('keydown', retryAfterGesture);
      window.setTimeout(() => {
        if (pending.get(key) === retry) pending.delete(key);
      }, 60000);
    }
    return false;
  }
}

export function playMessageSound(kind: Cue) {
  void playCue(kind, kind, () => playMessageSound(kind)).catch(() => undefined);
}

// EDD polling, the journal and chat can deliver the same event. Only commit
// its ID after playback starts so a blocked tab cannot silence another one.
export function playOnce(id: string, kind: Cue) {
  const key = 'dis-sound:' + id;
  if (recent.has(key) || pending.has(key)) return;
  const play = async () => {
    if (recent.has(key) || pending.has(key)) return;
    let previous: string[] = [];
    try {
      const data = JSON.parse(localStorage.getItem('dis-cues') || '[]');
      if (Array.isArray(data)) previous = data;
    } catch {}
    if (previous.includes(key)) return;
    if (recent.size >= 300) recent.delete(recent.values().next().value!);
    recent.add(key);
    if (!(await playCue(kind, key, () => playOnce(id, kind)).catch(() => false))) {
      recent.delete(key);
      return;
    }
    try {
      localStorage.setItem('dis-cues', JSON.stringify([...previous.slice(-199), key]));
    } catch {}
  };
  if (typeof navigator !== 'undefined' && navigator.locks)
    void navigator.locks.request('dis-cues', play).catch(play);
  else void play();
}
export function playDepartureOfferSound(id: string) {
  playOnce(id, 'departureOffer');
}
