'use client';
import {
  editTime,
  pasteCells,
  stepTime,
  timeValue,
  toggleClock,
  type TimeColumn,
} from '@/lib/dis/gvd-time-edits';
import { sharedClock, timeLocked, type TimetableInput } from '@/lib/dis/timetable';
import { useTranslation } from '@/lib/i18n/client';
import { getStationDisplayName } from '@/lib/station/display-name';
import { useRef, useState, type ClipboardEvent } from 'react';
import { AeroAutocomplete } from '../ui/AeroAutocomplete';
import { GvdClockInput, GvdTimeLock } from './GvdClockInput';

export function GvdStopGrid({
  train,
  stations,
  disabled,
  onChange,
}: {
  train: TimetableInput;
  stations: { stationId: string; name: string }[];
  disabled: boolean;
  onChange: (train: TimetableInput) => void;
}) {
  const t = useTranslation();
  const [showDetails, setShowDetails] = useState(false);
  const [linkedOverride, setLinked] = useState<boolean>();
  const linked = linkedOverride ?? !!train.planning?.consist;
  const [message, setMessage] = useState('');
  const [focused, setFocused] = useState<{ index: number; field: TimeColumn }>({
    index: 0,
    field: 'departure',
  });
  const target =
    focused.index >= train.stops.length ||
    (focused.field === 'dwell' && sharedClock(train, focused.index))
      ? { index: 0, field: 'departure' as const }
      : focused;
  function apply(action: () => TimetableInput) {
    if (disabled) return;
    try {
      const next = action();
      setMessage('');
      onChange(next);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error));
    }
  }
  function paste(
    e: ClipboardEvent<HTMLInputElement>,
    index: number,
    field: 'arrival' | 'departure' | 'track' | 'notes',
  ) {
    const text = e.clipboardData.getData('text');
    if (!text.includes('\t') && !text.includes('\n')) return;
    e.preventDefault();
    apply(() => pasteCells(train, index, field, text));
  }
  function renderTime(index: number, field: TimeColumn, col: number) {
    const hidden =
      (index === 0 && field === 'arrival') ||
      (index === train.stops.length - 1 && field === 'departure');
    const mirror = index > 0 && field === 'departure' && sharedClock(train, index);
    const locked = timeLocked(train, index, field === 'arrival' ? 'arrival' : 'departure');
    const label = (field === 'dwell' ? t('Pobyt') : t(field)) + ' ' + (index + 1);
    const value = timeValue(train, index, field);
    return (
      <div className="gvd-time-cell" data-fixed={locked && !hidden}>
        <GvdClockInput
          label={label}
          cell={`${index}:${col}`}
          value={hidden ? '' : typeof value === 'number' && !Number.isFinite(value) ? 0 : value}
          disabled={
            disabled ||
            hidden ||
            mirror ||
            locked ||
            (field === 'dwell' && sharedClock(train, index))
          }
          onSelect={() => setFocused({ index, field })}
          onPaste={field === 'dwell' ? undefined : (e) => paste(e, index, field)}
          onCommit={(input) => apply(() => editTime(train, index, field, input, linked))}
        />
        {field !== 'dwell' && !hidden && !mirror && (
          <GvdTimeLock
            locked={locked}
            label={(locked ? t('Odomknúť čas') : t('Uzamknúť čas')) + ' · ' + label}
            disabled={disabled}
            onToggle={() => {
              setFocused({ index, field });
              apply(() => toggleClock(train, index, field));
            }}
          />
        )}
      </div>
    );
  }
  const table = useRef<HTMLTableElement>(null);
  const update = (row: number, patch: Partial<TimetableInput['stops'][number]>) =>
    onChange({
      ...train,
      stops: train.stops.map((s, i) =>
        i === row
          ? {
              ...s,
              ...patch,
              ...(row === 0 && patch.departure !== undefined ? { arrival: patch.departure } : {}),
              ...(row === train.stops.length - 1 && patch.arrival !== undefined
                ? { departure: patch.arrival }
                : {}),
            }
          : s,
      ),
    });
  const move = (index: number, delta: number) => {
    const stops = [...train.stops];
    [stops[index], stops[index + delta]] = [stops[index + delta], stops[index]];
    onChange({ ...train, stops });
  };
  return (
    <>
      <div className="gvd-grid-options">
        <label>
          <input
            type="checkbox"
            checked={showDetails}
            onChange={(e) => setShowDetails(e.target.checked)}
          />
          {t('Poznámky a druh zastavenia')}
        </label>
        <label title={t('Posun končí pred prvým uzamknutým časom. Pol minúty zadajte ako 0,5.')}>
          <input
            type="checkbox"
            disabled={disabled}
            checked={linked}
            onChange={(e) => setLinked(e.target.checked)}
          />
          {t('Posúvať aj ďalšie časy')}
        </label>
        <div className="gvd-step-controls">
          <span>
            {getStationDisplayName(train.stops[target.index].station) || target.index + 1} ·{' '}
            {target.field === 'dwell' ? t('Pobyt') : t(target.field)}
          </span>
          {[-1, -0.5, 0.5, 1].map((minutes) => (
            <button
              type="button"
              className="aero-btn"
              key={minutes}
              disabled={
                disabled ||
                timeLocked(
                  train,
                  target.index,
                  target.field === 'arrival' ? 'arrival' : 'departure',
                ) ||
                (target.field === 'dwell' &&
                  Number(timeValue(train, target.index, 'dwell')) + minutes < 0)
              }
              onClick={() =>
                apply(() => stepTime(train, target.index, target.field, minutes, linked))
              }
            >
              {(minutes > 0 ? '+' : '−') + (Math.abs(minutes) === 1 ? '1 min' : '30 s')}
            </button>
          ))}
        </div>
      </div>
      {message && (
        <div role="alert" className="gvd-time-warning">
          {t(message)}
        </div>
      )}
      <div className="gvd-grid-scroll gvd-simple-grid">
        <table
          className="aero-grid gvd-sheet"
          ref={table}
          onKeyDown={(e) => {
            const input = e.target as HTMLInputElement;
            if (
              !['Enter', 'ArrowUp', 'ArrowDown'].includes(e.key) ||
              input.tagName !== 'INPUT' ||
              !input.dataset.cell
            )
              return;
            const [row, column] = input.dataset.cell.split(':').map(Number);
            const direction = e.key === 'ArrowUp' ? -1 : 1;
            for (let i = row + direction; i >= 0 && i < train.stops.length; i += direction) {
              const next = table.current?.querySelector<HTMLInputElement>(
                `input[data-cell="${i}:${column}"]:not(:disabled)`,
              );
              if (!next) continue;
              e.preventDefault();
              next.focus();
              next.select();
              return;
            }
            if (e.key === 'Enter') {
              e.preventDefault();
              input.blur();
            }
          }}
        >
          <thead>
            <tr>
              {[
                'Dopravňa',
                'Príchod',
                'Pobyt',
                'Odchod',
                'Koľaj',
                'Druh zastavenia',
                'Poznámky',
                'Úpravy',
              ]
                .filter((label) => showDetails || !['Druh zastavenia', 'Poznámky'].includes(label))
                .map((s) => (
                  <th key={s}>{t(s)}</th>
                ))}
            </tr>
          </thead>
          <tbody>
            {train.stops.map((stop, index) => (
              <tr key={index}>
                <td>
                  <span className="gvd-row-number">{index + 1}</span>
                  <AeroAutocomplete
                    stationGroups
                    portal
                    disabled={disabled}
                    label={t('Stanica {0}', index + 1)}
                    value={getStationDisplayName(
                      stations.find((s) => s.stationId === stop.station)?.name || stop.station,
                    )}
                    options={stations.map((s) => ({
                      value: s.stationId,
                      label: getStationDisplayName(s.name),
                    }))}
                    onInput={(value) => {
                      const match = stations.find(
                        (s) =>
                          s.name.toLocaleLowerCase('sk') === value.trim().toLocaleLowerCase('sk'),
                      );
                      if (!disabled) update(index, { station: match?.stationId || value });
                    }}
                    onSelect={(o) => {
                      if (!disabled) update(index, { station: o.value });
                    }}
                  />
                </td>
                {(['arrival', 'dwell', 'departure', 'track', 'kind', 'notes'] as const).map(
                  (field, col) =>
                    !showDetails && (field === 'kind' || field === 'notes') ? null : (
                      <td key={field}>
                        {field === 'dwell' || field === 'arrival' || field === 'departure' ? (
                          renderTime(index, field, col)
                        ) : field === 'kind' ? (
                          <select
                            className="aero-select"
                            disabled={
                              disabled ||
                              timeLocked(train, index, 'arrival') ||
                              timeLocked(train, index, 'departure')
                            }
                            value={stop.kind || 'stop'}
                            aria-label={t('Druh zastavenia')}
                            onChange={(e) =>
                              update(index, {
                                kind: e.target.value as 'stop' | 'pass' | 'operational',
                                ...(e.target.value === 'pass' ? { departure: stop.arrival } : {}),
                              })
                            }
                          >
                            {['stop', 'pass', 'operational'].map((s, i) => (
                              <option key={s} value={s}>
                                {t(['Zastavenie', 'Prejazd', 'Dopravný pobyt'][i])}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <input
                            className="aero-input"
                            disabled={disabled}
                            data-cell={`${index}:${col}`}
                            aria-label={`${t(field)} ${index + 1}`}
                            placeholder="—"
                            value={stop[field] || ''}
                            onChange={(e) => update(index, { [field]: e.target.value })}
                            onPaste={(e) => paste(e, index, field)}
                          />
                        )}
                      </td>
                    ),
                )}
                <td>
                  <div className="gvd-row-actions">
                    <button
                      className="aero-btn"
                      disabled={disabled || index === 0}
                      title={t('Vyššie')}
                      onClick={() => move(index, -1)}
                    >
                      ↑
                    </button>
                    <button
                      className="aero-btn"
                      disabled={disabled || index === train.stops.length - 1}
                      title={t('Nižšie')}
                      onClick={() => move(index, 1)}
                    >
                      ↓
                    </button>
                    <button
                      className="aero-btn"
                      disabled={disabled || train.stops.length >= 100}
                      onClick={() =>
                        onChange({
                          ...train,
                          stops: [
                            ...train.stops.slice(0, index + 1),
                            {
                              station: '',
                              arrival: stop.departure,
                              departure: stop.departure,
                              track: '',
                            },
                            ...train.stops.slice(index + 1),
                          ],
                        })
                      }
                    >
                      {t('Vložiť')}
                    </button>
                    <button
                      className="aero-btn"
                      disabled={disabled || train.stops.length <= 2}
                      onClick={() =>
                        onChange({ ...train, stops: train.stops.filter((_, i) => i !== index) })
                      }
                    >
                      {t('Odstrániť')}
                    </button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
