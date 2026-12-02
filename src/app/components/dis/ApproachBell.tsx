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
  const audio = useRef<HTMLAudioElement | null>(null);
  const [ringing, setRinging] = useState(false),
    [blocked, setBlocked] = useState(false);
  useEffect(() => {
    if (!station || !enabled) {
      previous.current = null;
      queueMicrotask(() => setRinging(false));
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
    if (old && old.scope !== scope) queueMicrotask(() => setRinging(false));
    if (old?.scope === scope && [...keys].some((k) => !old.keys.has(k)))
      queueMicrotask(() => setRinging(true));
  }, [station, enabled]);
  useEffect(() => {
    if (!ringing || !enabled) return;
    const sound = new Audio(approachSoundPath);
    sound.loop = true;
    audio.current = sound;
    let alive = true;
    const play = () =>
      void playApproachAudio(sound)
        .then(() => {
          if (alive) setBlocked(false);
        })
        .catch(() => {
          if (alive) setBlocked(true);
        });
    play();
    // Browsers may block unsolicited sound. Retry on the next real user interaction.
    window.addEventListener('pointerdown', play);
    window.addEventListener('keydown', play);
    return () => {
      alive = false;
      sound.pause();
      sound.removeAttribute('src');
      sound.load();
      audio.current = null;
      window.removeEventListener('pointerdown', play);
      window.removeEventListener('keydown', play);
    };
  }, [ringing, enabled, settings.approachVolume, settings.speaker]);
  if (!ringing || !enabled) return null;
  return createPortal(
    <div
      role="status"
      className="aero-toolbar"
      style={{ position: 'fixed', bottom: 24, right: 20, zIndex: 10000 }}
    >
      <strong>
        {getStationDisplayName(station?.stationId || '')} · {t('Predhláška')}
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
      <button className="aero-btn" onClick={() => setRinging(false)}>
        {t('Utíšiť')}
      </button>
    </div>,
    document.body,
  );
}
