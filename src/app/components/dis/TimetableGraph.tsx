'use client';
import type { EddEntry } from '@/lib/dis/edd';
import { recordedEddTimeSchema } from '@/lib/dis/edd';
import { editTime } from '@/lib/dis/gvd-time-edits';
import { downloadGvd } from '@/lib/dis/gvd-tools';
import { pointKind } from '@/lib/dis/railway-network';
import type { EddRecord } from '@/lib/dis/records';
import { splinePoint } from '@/lib/dis/spline-line';
import {
  alignClockMinute,
  checkTimetableConflicts,
  clockMinutes,
  clockSchema,
  completeEndpointTimes,
  dragTimetablePoint,
  formatMinute,
  stationKey,
  timeLocked,
  unfoldStops,
  type Timetable,
  type TimetableInput,
} from '@/lib/dis/timetable';
import {
  chronologicalPath,
  followTimeScroll,
  placeTrainNumber,
  trainStroke,
} from '@/lib/dis/tpv-graph-layout';
import {
  graphTrainStops,
  isFreightTrain,
  recordedTrainSegments,
  trainCancellation,
} from '@/lib/dis/train-progress';
import { preferenceHash, useUserPreference } from '@/lib/dis/use-user-preference';
import { useTranslation } from '@/lib/i18n/client';
import { getStationDisplayName } from '@/lib/station/display-name';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AeroIcon } from '../ui/AeroIcon';
import { GvdClockInput } from './GvdClockInput';
import { useTrainWorkspace } from './TrainWorkspace';

export function TimetableGraph({
  trains,
  stations: incomingStations,
  records = [],
  highlighted = '',
  currentMinute,
  editableId,
  onEdit,
  onSelect,
  stationPositions,
  preferenceScope = 'graph',
  live = false,
  followStationOrder = false,
  splineRoute = false,
  onOpenTrain,
}: {
  trains: Timetable[];
  stations: { stationId: string; name: string }[];
  records?: EddRecord[];
  highlighted?: string;
  currentMinute?: number;
  editableId?: string;
  onEdit?: (train: TimetableInput) => void;
  onSelect?: (train: Timetable) => void;
  stationPositions?: Record<string, number>;
  preferenceScope?: string;
  live?: boolean;
  followStationOrder?: boolean;
  splineRoute?: boolean;
  onOpenTrain?: (number: string) => void;
}) {
  const t = useTranslation();
  const workspace = useTrainWorkspace();
  const markerId = 'railway-arrow-' + useId().replaceAll(':', '');
  const stationGridId = markerId + '-station-grid';
  const [preferences, setPreferences, preferenceError] = useUserPreference<{
    onlySelected: boolean;
    dragEnabled: boolean;
    reverse: boolean;
    timeScale: number;
    stationScale: number;
    snapMinutes: number;
    order: string[];
    highlights: string[];
    followTime: boolean;
    labelMode: string;
    numberSize: number;
    lineScale: number;
    freightFilter: string;
  }>(
    `ncp:${preferenceScope}:${preferenceHash(
      incomingStations
        .map((s) => s.stationId)
        .sort()
        .join('|'),
    )}`,
    {
      onlySelected: false,
      dragEnabled: false,
      reverse: false,
      timeScale: 12,
      stationScale: 120,
      snapMinutes: 1,
      order: incomingStations.map((s) => s.stationId),
      highlights: [],
      followTime: false,
      labelMode: 'deviation',
      numberSize: 17,
      lineScale: 1,
      freightFilter: 'all',
    },
  );
  const orderedIds = followStationOrder
    ? incomingStations.map((station) => station.stationId)
    : [
        ...preferences.order.filter((id) => incomingStations.some((s) => s.stationId === id)),
        ...incomingStations
          .filter((s) => !preferences.order.includes(s.stationId))
          .map((s) => s.stationId),
      ];
  const stations = (preferences.reverse ? [...orderedIds].reverse() : orderedIds).map((id) =>
    incomingStations.find((s) => s.stationId === id)!,
  );
  const timeScale = Math.max(0.2, Math.min(20, preferences.timeScale));
  const setTimeScale = (timeScale: number) => setPreferences({ timeScale });
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [{ fullDay }, changeDay] = useUserPreference<{ fullDay: boolean }>(
    'graph-day:' + preferenceScope,
    { fullDay: false },
  );
  const setFullDay = (fullDay: boolean) => changeDay({ fullDay });
  const [followPaused, setFollowPaused] = useState(false);
  const [{ search, category, direction }, setFilters] = useUserPreference(
    'graph-filter:' + preferenceScope,
    { search: '', category: '', direction: '' },
  );
  const setSearch = (search: string) => setFilters({ search });
  const setCategory = (category: string) => setFilters({ category });
  const setDirection = (direction: string) => setFilters({ direction });
  const onlySelected = preferences.onlySelected;
  const setOnlySelected = (onlySelected: boolean) => setPreferences({ onlySelected });
  const [selectedTrainId, setSelectedTrainId] = useState(editableId || '');
  const [reference, setReference] = useState('');
  const [referenceMinute, setReferenceMinute] = useState<number>();
  const [hover, setHover] = useState('');
  const [overlap, setOverlap] = useState<{ x: number; y: number; ids: string[] } | null>(null);
  const [onward, setOnward] = useState(false);
  const [clockError, setClockError] = useState('');
  const [gesture] = useState(() => {
    let dragged = false;
    return {
      moved: () => dragged,
      mark: () => {
        dragged = true;
      },
      reset: () => {
        dragged = false;
      },
    };
  });
  const [dragDelta, setDragDelta] = useState(0);
  const dragEnabled = preferences.dragEnabled;
  const setDragEnabled = (dragEnabled: boolean) => setPreferences({ dragEnabled });
  const activeId = editableId || selectedTrainId;
  const activeTrain = trains.find((train) => train.$id === activeId);
  const categories = [...new Set(trains.map((train) => train.trainType))];
  // Resolve timetable aliases for this profile without rewriting persisted IDs.
  const graphKey = (id: string) => (splineRoute ? splinePoint(id) : undefined) ?? stationKey(id);
  const rowById = new Map(stations.map((station, i) => [graphKey(station.stationId), i]));
  const stationIndex = (id: string) => rowById.get(graphKey(id)) ?? -1;
  const stationScale = Math.max(40, Math.min(180, preferences.stationScale));
  const setStationScale = (stationScale: number) => setPreferences({ stationScale });
  const snapMinutes = Math.max(0.5, Math.min(30, preferences.snapMinutes));
  const setSnapMinutes = (snapMinutes: number) => setPreferences({ snapMinutes });
  const scroll = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const node = scroll.current;
    if (!node) return;
    const wheel = (event: WheelEvent) => {
      if ((event.target as HTMLElement)?.closest?.('input,select,textarea')) return;
      if (event.ctrlKey) {
        event.preventDefault();
        const next = Math.max(0.2, Math.min(20, timeScale * (event.deltaY < 0 ? 1.15 : 1 / 1.15)));
        const at = event.clientX - node.getBoundingClientRect().left;
        const minute = (node.scrollLeft + at - 180) / timeScale;
        setPreferences({ timeScale: next });
        requestAnimationFrame(() => {
          node.scrollLeft = Math.max(0, minute * next + 180 - at);
        });
        setFollowPaused(true);
      } else if (event.shiftKey || (live && Math.abs(event.deltaX) > Math.abs(event.deltaY))) {
        event.preventDefault();
        node.scrollLeft += event.shiftKey ? event.deltaX || event.deltaY : event.deltaX;
        setFollowPaused(true);
      }
    };
    node.addEventListener('wheel', wheel, { passive: false });
    return () => node.removeEventListener('wheel', wheel);
  }, [timeScale, setPreferences, live]);
  const svg = useRef<SVGSVGElement>(null);
  const pan = useRef<{ x: number; y: number; left: number; top: number } | null>(null);
  const highlightedStations = preferences.highlights;
  const toggleStation = (id: string) =>
    setPreferences({
      highlights: highlightedStations.includes(id)
        ? highlightedStations.filter((item) => item !== id)
        : [...highlightedStations, id],
    });
  const [{ width: viewportWidth, height: viewportHeight }, setViewport] = useState({
    width: 0,
    height: 0,
  });
  useEffect(() => {
    const element = scroll.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      setViewport({ width: Math.round(width), height: Math.round(height) });
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const [drag, setDrag] = useState<{
    x: number;
    y: number;
    scrollLeft: number;
    trainId: string;
    stop?: number;
    field?: 'arrival' | 'departure';
  } | null>(null);
  const draggingTrain = drag && trains.find((t) => t.$id === drag.trainId);
  const preview =
    drag && draggingTrain
      ? dragTimetablePoint(
          draggingTrain,
          drag.stop ?? 0,
          drag.field ?? 'departure',
          dragDelta,
          drag.stop === undefined || onward,
        )
      : null;
  const validSchedules = useMemo(
    () =>
      trains
        .map((train) => ({ ...train, stops: completeEndpointTimes(train.stops) }))
        .filter(
          (train) =>
            train.stops.length >= 2 &&
            train.stops.every(
              (stop) =>
                clockSchema.safeParse(stop.arrival).success &&
                clockSchema.safeParse(stop.departure).success,
            ),
        )
        .map((train) => ({
          train,
          stops: live
            ? graphTrainStops(train, records as EddEntry[], currentMinute)
            : unfoldStops(train.stops),
        })),
    [trains, records, currentMinute, live],
  );
  const graphIssues = useMemo(() => {
    const selected = validSchedules.find((item) => item.train.$id === activeId);
    if (!selected) return [];
    const report = checkTimetableConflicts(
      selected.train,
      validSchedules
        .filter(
          (item) =>
            item.train.$id !== activeId &&
            (!item.train.planning || item.train.planning.status === 'active'),
        )
        .map((item) => item.train),
    );
    return [...report.conflicts, ...report.warnings];
  }, [validSchedules, activeId]);
  const schedules = validSchedules.filter(
    ({ train }) =>
      (!search ||
        (train.trainType + ' ' + train.trainNumber)
          .toLocaleLowerCase()
          .includes(search.toLocaleLowerCase())) &&
      (!category || train.trainType === category) &&
      (!live ||
        !isFreightTrain(train.trainType) ||
        ((preferences.freightFilter || 'all') !== 'hide' &&
          ((preferences.freightFilter || 'all') !== 'started' ||
            records.some(
              (r) =>
                r.trainNumber === train.trainNumber &&
                (!('timetableId' in r) || !r.timetableId || r.timetableId === train.$id) &&
                !!r.actualDeparture,
            )))) &&
      (!onlySelected || train.$id === activeId) &&
      (!direction ||
        (stationIndex(train.stops.at(-1)!.station) >= stationIndex(train.stops[0].station)
          ? 'forward'
          : 'reverse') === direction),
  );
  const minimum = fullDay
    ? 0
    : Math.floor(Math.min(...validSchedules.map((s) => s.stops[0].arrivalMinute), 1440) / 60) * 60;
  const scheduleMaximum = Math.max(
    fullDay ? 1440 : minimum + 60,
    ...validSchedules.map((s) => s.stops.at(-1)!.departureMinute),
  );
  const followingClock =
    currentMinute !== undefined && currentMinute < minimum && scheduleMaximum >= 1440
      ? currentMinute + 1440
      : currentMinute;
  const maximum = Math.max(
    live && preferences.followTime && followingClock !== undefined
      ? followingClock + Math.max(60, (viewportWidth - 180) / timeScale)
      : 0,
    scheduleMaximum,
    minimum + Math.ceil(Math.max(60, (viewportWidth - 200) / timeScale) / 30) * 30,
  );
  const tickMinutes =
    (live ? [10, 30, 60, 120, 180, 240, 360] : [5, 10, 15, 30, 60, 120, 180, 240, 360]).find(
      (minutes) => minutes * timeScale >= 55,
    ) || 360;
  const gridLines = Array.from(
    { length: Math.floor((maximum - minimum) / 5) + 1 },
    (_, index) => minimum + index * 5,
  );
  const width = Math.max(420, 200 + (maximum - minimum) * timeScale);
  const height = live
    ? Math.max(260, viewportHeight, 100 + Math.max(0, stations.length - 1) * stationScale)
    : Math.max(260, 65 + stations.length * stationScale);
  const stationSpacing =
    live && stations.length > 1 ? (height - 100) / (stations.length - 1) : stationScale;
  const distances = stations.map((s) => stationPositions?.[s.stationId]);
  const proportional =
    stations.length >= 2 &&
    distances.every((d) => d !== undefined && Number.isFinite(d)) &&
    new Set(distances).size === distances.length;
  const minDistance = Math.min(...distances.filter((d): d is number => d !== undefined));
  const maxDistance = Math.max(...distances.filter((d): d is number => d !== undefined));
  const x = (minute: number) => 180 + (minute - minimum) * timeScale;
  const y = (id: string) =>
    proportional
      ? 60 +
        ((stationPositions![stations[0].stationId] > stationPositions![stations.at(-1)!.stationId]
          ? maxDistance - stationPositions![id]
          : stationPositions![id] - minDistance) /
          (maxDistance - minDistance)) *
          (height - 100)
      : 60 + stationIndex(id) * stationSpacing;
  const visible = (id: string) => stationIndex(id) >= 0;
  const actual = (train: Timetable) =>
    records.filter(
      (r) =>
        r.trainNumber === train.trainNumber &&
        (!('timetableId' in r) || !r.timetableId || r.timetableId === train.$id),
    );
  const cursorMinute = live ? currentMinute : (referenceMinute ?? currentMinute);
  const current =
    cursorMinute !== undefined && cursorMinute < minimum && maximum >= 1440
      ? cursorMinute + 1440
      : cursorMinute;
  useEffect(() => {
    if (
      !live ||
      !preferences.followTime ||
      followPaused ||
      current === undefined ||
      !scroll.current
    )
      return;
    scroll.current.scrollLeft = followTimeScroll(
      180 + (current - minimum) * timeScale,
      viewportWidth,
    );
  }, [live, preferences.followTime, followPaused, current, minimum, timeScale, viewportWidth]);
  const stationOrderKey = stations.map((station) => station.stationId).join('|');
  const numberLayouts = useMemo(() => {
    const geometry = validSchedules.map(({ train, stops }) => ({
      id: train.$id,
      number: train.trainNumber,
      stops: stops
        .filter((stop) => visible(stop.station))
        .map((stop) => ({
          arrival: { x: x(stop.arrivalMinute), y: y(stop.station) },
          departure: { x: x(stop.departureMinute), y: y(stop.station) },
        })),
    }));
    const obstacles = geometry.flatMap((train) => {
      const points = train.stops.flatMap((stop) => [stop.arrival, stop.departure]);
      return points
        .slice(1)
        .map((point, index) => ({ id: train.id, from: points[index], to: point }));
    });
    return new Map(
      geometry.map((train) => [
        train.id,
        train.stops.length > 1
          ? placeTrainNumber(
              train.stops[0].departure,
              train.stops[1].arrival,
              obstacles.filter((segment) => segment.id !== train.id),
              train.number.length * (live ? 10.5 : 9),
            )
          : { x: train.stops[0]?.departure.x || 0, y: train.stops[0]?.departure.y || 0, angle: 0 },
      ]),
    );
    // All inputs to the inline graph coordinate functions are listed; hover/pan must not redo label layout.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    validSchedules,
    minimum,
    timeScale,
    stationScale,
    stationPositions,
    stationOrderKey,
    live,
    stationSpacing,
  ]);
  function zoom(next: number, anchor = (scroll.current?.clientWidth || 900) / 2) {
    if (live && preferences.followTime) setFollowPaused(true);
    const container = scroll.current;
    const minuteOffset = ((container?.scrollLeft || 0) + anchor - 180) / timeScale;
    const scale = Math.max(0.2, Math.min(20, next));
    setTimeScale(scale);
    requestAnimationFrame(() => {
      if (container) container.scrollLeft = 180 + minuteOffset * scale - anchor;
    });
  }
  // Restore after the graph has dimensions. One wheel listener owns all gestures.
  const viewKey = live ? preferenceScope + ':' + orderedIds.join('|') : '';
  const [offset, saveOffset] = useUserPreference('tpv-offset:' + preferenceHash(viewKey), {
    left: 0,
    top: 0,
  });
  const ready = live && schedules.length > 0;
  useEffect(() => {
    const node = scroll.current;
    if (!node || !ready || !node.clientWidth) return;
    if (!preferences.followTime) node.scrollLeft = offset.left;
    node.scrollTop = offset.top;
  }, [
    viewKey,
    ready,
    offset.left,
    offset.top,
    preferences.followTime,
    viewportWidth,
    viewportHeight,
    timeScale,
    stationScale,
  ]);
  function chooseTrain(train: Timetable) {
    if (train.$id === activeId && !onEdit) {
      if (onOpenTrain) onOpenTrain(train.trainNumber);
      else workspace.openTrain(train.trainNumber, train);
    }
    setSelectedTrainId(train.$id);
    onSelect?.(train);
    if (!dragEnabled) setInspectorOpen(!!onEdit);
  }
  function showHover(
    train: Timetable,
    stops: ReturnType<typeof unfoldStops>,
    event: React.PointerEvent<SVGElement>,
  ) {
    const minute =
      minimum +
      (event.clientX -
        (event.currentTarget.closest('svg')?.getBoundingClientRect().left || 0) -
        180) /
        timeScale;
    const nearest = stops
      .filter((stop) => visible(stop.station))
      .reduce<(typeof stops)[number] | undefined>(
        (best, stop) =>
          !best || Math.abs(stop.arrivalMinute - minute) < Math.abs(best.arrivalMinute - minute)
            ? stop
            : best,
        undefined,
      );
    if (nearest)
      setHover(
        `${train.trainType} ${train.trainNumber} · ${stations.find((s) => stationKey(s.stationId) === stationKey(nearest.station))?.name || getStationDisplayName(nearest.station)} · ${nearest.arrival} – ${nearest.departure}`,
      );
  }
  function colour(train: Timetable) {
    return isFreightTrain(train.trainType) ? 'var(--tpv-freight)' : 'var(--tpv-passenger)';
  }
  function beginDrag(
    event: React.PointerEvent<SVGElement>,
    train: Timetable,
    stop?: number,
    field?: 'arrival' | 'departure',
  ) {
    if (!onEdit || !dragEnabled || train.$id !== editableId || event.button !== 0) return;
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    gesture.reset();
    setDrag({
      y: event.clientY,
      x: event.clientX,
      scrollLeft:
        (event.currentTarget.closest('.timetable-graph-scroll') as HTMLDivElement | null)
          ?.scrollLeft || 0,
      trainId: train.$id,
      stop,
      field,
    });
    setDragDelta(0);
  }
  function finishDrag(event: React.PointerEvent<SVGSVGElement>) {
    if (pan.current) {
      if (live && scroll.current)
        saveOffset({ left: scroll.current.scrollLeft, top: scroll.current.scrollTop });
      pan.current = null;
      return;
    }
    const start = drag;
    setDrag(null);
    setDragDelta(0);
    const train = trains.find((train) => train.$id === start?.trainId);
    if (!start || !train || !onEdit) return;
    if (Math.hypot(event.clientX - start.x, event.clientY - start.y) >= 4) gesture.mark();
    if (!gesture.moved()) return;
    const delta =
      Math.round(
        (event.clientX - start.x + (scroll.current?.scrollLeft || 0) - start.scrollLeft) /
          timeScale /
          snapMinutes,
      ) * snapMinutes;
    if (!delta) return;
    const result = dragTimetablePoint(
      train,
      start.stop ?? 0,
      start.field ?? 'departure',
      delta,
      start.stop === undefined || onward,
    );
    if (result.delta) onEdit(result.updated);
  }
  return (
    <div className="timetable-graph">
      {overlap &&
        createPortal(
          <div className="tpv-overlap-backdrop" onClick={() => setOverlap(null)}>
            <div
              className="tpv-overlap-menu"
              role="menu"
              aria-label={t('Vyberte vlak')}
              style={{
                left: Math.min(overlap.x, window.innerWidth - 270),
                top: Math.min(
                  overlap.y,
                  window.innerHeight - Math.min(250, overlap.ids.length * 42 + 30),
                ),
              }}
              onClick={(e) => e.stopPropagation()}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  e.preventDefault();
                  setOverlap(null);
                }
                if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                  e.preventDefault();
                  const items = Array.from(
                    e.currentTarget.querySelectorAll<HTMLButtonElement>('button'),
                  );
                  const i = items.indexOf(document.activeElement as HTMLButtonElement);
                  items[
                    (i + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length
                  ]?.focus();
                }
              }}
            >
              <strong>{t('Vyberte vlak')}</strong>
              {overlap.ids.map((id, i) => {
                const train = trains.find((t) => t.$id === id)!;
                return (
                  <button
                    key={id}
                    role="menuitem"
                    autoFocus={i === 0}
                    onClick={() => {
                      setOverlap(null);
                      chooseTrain(train);
                    }}
                  >
                    <b>
                      {train.trainType} {train.trainNumber}
                    </b>
                    <small>
                      {getStationDisplayName(train.stops[0].station)} →{' '}
                      {getStationDisplayName(train.stops.at(-1)!.station)}
                    </small>
                  </button>
                );
              })}
            </div>
          </div>,
          document.body,
        )}
      <div className="ribbon-bar flex-wrap gvd-graph-toolbar">
        <strong>{t(live ? 'TPV' : 'Nákresný cestovný poriadok')}</strong>
        <button
          className="aero-btn"
          onClick={() => setPreferences({ reverse: !preferences.reverse })}
        >
          {t('Obrátiť poradie dopravní')}
        </button>
        {live && (
          <button
            className="aero-btn"
            onClick={() => {
              setFilters({ search: '', category: '', direction: '' });
              setFullDay(false);
              saveOffset({ top: 0, left: 0 });
              setPreferences({
                reverse: false,
                timeScale: 12,
                stationScale: 120,
                followTime: false,
                freightFilter: 'all',
                onlySelected: false,
              });
            }}
          >
            {t('Obnoviť pohľad')}
          </button>
        )}
        {preferenceError && <span role="status">{t(preferenceError)}</span>}
        {clockError && <span role="alert">{t(clockError)}</span>}
        <button
          className="aero-btn"
          onClick={() => {
            if (!svg.current) return;
            const copy = svg.current.cloneNode(true) as SVGSVGElement;
            copy.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
            // Resolve theme tokens so the standalone file retains its colours.
            const original = [svg.current, ...svg.current.querySelectorAll('*')];
            const cloned = [copy, ...copy.querySelectorAll('*')];
            original.forEach((element, i) => {
              const style = getComputedStyle(element);
              cloned[i].setAttribute(
                'style',
                `fill:${style.fill};stroke:${style.stroke};font-family:${style.fontFamily};font-size:${style.fontSize}`,
              );
            });
            downloadGvd('gvd.svg', new XMLSerializer().serializeToString(copy), 'image/svg+xml');
          }}
        >
          {t('Export SVG')}
        </button>
        <button className="aero-btn" onClick={() => window.print()}>
          {t('Tlač / PDF')}
        </button>
        <button className="aero-btn" onClick={() => zoom(timeScale * 1.25)}>
          <AeroIcon name="zoomIn" />
          {t('Čas +')}
        </button>
        <button className="aero-btn" onClick={() => zoom(timeScale / 1.25)}>
          <AeroIcon name="zoomOut" />
          {t('Čas −')}
        </button>
        <button
          className="aero-btn"
          onClick={() => setStationScale(Math.min(180, stationScale + 20))}
        >
          {t('Stanice +')}
        </button>
        <button
          className="aero-btn"
          onClick={() => setStationScale(Math.max(40, stationScale - 20))}
        >
          {t('Stanice −')}
        </button>
        <span>
          {t(
            onEdit && dragEnabled
              ? 'Potiahnite čiaru pre posun celého vlaku; body upravujú jednotlivé časy. Zmeny potvrďte uložením.'
              : 'Odhad priebehu podľa EDD; body označujú zápisy. Vybraný vlak otvoríte ďalším kliknutím.',
          )}
        </span>
        <label>
          {t('Prichytenie (min)')}{' '}
          <select
            className="aero-select"
            value={snapMinutes}
            onChange={(e) => setSnapMinutes(Number(e.target.value))}
          >
            {[0.5, 1, 5, 10, 15].map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </label>
        <button
          className="aero-btn"
          onClick={() => {
            const available = scroll.current?.clientWidth || 900;
            setTimeScale(Math.max(0.2, Math.min(20, (available - 220) / (maximum - minimum))));
          }}
        >
          {t('Prispôsobiť čas')}
        </button>
        <span>{t(proportional ? 'Vzdialenostná mierka' : 'Schematické rozstupy staníc')}</span>
      </div>
      <div className="gvd-graph-controls">
        {activeTrain && (
          <button
            className="aero-btn"
            aria-expanded={inspectorOpen}
            onClick={() => setInspectorOpen(!inspectorOpen)}
          >
            {t('Časy vybraného vlaku')}
          </button>
        )}
        <label>
          {t('Vyhľadať vlak')}
          <input
            className="aero-input"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </label>
        <label>
          {t('Kategória')}
          <select
            className="aero-select"
            value={category}
            onChange={(e) => setCategory(e.target.value)}
          >
            <option value="">{t('Všetky')}</option>
            {categories.map((type) => (
              <option key={type} value={type}>
                {type}
              </option>
            ))}
          </select>
        </label>
        <label>
          {t('Smer')}
          <select
            className="aero-select"
            value={direction}
            onChange={(e) => setDirection(e.target.value)}
          >
            <option value="">{t('Oba smery')}</option>
            <option value="forward">{t('Tam')}</option>
            <option value="reverse">{t('Spätný smer')}</option>
          </select>
        </label>
        <label>
          <input
            type="checkbox"
            checked={onlySelected}
            onChange={(e) => setOnlySelected(e.target.checked)}
          />
          {t('Iba vybraný vlak')}
        </label>
        {onEdit && dragEnabled && (
          <label>
            <input type="checkbox" checked={onward} onChange={(e) => setOnward(e.target.checked)} />
            {t('Posúvať aj ďalšie časy')}
          </label>
        )}
        {live && (
          <>
            <label>
              {t('Popisy')}
              <select
                className="aero-select"
                value={preferences.labelMode || 'deviation'}
                onChange={(e) => setPreferences({ labelMode: e.target.value })}
              >
                <option value="deviation">{t('Odchýlky')}</option>
                <option value="times">{t('Časy')}</option>
                <option value="none">{t('Bez popisov')}</option>
              </select>
            </label>
            <label>
              {t('Nákladné vlaky')}
              <select
                className="aero-select"
                value={preferences.freightFilter || 'all'}
                onChange={(e) => setPreferences({ freightFilter: e.target.value })}
              >
                <option value="all">{t('Všetky')}</option>
                <option value="started">{t('Iba vypravené')}</option>
                <option value="hide">{t('Skryť')}</option>
              </select>
            </label>
            <label>
              {t('Písmo')}
              <input
                className="aero-input"
                style={{ width: 55 }}
                type="number"
                min={12}
                max={24}
                value={preferences.numberSize || 17}
                onChange={(e) =>
                  setPreferences({ numberSize: Math.max(12, Math.min(24, Number(e.target.value))) })
                }
              />
            </label>
            <label>
              {t('Hrúbka čiar')}
              <input
                className="aero-input"
                style={{ width: 55 }}
                type="number"
                min={0.75}
                max={2}
                step={0.25}
                value={preferences.lineScale || 1}
                onChange={(e) =>
                  setPreferences({ lineScale: Math.max(0.75, Math.min(2, Number(e.target.value))) })
                }
              />
            </label>
          </>
        )}
        {onEdit && (
          <label>
            <input
              type="checkbox"
              checked={dragEnabled}
              onChange={(e) => setDragEnabled(e.target.checked)}
            />
            {t('Upravovať ťahaním')}
          </label>
        )}
        {live && (
          <>
            <label>
              <input
                type="checkbox"
                checked={preferences.followTime}
                onChange={(e) => {
                  setPreferences({ followTime: e.target.checked });
                  setFollowPaused(false);
                }}
              />
              {t('Sledovať aktuálny čas')}
            </label>
            {preferences.followTime && followPaused && (
              <button className="aero-btn" onClick={() => setFollowPaused(false)}>
                {t('Pokračovať v sledovaní')}
              </button>
            )}
          </>
        )}
        <label>
          {t('Prejsť na čas')}
          <input
            className="aero-input"
            type="time"
            value={reference}
            onChange={(e) => setReference(e.target.value)}
          />
        </label>
        <button
          className="aero-btn"
          disabled={!clockSchema.safeParse(reference).success}
          onClick={() => {
            const minute = clockMinutes(reference);
            const aligned = minute < minimum && maximum >= 1440 ? minute + 1440 : minute;
            if (live && preferences.followTime) setFollowPaused(true);
            setReferenceMinute(aligned);
            if (scroll.current)
              scroll.current.scrollLeft = Math.max(0, x(aligned) - scroll.current.clientWidth / 2);
          }}
        >
          {t('Zobraziť čas')}
        </button>
        <button
          className="aero-btn"
          onClick={() => {
            setFullDay(!fullDay);
            const available = scroll.current?.clientWidth || 900;
            setTimeScale(
              Math.max(
                0.2,
                (available - 220) /
                  (fullDay
                    ? Math.max(
                        60,
                        Math.max(
                          ...validSchedules.map((s) => s.stops.at(-1)!.departureMinute),
                          60,
                        ) -
                          Math.floor(
                            Math.min(...validSchedules.map((s) => s.stops[0].arrivalMinute), 1440) /
                              60,
                          ) *
                            60,
                      )
                    : Math.max(1440, maximum)),
              ),
            );
            if (scroll.current) scroll.current.scrollLeft = 0;
          }}
        >
          {t(fullDay ? 'Rozsah vlakov' : 'Celý deň')}
        </button>
      </div>
      {live &&
        validSchedules.some(({ stops }) =>
          stops.some((stop) => 'timeInconsistent' in stop && stop.timeInconsistent),
        ) && (
          <p className="edd-error" role="alert">
            {t('Zápisy pohybov si časovo odporujú. Opravte skutočné časy v EDD.')}
          </p>
        )}
      {!!graphIssues.length && (
        <details className="gvd-graph-conflicts">
          <summary>
            {t('Možné súbehy vybraného vlaku')}: {graphIssues.length}
          </summary>
          <ul>
            {graphIssues.map((issue, i) => (
              <li key={i}>{t(issue.message)}</li>
            ))}
          </ul>
        </details>
      )}
      {live && (
        <details className="gvd-graph-conflicts">
          <summary>{t('Legenda TPV')}</summary>
          <p>
            {t(
              'Plná čiara: potvrdený pohyb. Tečkovaná: odhad. Červená: zrušená časť trasy. Odhad nie je údaj snímača ani povolenie na jazdu.',
            )}
          </p>
        </details>
      )}
      <div className="gvd-graph-body">
        <div
          className={'timetable-graph-scroll gvd-graph-canvas' + (live ? ' tpv-live-canvas' : '')}
          tabIndex={live ? 0 : undefined}
          aria-label={live ? t('Časový graf vlakov podľa GVD a EDD') : undefined}
          onKeyDown={(event) => {
            if (
              !live ||
              event.target !== event.currentTarget ||
              event.ctrlKey ||
              event.metaKey ||
              event.altKey ||
              !['ArrowLeft', 'ArrowRight'].includes(event.key)
            )
              return;
            event.preventDefault();
            setFollowPaused(true);
            event.currentTarget.scrollLeft +=
              (event.key === 'ArrowLeft' ? -1 : 1) * (event.shiftKey ? 30 : 5) * timeScale;
          }}
          ref={scroll}
          onScroll={(e) => {
            if (live && e.currentTarget.clientWidth && !pan.current) {
              const { scrollLeft: left, scrollTop: top } = e.currentTarget;
              if (top !== offset.top || (!preferences.followTime && left !== offset.left))
                saveOffset(preferences.followTime ? { top } : { left, top });
            }
          }}
          onPointerDown={(event) => {
            if (event.target === event.currentTarget && live && preferences.followTime)
              setFollowPaused(true);
          }}
        >
          {!schedules.length ? (
            <p className="p-3">{t('Pre zobrazenie grafu vyplňte stanice a časy vlaku.')}</p>
          ) : (
            <div style={{ width, height, position: 'relative' }}>
              <div className="gvd-sticky-time" style={{ width }}>
                <svg width={width} height={44} aria-hidden="true">
                  <rect width={width} height={44} fill="var(--aero-panel-bg)" />
                  {current !== undefined && (
                    <text
                      x={x(current)}
                      y={16}
                      textAnchor="middle"
                      fontWeight={700}
                      fontSize={14}
                      fill="#31bc36"
                    >
                      {formatMinute(current).slice(0, 5)}
                    </text>
                  )}
                  {gridLines
                    .filter((minute) =>
                      live
                        ? minute % tickMinutes === 0 || (tickMinutes === 10 && minute % 30 === 0)
                        : (minute - minimum) % tickMinutes === 0,
                    )
                    .map((minute) => (
                      <text
                        key={minute}
                        x={x(minute)}
                        y={36}
                        textAnchor="middle"
                        fill="var(--aero-text)"
                        fontSize={11}
                      >
                        {formatMinute(minute)}
                        {minute >= 1440 ? ' +1' : ''}
                      </text>
                    ))}
                </svg>
              </div>
              <div className="gvd-sticky-stations" style={{ height }}>
                <div style={{ height }}>
                  {stations.map((station) => (
                    <button
                      type="button"
                      key={station.stationId}
                      onClick={() => toggleStation(station.stationId)}
                      aria-pressed={highlightedStations.includes(station.stationId)}
                      className={
                        !['Stanica', 'Odbočka', 'Výhybňa'].includes(
                          pointKind(getStationDisplayName(station.name)),
                        )
                          ? 'tpv-point-stop'
                          : 'tpv-point-major'
                      }
                      style={{ top: y(station.stationId) - 10 }}
                    >
                      <i
                        style={{
                          background: station.stationId === highlighted ? '#31bc36' : '#bbb',
                        }}
                      />
                      {getStationDisplayName(station.name)}
                    </button>
                  ))}
                </div>
              </div>
              <svg
                ref={svg}
                width={width}
                height={height}
                aria-label={t('Časový graf vlakov podľa GVD a EDD')}
                onPointerUp={finishDrag}
                onPointerDown={(e) => {
                  if (
                    !scroll.current ||
                    (e.button !== 1 &&
                      (e.button !== 0 || (e.target as Element).closest('[role="button"]')))
                  )
                    return;
                  e.preventDefault();
                  if (live && preferences.followTime) setFollowPaused(true);
                  pan.current = {
                    x: e.clientX,
                    y: e.clientY,
                    left: scroll.current.scrollLeft,
                    top: scroll.current.scrollTop,
                  };
                  e.currentTarget.setPointerCapture(e.pointerId);
                }}
                onPointerMove={(e) => {
                  if (
                    drag &&
                    (gesture.moved() || Math.hypot(e.clientX - drag.x, e.clientY - drag.y) >= 4)
                  ) {
                    gesture.mark();
                    setDragDelta(
                      Math.round(
                        (e.clientX - drag.x + (scroll.current?.scrollLeft || 0) - drag.scrollLeft) /
                          timeScale /
                          snapMinutes,
                      ) * snapMinutes,
                    );
                  }
                  if (!pan.current || !scroll.current) return;
                  scroll.current.scrollLeft = pan.current.left - (e.clientX - pan.current.x);
                  scroll.current.scrollTop = pan.current.top - (e.clientY - pan.current.y);
                }}
                onPointerCancel={() => {
                  pan.current = null;
                  setDrag(null);
                  setDragDelta(0);
                }}
              >
                <defs>
                  {live && (
                    <pattern
                      id={stationGridId}
                      patternUnits="userSpaceOnUse"
                      x={180}
                      y={0}
                      width={timeScale * 5}
                      height={10}
                    >
                      <path d="M 0 0 V 10" stroke="var(--tpv-grid-line)" strokeWidth={1.2} />
                      {timeScale >= 6 &&
                        [1, 2, 3, 4].map((minute) => (
                          <path
                            key={minute}
                            d={'M ' + timeScale * minute + ' 3 V 7'}
                            stroke="var(--tpv-grid-line)"
                            strokeWidth={0.65}
                          />
                        ))}
                    </pattern>
                  )}
                  <marker
                    id={markerId}
                    viewBox="0 0 10 10"
                    refX="9"
                    refY="5"
                    markerWidth="7"
                    markerHeight="7"
                    orient="auto"
                  >
                    <path d="M 0 0 L 10 5 L 0 10 z" fill="context-stroke" />
                  </marker>
                </defs>
                <rect width={width} height={height} fill="var(--tpv-bg)" />
                {gridLines.map((minute) => {
                  const hour = minute % 60 === 0;
                  const halfHour = minute % 30 === 0 && !hour;
                  const major = minute % 10 === 0;
                  return (
                    <g key={minute}>
                      <line
                        x1={x(minute)}
                        x2={x(minute)}
                        y1={44}
                        y2={major ? height - 20 : 49}
                        stroke="var(--tpv-grid-line)"
                        strokeWidth={hour ? 2 : halfHour ? 2 : major ? 0.75 : 0.55}
                        strokeDasharray={halfHour ? '5 5' : undefined}
                        opacity={major ? 1 : 0.75}
                      />
                      {(!live || major) && (
                        <text
                          className="tpv-inline-time"
                          x={x(minute)}
                          y={32}
                          textAnchor="middle"
                          fill="var(--aero-text)"
                          fontSize={11}
                        >
                          {formatMinute(minute)}
                          {minute >= 1440 ? ' +1' : ''}
                        </text>
                      )}
                    </g>
                  );
                })}
                {stations.map((station) => (
                  <g
                    key={station.stationId}
                    role="button"
                    tabIndex={0}
                    aria-label={t('Zvýrazniť stanicu {0}', station.name)}
                    onClick={() => toggleStation(station.stationId)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        toggleStation(station.stationId);
                      }
                    }}
                    style={{ cursor: 'pointer' }}
                  >
                    {live && (
                      <rect
                        x={180}
                        y={y(station.stationId) - 5}
                        width={width - 200}
                        height={10}
                        fill={'url(#' + stationGridId + ')'}
                        pointerEvents="none"
                      />
                    )}
                    <line
                      x1={175}
                      x2={width - 20}
                      y1={y(station.stationId)}
                      y2={y(station.stationId)}
                      stroke={
                        highlightedStations.includes(station.stationId) ? '#3386c0' : '#ffbf80'
                      }
                      strokeWidth={
                        highlightedStations.includes(station.stationId)
                          ? 2.5
                          : ['Stanica', 'Výhybňa'].includes(pointKind(station.name))
                            ? 1.5
                            : 0.7
                      }
                      strokeDasharray={
                        pointKind(station.name) === 'Zastávka'
                          ? '1 3'
                          : pointKind(station.name) === 'Odbočka'
                            ? '7 3 1 3'
                            : undefined
                      }
                    />
                    <circle
                      cx={8}
                      cy={y(station.stationId) - 9}
                      r={3}
                      fill={
                        highlightedStations.includes(station.stationId)
                          ? 'var(--sig-green)'
                          : 'var(--aero-text-muted)'
                      }
                    />
                    <text
                      x={18}
                      y={y(station.stationId) - 5}
                      fontSize={12}
                      fontWeight={pointKind(station.name) === 'Zastávka' ? 400 : 600}
                      fill="var(--aero-text)"
                    >
                      {getStationDisplayName(station.name)}
                    </text>
                  </g>
                ))}
                {schedules.map(({ train, stops }) => {
                  const plannedStops = unfoldStops(train.stops);
                  const color = ['Pom', 'Služ'].includes(train.trainType)
                    ? '#9b6835'
                    : colour(train);
                  const lineWidth =
                    trainStroke(train.trainType) *
                    (preferences.lineScale || 1) *
                    (train.$id === activeId ? 1.45 : 1);
                  const cancellation = live
                    ? trainCancellation(train, records as EddEntry[])
                    : undefined;
                  const cancelledIndex = cancellation
                    ? stops.findIndex(
                        (stop) => stationKey(stop.station) === stationKey(cancellation.fromStation),
                      )
                    : -1;
                  const cancelledPoints =
                    cancelledIndex < 0
                      ? []
                      : stops
                          .slice(cancelledIndex)
                          .flatMap((stop) =>
                            visible(stop.station)
                              ? [
                                  x(stop.arrivalMinute) + ',' + y(stop.station),
                                  x(stop.departureMinute) + ',' + y(stop.station),
                                ]
                              : [],
                          );
                  const points = stops.flatMap((stop) =>
                    visible(stop.station)
                      ? [
                          `${x(stop.arrivalMinute)},${y(stop.station)}`,
                          `${x(stop.departureMinute)},${y(stop.station)}`,
                        ]
                      : [],
                  );
                  const visibleStops = stops.filter((stop) => visible(stop.station));
                  const firstVisible = visibleStops[0],
                    lastVisible = visibleStops.at(-1);
                  const enters = !!firstVisible && stops.indexOf(firstVisible) > 0;
                  const leaves = !!lastVisible && stops.indexOf(lastVisible) < stops.length - 1;
                  const direction =
                    firstVisible && lastVisible && y(firstVisible.station) > y(lastVisible.station)
                      ? -1
                      : 1;
                  if (enters && firstVisible)
                    points.unshift(
                      x(firstVisible.arrivalMinute - 2) +
                        ',' +
                        (y(firstVisible.station) - direction * 35),
                    );
                  if (leaves && lastVisible)
                    points.push(
                      x(lastVisible.departureMinute + 2) +
                        ',' +
                        (y(lastVisible.station) + direction * 35),
                    );
                  const basePoints =
                    cancelledIndex < 0
                      ? points
                      : stops
                          .slice(0, cancelledIndex + 1)
                          .flatMap((stop, i) =>
                            visible(stop.station)
                              ? [
                                  x(stop.arrivalMinute) + ',' + y(stop.station),
                                  ...(i < cancelledIndex
                                    ? [x(stop.departureMinute) + ',' + y(stop.station)]
                                    : []),
                                ]
                              : [],
                          );
                  const events = stops.flatMap((stop) =>
                    actual(train)
                      .filter(
                        (r) =>
                          graphKey(r.stationId) === graphKey(stop.station) &&
                          (!(r as EddEntry).timetableId ||
                            (r as EddEntry).timetableId === train.$id),
                      )
                      .flatMap((r) =>
                        [
                          { time: r.actualArrival, reference: stop.arrivalMinute },
                          { time: r.actualDeparture, reference: stop.departureMinute },
                        ]
                          .filter((e) => recordedEddTimeSchema.safeParse(e.time).success)
                          .map((e) => ({
                            minute: alignClockMinute(e.time, e.reference),
                            station: stop.station,
                          })),
                      ),
                  );
                  const labelStop = visibleStops[0];
                  const label = numberLayouts.get(train.$id) || { x: 0, y: 0, angle: 0 };
                  return (
                    <g key={train.$id}>
                      {drag?.trainId === train.$id && dragDelta !== 0 && (
                        <path
                          d={chronologicalPath(
                            preview
                              ? stops.flatMap((stop, i) =>
                                  visible(stop.station)
                                    ? [
                                        x(stop.arrivalMinute + preview.offset(i, 'arrival')) +
                                          ',' +
                                          y(stop.station),
                                        x(stop.departureMinute + preview.offset(i, 'departure')) +
                                          ',' +
                                          y(stop.station),
                                      ]
                                    : [],
                                )
                              : points,
                          )}
                          stroke={color}
                          strokeWidth={4}
                          strokeDasharray="5 3"
                          fill="none"
                          pointerEvents="none"
                          opacity={0.5}
                        />
                      )}
                      <g
                        role="button"
                        className="tpv-train-path"
                        data-train-id={train.$id}
                        aria-pressed={train.$id === activeId}
                        tabIndex={0}
                        aria-label={`${train.trainType} ${train.trainNumber}`}
                        onClick={(event) => {
                          if (event.detail && gesture.moved()) return;
                          const ids = [
                            ...new Set(
                              document
                                .elementsFromPoint(event.clientX, event.clientY)
                                .map((element) =>
                                  element.closest('[data-train-id]')?.getAttribute('data-train-id'),
                                )
                                .filter((id): id is string => !!id),
                            ),
                          ];
                          if (ids.length > 1)
                            setOverlap({ x: event.clientX, y: event.clientY, ids });
                          else chooseTrain(train);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            chooseTrain(train);
                          }
                        }}
                        onPointerDown={(e) => {
                          gesture.reset();
                          if (!onEdit) e.preventDefault();
                          beginDrag(e, train);
                        }}
                        onPointerMove={(event) => showHover(train, stops, event)}
                        style={{
                          cursor: dragEnabled && train.$id === editableId ? 'ew-resize' : 'pointer',
                        }}
                      >
                        <path
                          d={chronologicalPath(basePoints)}
                          fill="none"
                          stroke={color}
                          strokeWidth={live ? lineWidth : train.$id === activeId ? 3.6 : 2}
                          markerEnd={leaves ? `url(#${markerId})` : undefined}
                          markerStart={enters ? `url(#${markerId})` : undefined}
                          strokeDasharray={
                            live
                              ? train.trainType === 'Lv'
                                ? '9 5'
                                : lineWidth + ' ' + lineWidth * 1.6
                              : undefined
                          }
                          strokeLinecap="butt"
                        />
                        <path
                          d={chronologicalPath(points)}
                          fill="none"
                          stroke="transparent"
                          strokeWidth={12}
                        />
                        <title>
                          {train.trainType} {train.trainNumber}
                        </title>
                        {labelStop && (
                          <text
                            x={0}
                            y={-10}
                            textAnchor="middle"
                            transform={`translate(${label.x},${label.y}) rotate(${label.angle})`}
                            stroke="var(--tpv-bg)"
                            strokeWidth={3}
                            paintOrder="stroke"
                            strokeLinejoin="round"
                            fill={color}
                            fontSize={live ? preferences.numberSize || 17 : 15}
                            fontWeight={train.$id === activeId ? 700 : 400}
                          >
                            {train.trainNumber}
                          </text>
                        )}
                      </g>
                      {live &&
                        recordedTrainSegments(
                          trains.find((item) => item.$id === train.$id) || train,
                          records as EddEntry[],
                          currentMinute,
                        )
                          .map((segment) =>
                            segment
                              .map((point) => {
                                if (
                                  visible(point.station) &&
                                  (!point.toward || visible(point.toward))
                                )
                                  return {
                                    x: x(point.minute),
                                    y: point.toward
                                      ? y(point.station) +
                                        (y(point.toward) - y(point.station)) * point.fraction!
                                      : y(point.station),
                                  };
                                const before = visibleStops
                                  .filter((stop) => stop.departureMinute <= point.minute)
                                  .at(-1);
                                const after = visibleStops.find(
                                  (stop) => stop.arrivalMinute >= point.minute,
                                );
                                if (!before || !after) return null;
                                const fraction =
                                  (point.minute - before.departureMinute) /
                                  Math.max(0.01, after.arrivalMinute - before.departureMinute);
                                return {
                                  x: x(point.minute),
                                  y:
                                    y(before.station) +
                                    (y(after.station) - y(before.station)) * fraction,
                                };
                              })
                              .filter((point): point is { x: number; y: number } => point !== null),
                          )
                          .map(
                            (segment, index) =>
                              segment.length > 1 && (
                                <polyline
                                  key={'recorded-' + index}
                                  className="tpv-recorded-path"
                                  points={segment.map((point) => point.x + ',' + point.y).join(' ')}
                                  fill="none"
                                  stroke={color}
                                  strokeWidth={lineWidth}
                                  pointerEvents="none"
                                />
                              ),
                          )}
                      {cancelledPoints.length > 1 && (
                        <polyline
                          points={cancelledPoints.join(' ')}
                          fill="none"
                          stroke="var(--tpv-cancelled)"
                          strokeWidth={train.$id === activeId ? 4.4 : 2.8}
                          strokeDasharray="3 4"
                          pointerEvents="none"
                        />
                      )}
                      {(!live || preferences.labelMode !== 'none') &&
                        (train.$id === activeId || live) &&
                        timeScale >= 5 &&
                        stops
                          .map((stop, index) => ({ stop, index }))
                          .filter(({ stop }) => visible(stop.station))
                          .map(({ stop, index }, i) => (
                            <text
                              key={i}
                              x={x(stop.departureMinute) + 7}
                              y={y(stop.station) - 7}
                              fill={color}
                              fontSize={10}
                              pointerEvents="none"
                            >
                              {preferences.labelMode === 'times'
                                ? stop.arrival === stop.departure
                                  ? stop.arrival
                                  : stop.arrival + '–' + stop.departure
                                : (() => {
                                    const planned = plannedStops[index];
                                    const arrival = Math.round(
                                      stop.arrivalMinute - planned.arrivalMinute,
                                    );
                                    const departure = Math.round(
                                      stop.departureMinute - planned.departureMinute,
                                    );
                                    const signed = (n: number) => (n > 0 ? '+' + n : String(n));
                                    if (!arrival && !departure) return '';
                                    if (
                                      stop.arrivalMinute !== stop.departureMinute &&
                                      index > 0 &&
                                      index < stops.length - 1
                                    )
                                      return signed(arrival) + ' / ' + signed(departure);
                                    return signed(index === stops.length - 1 ? arrival : departure);
                                  })()}
                            </text>
                          ))}
                      {events
                        .filter((e) => visible(e.station))
                        .map((e, i) => (
                          <circle key={i} cx={x(e.minute)} cy={y(e.station)} r={3} fill="#31bc36" />
                        ))}
                      {drag?.trainId === train.$id && preview && drag.stop !== undefined && (
                        <g
                          pointerEvents="none"
                          transform={`translate(${x((drag.field === 'arrival' ? stops[drag.stop].arrivalMinute : stops[drag.stop].departureMinute) + preview.delta)} ${y(stops[drag.stop].station) + (y(stops[drag.stop].station) < 45 ? 26 : -24)})`}
                        >
                          <rect x={-38} y={-13} width={76} height={25} rx={4} fill="#153858" />
                          <text y={4} textAnchor="middle" fill="white" fontSize={14}>
                            {preview.time}
                          </text>
                        </g>
                      )}
                      {onEdit &&
                        train.$id === activeId &&
                        stops.map(
                          (stop, index) =>
                            visible(stop.station) &&
                            (['arrival', 'departure'] as const).map((field) => (
                              <circle
                                key={`${index}/${field}`}
                                display={
                                  (index === 0 && field === 'arrival') ||
                                  (index === stops.length - 1 && field === 'departure')
                                    ? 'none'
                                    : undefined
                                }
                                cx={x(
                                  (field === 'arrival'
                                    ? stop.arrivalMinute
                                    : stop.departureMinute) +
                                    (drag?.trainId === train.$id
                                      ? (preview?.offset(index, field) ?? 0)
                                      : 0),
                                )}
                                cy={
                                  y(stop.station) +
                                  (stop.arrival === stop.departure
                                    ? field === 'arrival'
                                      ? -4
                                      : 4
                                    : 0)
                                }
                                r={5}
                                fill={color}
                                stroke="var(--aero-panel-bg)"
                                style={{ cursor: 'ew-resize' }}
                                onClick={(e) => e.stopPropagation()}
                                onPointerDown={(e) => beginDrag(e, train, index, field)}
                              >
                                <title>
                                  {t(field)} {stop[field]}
                                </title>
                              </circle>
                            )),
                        )}
                    </g>
                  );
                })}
                {current !== undefined && current >= minimum && current <= maximum && (
                  <g>
                    <line
                      x1={x(current)}
                      x2={x(current)}
                      y1={35}
                      y2={height - 20}
                      stroke="#31bc36"
                      strokeWidth={live ? 3 : 2}
                    />
                    <text
                      className="tpv-inline-time"
                      x={x(current)}
                      y={13}
                      fontSize={11}
                      fill="#31bc36"
                    >
                      {formatMinute(current)}
                    </text>
                  </g>
                )}
              </svg>
            </div>
          )}
        </div>
        {inspectorOpen && activeTrain && (
          <aside className="gvd-graph-inspector" aria-label={t('Časy vybraného vlaku')}>
            <strong>
              {activeTrain.trainType} {activeTrain.trainNumber}
            </strong>
            <table className="aero-grid">
              <thead>
                <tr>
                  <th>{t('Dopravňa')}</th>
                  <th>{t('Príchod')}</th>
                  <th>{t('Odchod')}</th>
                </tr>
              </thead>
              <tbody>
                {activeTrain.stops.map((stop, index) => (
                  <tr key={index}>
                    <td>
                      {stations.find(
                        (station) => stationKey(station.stationId) === stationKey(stop.station),
                      )?.name || getStationDisplayName(stop.station)}
                    </td>
                    {(['arrival', 'departure'] as const).map((field) => (
                      <td key={field}>
                        <GvdClockInput
                          label={t(field) + ' ' + (index + 1)}
                          disabled={
                            !onEdit ||
                            timeLocked(activeTrain, index, field) ||
                            (index === 0 && field === 'arrival') ||
                            (index === activeTrain.stops.length - 1 && field === 'departure') ||
                            activeTrain.$id !== editableId ||
                            (stop.kind === 'pass' && field === 'departure' && index > 0)
                          }
                          value={
                            (index === 0 && field === 'arrival') ||
                            (index === activeTrain.stops.length - 1 && field === 'departure')
                              ? ''
                              : stop[field]
                          }
                          onCommit={(input) => {
                            try {
                              onEdit?.(editTime(activeTrain, index, field, input, onward));
                              setClockError('');
                            } catch (error) {
                              setClockError(error instanceof Error ? error.message : String(error));
                            }
                          }}
                        />
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </aside>
        )}
      </div>
      <div className="gvd-graph-status" role="status">
        <span>
          {drag
            ? `${t('Posun časov')}: ${preview ? preview.time + ' · ' : ''}${(preview?.delta ?? dragDelta) > 0 ? '+' : ''}${preview?.delta ?? dragDelta} min`
            : hover ||
              t('Kliknutím vyberte vlak. Kolieskom posúvate čas, Ctrl + koliesko mení mierku.')}
        </span>
        <span>
          {schedules.length} / {trains.length} · {t('Vlaky v GVD')}
        </span>
      </div>
    </div>
  );
}
