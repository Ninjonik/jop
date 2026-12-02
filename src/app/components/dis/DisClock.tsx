'use client';
import { AeroIcon } from '@/app/components/ui/AeroIcon';
import { ActionFeedback } from '@/app/components/ui/DispatcherFeedback';
import { disFetch } from '@/lib/dis/api-client';
import {
  defaultGameClock,
  gameClockSecond,
  offsetForTarget,
  operatingClockParts,
  type GameClockSettings,
} from '@/lib/dis/clock';
import { useSessionClock } from '@/lib/dis/use-session-clock';
import { useLocaleTag, useTranslation } from '@/lib/i18n/client';
import { useState } from 'react';
import { GvdDialog } from './GvdDialog';

export function DisClock({ sessionId = '' }: { sessionId?: string }) {
  const t = useTranslation();
  const locale = useLocaleTag();
  const { clock, now, error } = useSessionClock(sessionId);
  const offset = clock?.offsetMinutes || 0;
  const shown = operatingClockParts(offset, now);
  const unavailable = !!sessionId && !clock;
  const date = new Date(shown.date + 'T12:00:00Z').toLocaleDateString(locale, { timeZone: 'UTC' });

  return (
    <div
      className="dis-operating-clock"
      title={t(error || (sessionId ? 'Prevádzkový čas relácie' : 'Reálny čas – Bratislava'))}
    >
      <time dateTime={unavailable ? undefined : shown.date + 'T' + shown.time}>
        {unavailable ? '—:—:—' : shown.time}
      </time>
      <small>
        {unavailable ? '—' : date}
        {offset ? ` · ${offset > 0 ? '+' : ''}${offset / 60} h` : ''}
      </small>
      <ActionFeedback message={error ? t('Čas sa nepodarilo overiť.') : null} error />
    </div>
  );
}

export function DisClockOffsetButton({
  sessionId = '',
  canManage = false,
}: {
  sessionId?: string;
  canManage?: boolean;
}) {
  const t = useTranslation();
  const { clock, now, refresh } = useSessionClock(sessionId);
  const [open, setOpen] = useState(false),
    [minutes, setMinutes] = useState(0),
    [game, setGame] = useState<GameClockSettings>(defaultGameClock),
    [busy, setBusy] = useState(false),
    [failure, setFailure] = useState('');
  const gameSecond = gameClockSecond(game, minutes, now);
  const gameTime =
    gameSecond === undefined ? '—' : new Date(gameSecond * 1000).toISOString().slice(11, 19);
  async function save() {
    if (busy) return;
    setBusy(true);
    setFailure('');
    try {
      await disFetch('/api/dis/session-clock', {
        method: 'POST',
        body: JSON.stringify({ sessionId, offsetMinutes: minutes, gameClock: game }),
      });
      await refresh();
      setOpen(false);
    } catch (e) {
      setFailure(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }
  if (!sessionId || !canManage) return null;
  return (
    <>
      <button
        className="aero-btn"
        disabled={!clock}
        title={t('Hodiny relácie a herný čas')}
        onClick={() => {
          setMinutes(clock?.offsetMinutes || 0);
          setGame(clock?.gameClock || defaultGameClock);
          setFailure('');
          setOpen(true);
        }}
      >
        <AeroIcon name="settings" />
        {t('Posun času')}
      </button>
      {open && (
        <GvdDialog
          title={t('Hodiny relácie a herný čas')}
          compact
          onClose={() => {
            if (!busy) setOpen(false);
          }}
        >
          <div className="dis-clock-settings">
            <p>
              {t(
                'Prevádzkový čas riadi EDD, TPV a cestovné poriadky. Herný čas riadi osvetlenie v Robloxe. Uložený GVD sa neprepisuje.',
              )}
            </p>
            <div className="edd-toolbar">
              <span>
                {t('Reálny čas – Bratislava')}: <strong>{operatingClockParts(0, now).time}</strong>
              </span>
              <span>
                {t('Prevádzkový čas relácie')}:{' '}
                <strong>{operatingClockParts(minutes, now).time}</strong>
              </span>
              <span>
                {t('Herný čas')}: <strong>{gameTime}</strong>
              </span>
            </div>
            <fieldset disabled={busy}>
              <legend>{t('Prevádzkový čas relácie')}</legend>
              <label>
                {t('Posun (min)')}{' '}
                <input
                  className="aero-input"
                  type="number"
                  min={-2880}
                  max={2880}
                  step={1}
                  value={minutes}
                  onChange={(e) => setMinutes(Number(e.target.value))}
                />
              </label>
              <label>
                {t('Nastaviť čas teraz')}{' '}
                <input
                  className="aero-input"
                  type="time"
                  value={
                    operatingClockParts(Number.isFinite(minutes) ? minutes : 0, now).minuteTime
                  }
                  onChange={(e) => {
                    if (e.target.value) setMinutes(offsetForTarget(e.target.value, now));
                  }}
                />
              </label>
              <div className="gvd-action-row">
                {[-60, -30, 30, 60].map((n) => (
                  <button
                    key={n}
                    className="aero-btn"
                    onClick={() => setMinutes((v) => Math.max(-2880, Math.min(2880, v + n)))}
                  >
                    {n > 0 ? '+' : ''}
                    {n} min
                  </button>
                ))}
                <button className="aero-btn" onClick={() => setMinutes(0)}>
                  {t('Použiť reálny čas')}
                </button>
              </div>
              <p>
                {t('Dátum')}: {operatingClockParts(minutes, now).date}
              </p>
            </fieldset>
            <fieldset disabled={busy}>
              <legend>{t('Herný čas')}</legend>
              <select
                className="aero-select"
                aria-label={t('Herný čas')}
                value={game.mode}
                onChange={(e) =>
                  setGame({ ...game, mode: e.target.value as GameClockSettings['mode'] })
                }
              >
                <option value="operating">{t('Podľa prevádzkového času')}</option>
                <option value="independent">{t('Vlastný posun od reálneho času')}</option>
                <option value="fixed">{t('Pevný herný čas')}</option>
                <option value="unchanged">{t('Nemení herný čas')}</option>
              </select>
              {game.mode === 'independent' && (
                <label>
                  {t('Posun (min)')}{' '}
                  <input
                    className="aero-input"
                    type="number"
                    min={-1440}
                    max={1440}
                    value={game.offsetMinutes}
                    onChange={(e) => setGame({ ...game, offsetMinutes: Number(e.target.value) })}
                  />
                </label>
              )}
              {(game.mode === 'fixed' || game.mode === 'independent') && (
                <label>
                  {t('Nastaviť čas teraz')}{' '}
                  <input
                    className="aero-input"
                    type="time"
                    value={gameTime.slice(0, 5)}
                    onChange={(e) => {
                      if (e.target.value)
                        setGame({
                          ...game,
                          offsetMinutes: offsetForTarget(e.target.value, now),
                          secondOfDay:
                            Number(e.target.value.slice(0, 2)) * 3600 +
                            Number(e.target.value.slice(3)) * 60,
                        });
                    }}
                  />
                </label>
              )}
            </fieldset>
            <div className="gvd-action-row">
              <button
                disabled={busy}
                className="aero-btn"
                onClick={() => setGame({ ...game, mode: 'operating' })}
              >
                {t('Zjednotiť hodiny')}
              </button>
            </div>
            <p>
              {t(
                'Termíny šícht a prihlášky zostávajú v reálnom čase. Roblox potrebuje aktualizovaný JOP Bridge.',
              )}
            </p>
            <div className="gvd-action-row">
              <button
                className="aero-btn"
                disabled={
                  busy ||
                  !Number.isInteger(minutes) ||
                  Math.abs(minutes) > 2880 ||
                  !Number.isInteger(game.offsetMinutes) ||
                  Math.abs(game.offsetMinutes) > 1440
                }
                onClick={() => void save()}
              >
                <AeroIcon name="save" />
                {t('Použiť posun')}
              </button>
            </div>
            <ActionFeedback message={t(failure)} error />
          </div>
        </GvdDialog>
      )}
    </>
  );
}
