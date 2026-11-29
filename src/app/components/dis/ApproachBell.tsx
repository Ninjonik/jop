'use client';
import { useBrowserSettings } from '@/lib/dis/browser-settings';
import { useTranslation } from '@/lib/i18n/client';
import type { StationDocument } from '@/lib/station/domain';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

export function ApproachBell({
  station,
  enabled,
}: {
  station: StationDocument | null;
  enabled: boolean;
}) {
  const settings = useBrowserSettings();
  const t = useTranslation();
  const previous = useRef<{ scope: string; keys: Set<string> } | null>(null);
  const audio = useRef<HTMLAudioElement | null>(null);
  const [ringing, setRinging] = useState(false);
  useEffect(() => {
    if (!station || !enabled) {
      previous.current = null;
      return;
    }
    const keys = new Set(
        Object.entries(station.runtime.approachBellTokens || {}).map(
          ([block, token]) => block + ':' + token,
        ),
      ),
      scope = station.sessionId + ':' + station.stationId;
    const old = previous.current;
    previous.current = { scope, keys };
    // Initial subscriptions/reconnections are a baseline, not a new train.
    if (old && old.scope !== scope) setRinging(false);
    if (old?.scope === scope && [...keys].some((k) => !old.keys.has(k))) setRinging(true);
  }, [station, enabled]);
  useEffect(() => {
    if (!ringing || !enabled || settings.approachVolume <= 0) return;
    const sound = new Audio('/sounds/predhlaska-sekule.wav');
    audio.current = sound;
    sound.loop = true;
    sound.volume = settings.approachVolume;
    void sound.play().catch(() => {});
    return () => {
      sound.pause();
      audio.current = null;
    };
  }, [ringing, enabled, settings.approachVolume]);
  useEffect(
    () => () => {
      audio.current?.pause();
    },
    [],
  );
  if (!ringing || !enabled) return null;
  return createPortal(
    <div
      role="status"
      className="aero-toolbar"
      style={{ position: 'fixed', bottom: 20, right: 20, zIndex: 10000 }}
    >
      <span>{station?.stationId}</span>
      <strong>{t('Predhláška')}</strong>
      <button className="aero-btn" onClick={() => setRinging(false)}>
        {t('Utíšiť')}
      </button>
    </div>,
    document.body,
  );
}
