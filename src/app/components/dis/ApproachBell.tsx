'use client';
import { useBrowserSettings } from '@/lib/dis/browser-settings';
import { useTranslation } from '@/lib/i18n/client';
import { getStationDisplayName } from '@/lib/station/display-name';
import type { StationDocument } from '@/lib/station/domain';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { approachSoundPath, playApproachAudio } from './approach-audio';
export function ApproachBell({
  station,
  enabled,
}: {
  station: StationDocument | null;
  enabled: boolean;
}) {
  const settings = useBrowserSettings(),
    t = useTranslation();
  const previous = useRef<{ scope: string; keys: Set<string> } | null>(null);
  const activeApproaches = useRef(new Set<string>());
  const audio = useRef<HTMLAudioElement | null>(null);
  const [approachSequence, setApproachSequence] = useState(0);
  const [ringing, setRinging] = useState<'approach' | 'arrival' | null>(null),
    [blocked, setBlocked] = useState(false);
  useEffect(() => {
    if (!station || !enabled) {
      previous.current = null;
      activeApproaches.current.clear();
      queueMicrotask(() => setRinging(null));
      return;
    }
    const keys = new Set(
      Object.entries(station.runtime.approachBellTokens || {}).map(
        ([block, token]) => block + ':' + token,
      ),
    );
    const scope = station.sessionId + ':' + station.stationId,
      old = previous.current;
    previous.current = { scope, keys };
    if (old && old.scope !== scope) {
      activeApproaches.current.clear();
      queueMicrotask(() => setRinging(null));
    }
    const arrivals = Object.entries(station.runtime.approachBellTokens || {}).filter(([key]) => {
      if (!key.endsWith(':odhlaska')) return false;
      const pieceId = key.slice(0, -':odhlaska'.length);
      return (
        station.layout.pieces[pieceId]?.state.groups.lineblock?.state ===
        'receivingAwaitingConfirmation'
      );
    });
    const newArrival = arrivals.some(
      ([key, token]) => old?.scope !== scope || !old.keys.has(key + ':' + token),
    );
    if (newArrival) queueMicrotask(() => setRinging('arrival'));
    else if (
      old?.scope === scope &&
      [...keys].some((key) => !old.keys.has(key) && !key.includes(':odhlaska:'))
    ) {
      activeApproaches.current = new Set([
        ...[...activeApproaches.current].filter((key) => keys.has(key)),
        ...[...keys].filter((key) => !old.keys.has(key) && !key.includes(':odhlaska:')),
      ]);
      queueMicrotask(() => {
        setApproachSequence((value) => value + 1);
        setRinging('approach');
      });
    } else if (
      old?.scope === scope &&
      activeApproaches.current.size &&
      ![...activeApproaches.current].some((key) => keys.has(key))
    ) {
      activeApproaches.current.clear();
      queueMicrotask(() => setRinging((current) => (current === 'approach' ? null : current)));
    } else if (!arrivals.length)
      queueMicrotask(() => setRinging((current) => (current === 'arrival' ? null : current)));
  }, [station, enabled]);
  useEffect(() => {
    if (!ringing || !enabled) return;
    const sound = new Audio(approachSoundPath);
    sound.loop = ringing === 'arrival';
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
          if (alive) setBlocked(false);
          window.removeEventListener('pointerdown', play);
          window.removeEventListener('keydown', play);
        })
        .catch(() => {
          if (alive) setBlocked(true);
        })
        .finally(() => {
          pending = false;
        });
    };
    if (ringing === 'approach')
      sound.onended = () => {
        if (alive) setRinging((current) => (current === 'approach' ? null : current));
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
  if (!ringing || !enabled || ringing === 'approach') return null;
  return createPortal(
    <div
      role="status"
      className="aero-toolbar"
      style={{ position: 'fixed', bottom: 24, right: 20, zIndex: 10000 }}
    >
      <strong>
        {getStationDisplayName(station?.stationId || '')} · {t('Odhláška')}
      </strong>
      {blocked && (
        <>
          <span>{t('Zvuk je stíšený alebo zablokovaný.')}</span>
          <button
            className="aero-btn"
            onClick={() => {
              if (audio.current)
                void playApproachAudio(audio.current)
                  .then(() => setBlocked(false))
                  .catch(() => setBlocked(true));
            }}
          >
            {t('Prehrať zvuk')}
          </button>
        </>
      )}
      <button
        className="aero-btn"
        onClick={() => {
          activeApproaches.current.clear();
          setRinging(null);
        }}
      >
        {t('Utíšiť')}
      </button>
    </div>,
    document.body,
  );
}
