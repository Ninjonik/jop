'use client';
import { useBrowserSettings } from '@/lib/dis/browser-settings';
import { useTranslation } from '@/lib/i18n/client';
import type { StationDocument } from '@/lib/station/domain';
import { getLineblockAudioState } from '@/lib/station/lineblock-audio';
import { useEffect, useRef, useState } from 'react';
import {
  createLineblockRequestPlayer,
  lineblockSoundPaths,
  playLineblockAudio,
} from './lineblock-audio';

export function LineblockBuzzer({
  station,
  enabled,
}: {
  station: StationDocument | null;
  enabled: boolean;
}) {
  const settings = useBrowserSettings();
  const t = useTranslation();
  const previous = useRef<ReturnType<typeof getLineblockAudioState> | null>(null);
  const oneShot = useRef<HTMLAudioElement | null>(null);
  const [blocked, setBlocked] = useState<'consent' | 'request' | null>(null);
  const retry = useRef<(() => void) | null>(null);
  const current = station && enabled ? getLineblockAudioState(station) : null;
  const requestKey = current?.requests.join(':') ?? '';
  const scope = current?.scope ?? '';

  useEffect(() => {
    const old = previous.current;
    previous.current = current;
    if (!current || old?.scope !== current.scope) {
      oneShot.current?.pause();
      oneShot.current = null;
      queueMicrotask(() => setBlocked(null));
      return;
    }
    if (oneShot.current) {
      oneShot.current.volume = settings.lineblockVolume;
      if (settings.lineblockVolume <= 0) oneShot.current.pause();
    }
    // Compare confirmed lamps in the same station. Never ring on initial load.
    const changed = Object.entries(current.indications).some(
      ([id, state]) => old.indications[id] !== undefined && old.indications[id] !== state,
    );
    if (
      settings.lineblockVolume > 0 &&
      (changed || current.consent.some((id) => !old.consent.includes(id)))
    ) {
      oneShot.current?.pause();
      const sound = new Audio(lineblockSoundPaths.consent);
      oneShot.current = sound;
      void playLineblockAudio(sound)
        .then(() => {
          if (oneShot.current !== sound) sound.pause();
          else setBlocked(null);
        })
        .catch(() => {
          if (oneShot.current === sound) setBlocked('consent');
        });
    }
  });

  useEffect(() => {
    if (!scope || !requestKey || settings.lineblockVolume <= 0) return;
    const sound = createLineblockRequestPlayer();
    let active = true;
    const play = () => {
      if (!active) return;
      void sound
        .play()
        .then(() => {
          if (active) setBlocked(null);
          else sound.stop();
        })
        .catch(() => {
          if (active) setBlocked('request');
        });
    };
    retry.current = play;
    play();
    window.addEventListener('pointerdown', play);
    window.addEventListener('keydown', play);
    return () => {
      active = false;
      sound.stop();
      retry.current = null;
      window.removeEventListener('pointerdown', play);
      window.removeEventListener('keydown', play);
    };
  }, [scope, requestKey, settings.lineblockVolume, settings.speaker]);

  useEffect(
    () => () => {
      oneShot.current?.pause();
      oneShot.current = null;
    },
    [],
  );
  if (
    !enabled ||
    !scope ||
    !blocked ||
    settings.lineblockVolume <= 0 ||
    (blocked === 'request' && !requestKey)
  )
    return null;
  return (
    <div role="status" className="aero-toolbar">
      {t('Zvuk traťového bzučiaka je zablokovaný.')}
      <button
        className="aero-btn"
        onClick={() => {
          if (retry.current) retry.current();
          else if (oneShot.current) {
            const sound = oneShot.current;
            void playLineblockAudio(sound)
              .then(() => {
                if (oneShot.current !== sound) sound.pause();
                else setBlocked(null);
              })
              .catch(() => {
                if (oneShot.current === sound) setBlocked('consent');
              });
          }
        }}
      >
        {t('Prehrať zvuk')}
      </button>
    </div>
  );
}
