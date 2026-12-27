'use client';
import { parseCompactClock } from '@/lib/dis/clock';
import type { RailwayLine } from '@/lib/dis/lines';
import { splineLineId, splinePass, splinePoint } from '@/lib/dis/spline-line';
import { estimateJourney, splinePattern, withConsist } from '@/lib/dis/spline-planning';
import {
  consistName,
  engineCodes,
  splineStock,
  wagonCodes,
  type Consist,
  type WagonCode,
} from '@/lib/dis/spline-stock';
import { type TimetableInput } from '@/lib/dis/timetable';
import { useTranslation } from '@/lib/i18n/client';
import { getStationDisplayName } from '@/lib/station/display-name';
import { useMemo, useState } from 'react';
import { GvdSpeedProfile } from './GvdSpeedProfile';

function duration(seconds: number) {
  const s = Math.round(seconds);
  return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
}

export function GvdConsist({
  train,
  lines,
  disabled,
  onApply,
}: {
  train: TimetableInput;
  lines: RailwayLine[];
  disabled: boolean;
  onApply: (next: TimetableInput) => void;
}) {
  const t = useTranslation();
  const builtIn = lines.find((l) => l.id === splineLineId);
  const selected = lines.find((l) => l.id === train.planning?.lineId);
  const hasStops = train.stops.some((s) => s.station);
  const [route, setRoute] = useState(hasStops || !builtIn ? 'current' : 'forward');
  const [consist, setConsist] = useState<Consist>(
    train.planning?.consist || {
      locomotive: '750',
      wagons: ['B', 'B', 'B'],
      connection: 91,
    },
  );
  const [index, setIndex] = useState(consist.wagons.length - 1);
  const [start, setStart] = useState(train.stops[0]?.departure || '08:00');
  const [speed, setSpeed] = useState(String(Math.min(train.maxSpeed, 100)));
  const [margin, setMargin] = useState(String(train.planning?.allowancePercent ?? 5));
  const [dwell, setDwell] = useState('1');
  const [passes, setPasses] = useState<string[]>([]);
  const current = route === 'current';
  const original =
    selected || (train.stops.every((s) => splinePoint(s.station)) ? builtIn : undefined);
  const line = current ? original : builtIn;
  const stock = splineStock(consist);
  const canKeep = stock.lengthM <= 1000 && Number.isInteger(+speed) && +speed > 0 && +speed <= 100;
  const { wagons } = consist;
  const add = (code: WagonCode) => {
    setIndex(wagons.length);
    setConsist({ ...consist, wagons: [...wagons, code] });
  };
  function edit(offset: number) {
    const next = [...wagons];
    const [item] = next.splice(index, 1);
    if (offset) next.splice(index + offset, 0, item);
    setIndex(Math.min(next.length - 1, index + offset));
    setConsist({ ...consist, wagons: next });
  }
  const calculation = useMemo(() => {
    try {
      const draft = withConsist(train, consist, +speed);
      if (!current && line) {
        draft.stops = splinePattern(
          line,
          route === 'reverse',
          parseCompactClock(start),
          dwell === '' ? NaN : +dwell,
        );
        draft.stops = draft.stops.map((s) =>
          passes.includes(s.station) ? { ...s, kind: 'pass', departure: s.arrival } : s,
        );
      }
      return { value: estimateJourney(draft, line, margin === '' ? NaN : +margin) };
    } catch (reason) {
      return { error: reason instanceof Error ? reason.message : String(reason) };
    }
  }, [train, consist, speed, current, line, route, start, dwell, passes, margin]);
  const data = calculation.value;
  const result = data?.result;
  const last = result?.samples.at(-1);
  const departure = result?.legs[0]?.acceleration;
  return (
    <div className="gvd-consist">
      <div className="gvd-consist-layout">
        <div>
          <fieldset className="gvd-consist-box" disabled={disabled}>
            <legend>{t('Pravidelná súprava')}</legend>
            <div className="gvd-consist-fields">
              <label>
                {t('Rušeň')}
                <select
                  className="aero-select"
                  value={consist.locomotive}
                  onChange={(e) =>
                    setConsist({ ...consist, locomotive: e.target.value as Consist['locomotive'] })
                  }
                >
                  {engineCodes.map((code) => (
                    <option key={code}>{code}</option>
                  ))}
                </select>
              </label>
              <label>
                {t('Rýchlosť (km/h)')}
                <input
                  className="aero-input"
                  type="number"
                  min={1}
                  max={100}
                  value={speed}
                  onChange={(e) => setSpeed(e.target.value)}
                />
              </label>
            </div>
            <div className="gvd-consist-row" aria-label={consistName(consist)}>
              <strong>{consist.locomotive}</strong>
              {wagons.map((w, i) => (
                <button
                  type="button"
                  className="aero-btn"
                  key={i}
                  aria-pressed={i === index}
                  aria-label={w + ' · ' + (i + 1)}
                  onClick={() => setIndex(i)}
                >
                  {w}
                </button>
              ))}
            </div>
            <div className="gvd-consist-tools">
              {wagonCodes.map((code) => (
                <button
                  type="button"
                  key={code}
                  className="aero-btn"
                  disabled={splineStock({ ...consist, wagons: [...wagons, code] }).lengthM > 1000}
                  onClick={() => add(code)}
                >
                  + {code}
                </button>
              ))}
            </div>
            <div className="gvd-consist-tools">
              <button
                type="button"
                className="aero-btn"
                disabled={index <= 0}
                onClick={() => edit(-1)}
              >
                {t('Posunúť vľavo')}
              </button>
              <button
                type="button"
                className="aero-btn"
                disabled={index < 0 || index >= wagons.length - 1}
                onClick={() => edit(1)}
              >
                {t('Posunúť vpravo')}
              </button>
              <button
                type="button"
                className="aero-btn"
                disabled={index < 0}
                onClick={() => edit(0)}
              >
                {t('Odstrániť vozeň')}
              </button>
            </div>
            <p className="gvd-consist-summary">
              {wagons.length + 1} {t('vozidiel')} · {stock.massT + ' t'} · {stock.lengthM} m
            </p>
            <small>
              {t('B a Bmee počítajú so 6 t cestujúcich. Eas je prázdny, Eas:57 má 57 t nákladu.')}
            </small>
          </fieldset>
          <fieldset className="gvd-consist-box" disabled={disabled}>
            <legend>{t('Trasa a pobyty')}</legend>
            <label>
              {t('Trasa')}
              <select
                className="aero-select"
                value={route}
                onChange={(e) => setRoute(e.target.value)}
              >
                <option value="current">{t('Zachovať body a pobyty návrhu')}</option>
                {builtIn && (
                  <>
                    <option value="forward">
                      {getStationDisplayName(builtIn.stations[0])} →{' '}
                      {getStationDisplayName(builtIn.stations.at(-1)!)}
                    </option>
                    <option value="reverse">
                      {getStationDisplayName(builtIn.stations.at(-1)!)} →{' '}
                      {getStationDisplayName(builtIn.stations[0])}
                    </option>
                  </>
                )}
              </select>
            </label>
            <div className="gvd-consist-fields">
              {!current && (
                <>
                  <label>
                    {t('Prvý odchod')}
                    <input
                      className="aero-input"
                      value={start}
                      onChange={(e) => setStart(e.target.value)}
                      onBlur={() => setStart(parseCompactClock(start))}
                    />
                  </label>
                  <label>
                    {t('Pobyt (min)')}
                    <input
                      className="aero-input"
                      type="number"
                      min={0}
                      max={60}
                      step={0.5}
                      value={dwell}
                      onChange={(e) => setDwell(e.target.value)}
                    />
                  </label>
                </>
              )}
              {line?.id === splineLineId && (
                <label>
                  {t('Spojovacia koľaj')}
                  <select
                    className="aero-select"
                    value={consist.connection}
                    onChange={(e) =>
                      setConsist({ ...consist, connection: e.target.value === '92' ? 92 : 91 })
                    }
                  >
                    <option value="91">91 · {t('most')}</option>
                    <option value="92">92 · {t('dolná')}</option>
                  </select>
                </label>
              )}
              <label>
                {t('Prirážka (%)')}
                <input
                  className="aero-input"
                  type="number"
                  min={0}
                  max={50}
                  value={margin}
                  onChange={(e) => setMargin(e.target.value)}
                />
              </label>
            </div>
            {!!train.planning?.allowanceSeconds && (
              <small>
                + {train.planning.allowanceSeconds} {t('s na úsek')}
              </small>
            )}
            {!current && <small>{t('Zrušením zaškrtnutia zmeníte zastavenie na prejazd.')}</small>}
            {current && <small>{t('Čas prvého odchodu a pobyty sa prevezmú z tabuľky.')}</small>}
          </fieldset>
          <small>
            {t(
              'Odhad pri plnom výkone a voľnej trati. Brzdenie je približné. Bez zdržania na návestidlách.',
            )}
          </small>
        </div>
        <div className="gvd-consist-preview" aria-live="polite">
          {calculation.error && <p role="alert">{t(calculation.error)}</p>}
          {data && result && (
            <>
              <div className="gvd-consist-totals">
                <div>
                  {t('Vzdialenosť')}
                  <strong>{((last?.distanceM || 0) / 1000).toFixed(2) + ' km'}</strong>
                </div>
                <div>
                  {t('Čistá jazda')}
                  <strong>{duration(data.technicalSeconds)} min</strong>
                </div>
                <div>
                  {t('S pobytmi a prirážkou')}
                  <strong>{duration(data.minutes * 60)} min</strong>
                </div>
              </div>
              <div className="gvd-consist-scroll">
                <table className="aero-grid">
                  <thead>
                    <tr>
                      {['Dopravňa', 'Príchod', 'Odchod', 'Jazda', 'Max. km/h', 'Do maxima'].map(
                        (h) => (
                          <th key={h}>{t(h)}</th>
                        ),
                      )}
                    </tr>
                  </thead>
                  <tbody>
                    {data.preview.stops.map((stop, i) => {
                      const leg = result.legs[i - 1];
                      const name = getStationDisplayName(stop.station);
                      return (
                        <tr key={i}>
                          <td>
                            {!current &&
                            i > 0 &&
                            i < result.legs.length &&
                            !splinePass(stop.station) ? (
                              <label>
                                <input
                                  type="checkbox"
                                  disabled={disabled}
                                  checked={stop.kind !== 'pass'}
                                  onChange={(e) =>
                                    setPasses(
                                      e.target.checked
                                        ? passes.filter((id) => id !== stop.station)
                                        : [...passes, stop.station],
                                    )
                                  }
                                />
                                {name}
                              </label>
                            ) : (
                              name
                            )}
                          </td>
                          <td>{i && stop.kind !== 'pass' ? stop.arrival : '—'}</td>
                          <td>{i < result.legs.length ? stop.departure : '—'}</td>
                          <td>{leg ? duration(leg.technicalSeconds) : '—'}</td>
                          <td>{leg ? Math.round(leg.peakSpeedKmh) : '—'}</td>
                          <td>
                            {leg && leg.secondsToPeak > 0 ? duration(leg.secondsToPeak) : '—'}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <small>
                {t(
                  'Jazda a čas do maxima od predošlého bodu (min:s). Časy v GVD sa zaokrúhľujú na pol minúty.',
                )}
              </small>
              {!!departure?.length && (
                <div className="gvd-consist-accel">
                  <b>{t('Prvý rozjazd')}</b>
                  {departure.map((a) => (
                    <span key={a.speedKmh}>
                      {'0–' + a.speedKmh + ' km/h '}
                      <b>{Math.round(a.seconds) + ' s'}</b>
                    </span>
                  ))}
                </div>
              )}
              <GvdSpeedProfile result={result} />
            </>
          )}
        </div>
      </div>
      <div className="gvd-consist-footer">
        <span>{t('Zmení sa iba návrh. Vlak uložte samostatne.')}</span>
        {train.planning?.consist && (
          <button
            className="aero-btn"
            disabled={disabled}
            onClick={() =>
              onApply({
                ...train,
                planning: {
                  ...train.planning!,
                  consist: undefined,
                  mode: 'manual',
                  calculationFingerprint: undefined,
                },
              })
            }
          >
            {t('Odpojiť súpravu')}
          </button>
        )}
        <button
          className="aero-btn"
          disabled={disabled || !canKeep}
          onClick={() => onApply(withConsist(train, consist, +speed))}
        >
          {t('Použiť iba súpravu')}
        </button>
        <button
          className="aero-btn"
          disabled={disabled || !data}
          onClick={() => {
            if (!data) return;
            if (
              !current &&
              hasStops &&
              !window.confirm(t('Nahradiť trasu vlaku stanicami vybranej trate?'))
            )
              return;
            onApply(data.preview);
          }}
        >
          {t('Použiť súpravu a časy')}
        </button>
      </div>
    </div>
  );
}
