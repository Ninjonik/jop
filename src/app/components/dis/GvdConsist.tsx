'use client';
import { parseCompactClock } from '@/lib/dis/clock';
import type { RailwayLine } from '@/lib/dis/lines';
import {
  isSplineLine,
  splineLineId,
  splinePass,
  splinePoint,
  splineProfileFor,
  splineSpan,
  throughLineId,
  usesConnector,
} from '@/lib/dis/spline-line';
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
import { isFreightTrain } from '@/lib/dis/train-progress';
import { useTranslation } from '@/lib/i18n/client';
import { getStationDisplayName } from '@/lib/station/display-name';
import { useMemo, useState } from 'react';
import { GvdSpeedProfile } from './GvdSpeedProfile';

function duration(seconds: number) {
  const s = Math.round(seconds);
  return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
}

export function GvdConsist({
  chooseRoute,
  train,
  lines,
  disabled,
  onApply,
}: {
  chooseRoute?: boolean;
  train: TimetableInput;
  lines: RailwayLine[];
  disabled: boolean;
  onApply: (next: TimetableInput) => void;
}) {
  const t = useTranslation();
  const presets = useMemo(() => lines.filter((l) => isSplineLine(l.id)), [lines]);
  const whole = presets.find((l) => l.id === throughLineId);
  const selected = lines.find((l) => l.id === train.planning?.lineId);
  const hasStops = train.stops.some((s) => s.station);
  const stations = train.stops.map((s) => s.station);
  const preset =
    presets.find((l) => l.id === selected?.id) || presets.find((l) => l.id === splineLineId);
  const previous = hasStops && splineProfileFor(stations);
  const original = selected || lines.find((l) => l.id === previous);
  const reuse =
    previous &&
    (!selected ||
      (isSplineLine(selected.id) &&
        stations.every((id) => selected.stations.includes(splinePoint(id) || ''))));
  const [route, setRoute] = useState(
    !preset || (hasStops && !chooseRoute) ? 'current' : chooseRoute ? 'custom' : preset.id,
  );
  const [from, setFrom] = useState(
    (reuse && splinePoint(stations[0])) || preset?.stations[0] || '',
  );
  const [to, setTo] = useState(
    (reuse && splinePoint(stations.at(-1)!)) || preset?.stations.at(-1) || '',
  );
  const freight = isFreightTrain(train.trainType);
  const [consist, setConsist] = useState<Consist>(
    train.planning?.consist || {
      locomotive: '750',
      wagons: freight ? ['Eas'] : ['B', 'B', 'B'],
      connection: 91,
    },
  );
  const [index, setIndex] = useState(consist.wagons.length - 1);
  const [start, setStart] = useState(train.stops[0]?.departure || '08:00');
  const [speed, setSpeed] = useState(String(Math.min(train.maxSpeed, 100)));
  const [margin, setMargin] = useState(String(train.planning?.allowancePercent ?? 5));
  const [dwell, setDwell] = useState('1');
  const [passes, setPasses] = useState<string[]>(() => {
    // Keep an existing train's calls when extending, shortening or reversing.
    // Newly included intermediate points use the train category's default.
    const calls = new Map(
      train.stops.slice(1, -1).map((s) => [splinePoint(s.station), s.kind === 'pass']),
    );
    return whole?.stations.filter((id) => calls.get(id) ?? freight) || [];
  });
  const current = route === 'current';
  const path = useMemo(() => splineSpan(from, to), [from, to]);
  const profile = route === 'custom' ? splineProfileFor(path) : route;
  const line = current ? original : lines.find((l) => l.id === profile);
  const showConnector = isSplineLine(line?.id) && usesConnector(current ? stations : path);
  function choosePreset(value: string) {
    setRoute(value);
    const item = presets.find((l) => l.id === value);
    if (item) {
      setFrom(item.stations[0]);
      setTo(item.stations.at(-1)!);
    }
  }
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
      if (!current && (!line || path.length < 2))
        throw new Error('Vyberte dva rôzne dopravné body.');
      if (!current && line) {
        draft.stops = splinePattern(
          { ...line, stations: path },
          false,
          parseCompactClock(start),
          dwell === '' ? NaN : +dwell,
          passes,
        );
      }
      return { value: estimateJourney(draft, line, margin === '' ? NaN : +margin) };
    } catch (reason) {
      return { error: reason instanceof Error ? reason.message : String(reason) };
    }
  }, [train, consist, speed, current, line, path, start, dwell, passes, margin]);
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
                onChange={(e) => choosePreset(e.target.value)}
              >
                <option value="current">{t('Zachovať body a pobyty návrhu')}</option>
                {whole && <option value="custom">{t('Vlastná trasa')}</option>}
                {presets.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name}
                  </option>
                ))}
              </select>
            </label>
            {!current && whole && (
              <div className="gvd-endpoints">
                <label>
                  {t('Odkiaľ')}
                  <select
                    className="aero-select"
                    value={from}
                    onChange={(e) => {
                      setFrom(e.target.value);
                      setRoute('custom');
                    }}
                  >
                    {whole.stations.map((id) => (
                      <option key={id} value={id}>
                        {getStationDisplayName(id)}
                      </option>
                    ))}
                  </select>
                </label>
                <button
                  type="button"
                  className="aero-btn"
                  title={t('Otočiť smer')}
                  aria-label={t('Otočiť smer')}
                  onClick={() => {
                    setFrom(to);
                    setTo(from);
                    setRoute('custom');
                  }}
                >
                  ⇄
                </button>
                <label>
                  {t('Kam')}
                  <select
                    className="aero-select"
                    value={to}
                    onChange={(e) => {
                      setTo(e.target.value);
                      setRoute('custom');
                    }}
                  >
                    {whole.stations.map((id) => (
                      <option key={id} value={id}>
                        {getStationDisplayName(id)}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
            )}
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
              {showConnector && (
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
            {!current && (
              <div className="gvd-consist-tools">
                <button type="button" className="aero-btn" onClick={() => setPasses([])}>
                  {t('Všetky zastávky')}
                </button>
                <button
                  type="button"
                  className="aero-btn"
                  onClick={() => setPasses([...(whole?.stations || path)])}
                >
                  {t('Bez zastavenia')}
                </button>
              </div>
            )}
            {!current && <small>{t('Zaškrtnuté body sú zastavenia. Ostatné sú prejazdy.')}</small>}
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
