'use client';
import { useBrowserSettings } from '@/lib/dis/browser-settings';
import type { StationDocument } from '@/lib/station/domain';
import { useEffect, useRef, useState } from 'react';
import { approachSoundPath, playApproachAudio } from './approach-audio';
export function ApproachBell({
  station,
  enabled,
}: {
  station: StationDocument | null;
  enabled: boolean;
}) {
  const settings = useBrowserSettings();
  const previous = useRef<{ scope: string; keys: Set<string> } | null>(null);
  const activeApproaches = useRef(new Set<string>());
  const audio = useRef<HTMLAudioElement | null>(null);
  const [approachSequence, setApproachSequence] = useState(0);
  const [ringing, setRinging] = useState(false);
  useEffect(() => {
    if (!station || !enabled) {
      previous.current = null;
      activeApproaches.current.clear();
      queueMicrotask(() => setRinging(false));
      return;
    }
    const keys = new Set(
      Object.entries(station.runtime.approachBellTokens || {})
        .filter(([block]) => !block.endsWith(':odhlaska'))
        .map(([block, token]) => block + ':' + token),
    );
    const scope = station.sessionId + ':' + station.stationId,
      old = previous.current;
    previous.current = { scope, keys };
    if (old && old.scope !== scope) {
      activeApproaches.current.clear();
      queueMicrotask(() => setRinging(false));
    }
    // RPB acknowledgement eligibility is a lamp state, never a predhláška.
    if (old?.scope === scope && [...keys].some((key) => !old.keys.has(key))) {
      activeApproaches.current = new Set([
        ...[...activeApproaches.current].filter((key) => keys.has(key)),
        ...[...keys].filter((key) => !old.keys.has(key)),
      ]);
      queueMicrotask(() => {
        setApproachSequence((value) => value + 1);
        setRinging(true);
      });
    } else if (
      old?.scope === scope &&
      activeApproaches.current.size &&
      ![...activeApproaches.current].some((key) => keys.has(key))
    ) {
      activeApproaches.current.clear();
      queueMicrotask(() => setRinging(false));
    }
  }, [station, enabled]);
  useEffect(() => {
    if (!ringing || !enabled) return;
    const sound = new Audio(approachSoundPath);
    sound.loop = false;
    audio.current = sound;
    let alive = true,
      started = false,
      pending = false;
    const play = () => {
      if (!alive || started || pending) return;
      pending = true;
      void playApproachAudio(sound)
        .then(() => {
          started = true;
          window.removeEventListener('pointerdown', play);
          window.removeEventListener('keydown', play);
        })
        .catch(() => undefined)
        .finally(() => {
          pending = false;
        });
    };
    sound.onended = () => {
      if (alive) setRinging(false);
    };
    play();
    // Browsers may block unsolicited sound. Retry on the next real user interaction.
    window.addEventListener('pointerdown', play);
    window.addEventListener('keydown', play);
    return () => {
      alive = false;
      sound.onended = null;
      sound.pause();
      sound.removeAttribute('src');
      sound.load();
      audio.current = null;
      window.removeEventListener('pointerdown', play);
      window.removeEventListener('keydown', play);
    };
  }, [ringing, enabled, approachSequence]);
  useEffect(() => {
    const sound = audio.current;
    if (!sound) return;
    sound.volume = settings.approachVolume;
    if ('setSinkId' in sound) void sound.setSinkId(settings.speaker || '').catch(() => undefined);
  }, [settings.approachVolume, settings.speaker]);
  return null;
}
