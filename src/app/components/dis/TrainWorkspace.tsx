'use client';
import { ActionFeedback } from '@/app/components/ui/DispatcherFeedback';
import { disFetch } from '@/lib/dis/api-client';
import type { SessionClockSnapshot } from '@/lib/dis/clock';
import { operatingClockParts } from '@/lib/dis/clock';
import type { DriverTrain } from '@/lib/dis/driver-train';
import type { EddEntry } from '@/lib/dis/edd';
import { pointKind, type NetworkSnapshot } from '@/lib/dis/railway-network';
import type { Timetable } from '@/lib/dis/timetable';
import { clockMinutes, formatMinute, stationKey } from '@/lib/dis/timetable';
import {
  lastReportedStop,
  trainCancellation,
  trainOverviewPoints,
  trainProgress,
} from '@/lib/dis/train-progress';
import { useDisResource } from '@/lib/dis/use-dis-resource';
import { useLeaseClock } from '@/lib/dis/use-lease-clock';
import { useTranslation } from '@/lib/i18n/client';
import { getStationDisplayName } from '@/lib/station/display-name';
import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { GvdDialog } from './GvdDialog';
import './train-workspace.css';
export type TrafficSnapshot = {
  timetables: Timetable[];
  records: EddEntry[];
  drivers: DriverTrain[];
  clock?: SessionClockSnapshot;
  placeId?: string;
};
const initial: TrafficSnapshot = { timetables: [], records: [], drivers: [] };
const Context = createContext<{
  value: TrafficSnapshot;
  minute?: number;
  date: string;
  openTrain: (number: string, train?: Timetable) => void;
  refresh: () => Promise<void>;
  applyRecord: (record: EddEntry) => void;
  error: string | null;
  available: boolean;
  sessionId: string;
  stationId: string;
  writable: boolean;
  updatedAt: number;
  canManageCancellations: boolean;
}>({
  value: initial,
  date: '',
  openTrain: () => {},
  refresh: async () => {},
  applyRecord: () => {},
  error: null,
  available: false,
  sessionId: '',
  stationId: '',
  writable: false,
  updatedAt: 0,
  canManageCancellations: false,
});
export const useTrainWorkspace = () => useContext(Context);
export function TrainWorkspace({
  sessionId,
  active,
  stationId = '',
  writable = false,
  canManageCancellations = false,
  children,
}: {
  sessionId: string;
  active: boolean;
  stationId?: string;
  writable?: boolean;
  canManageCancellations?: boolean;
  children: ReactNode;
}) {
  const [selection, setSelection] = useState<{ number: string; train?: Timetable }>({ number: '' });
  const number = selection.number;
  const openTrain = useCallback(
    (number: string, train?: Timetable) => setSelection({ number, train }),
    [],
  );
  const enabled = !!sessionId && (active || !!number);
  const { value, error, refresh, applyConfirmed, receivedAt } = useDisResource<TrafficSnapshot>(
    enabled ? '/api/dis/traffic?' + new URLSearchParams({ sessionId, liveOnly: 'true' }) : null,
    initial,
    20000,
  );
  const { value: catalogue, error: catalogueError } = useDisResource<{ timetables: Timetable[] }>(
    enabled ? '/api/dis/session-timetables?' + new URLSearchParams({ sessionId }) : null,
    { timetables: [] },
    120000,
  );
  const applyRecord = useCallback(
    (record: EddEntry) => {
      if (record.sessionId !== sessionId) return;
      applyConfirmed((previous) => ({
        ...previous,
        records: [...previous.records.filter((item) => item.$id !== record.$id), record],
      }));
    },
    [sessionId, applyConfirmed],
  );
  const now = useLeaseClock();
  const parts = operatingClockParts(value.clock?.offsetMinutes || 0, now);
  const current = useMemo(
    () =>
      value.clock?.sessionId === sessionId
        ? { ...value, timetables: catalogue.timetables }
        : initial,
    [value, catalogue, sessionId],
  );
  const minute = current.clock ? clockMinutes(parts.minuteTime) : undefined;
  const context = useMemo(
    () => ({
      value: current,
      minute,
      date: parts.date,
      openTrain,
      refresh,
      applyRecord,
      error: error || catalogueError,
      available: !!sessionId,
      updatedAt: receivedAt,
      sessionId,
      stationId,
      writable,
      canManageCancellations,
    }),
    [
      current,
      minute,
      parts.date,
      refresh,
      applyRecord,
      error,
      catalogueError,
      receivedAt,
      sessionId,
      stationId,
      writable,
      canManageCancellations,
      openTrain,
    ],
  );
  return (
    <Context.Provider value={context}>
      {children}
      {number && (
        <TrainOverview
          key={number}
          number={number}
          fallback={selection.train}
          onClose={() => setSelection({ number: '' })}
        />
      )}
    </Context.Provider>
  );
}
function TrainOverview({
  number,
  onClose,
  fallback,
}: {
  number: string;
  onClose: () => void;
  fallback?: Timetable;
}) {
  const t = useTranslation();
  const {
    value,
    minute,
    error,
    stationId,
    sessionId,
    writable,
    canManageCancellations,
    refresh,
    applyRecord,
  } = useTrainWorkspace();
  const { value: network } = useDisResource<NetworkSnapshot | null>(
    value.placeId
      ? '/api/dis/railway-network?' + new URLSearchParams({ placeId: value.placeId })
      : null,
    null,
    60000,
  );
  const [cancelling, setCancelling] = useState(false);
  const cancellationLock = useRef(false);
  const [cancelFrom, setCancelFrom] = useState('');
  const [cancelReason, setCancelReason] = useState('');
  const [cancelError, setCancelError] = useState('');
  const found = value.timetables.filter((train) => train.trainNumber === number);
  const matches = found.length ? found : fallback ? [fallback] : [];
  const [chosen, setChosen] = useState('');
  const train = matches.find((train) => train.$id === chosen) || matches[0];
  const progress = train ? trainProgress(train, value.records, minute) : [];
  const last = lastReportedStop(progress);
  const overview = train ? trainOverviewPoints(train, network?.network) : [];
  const localRecord = value.records.find(
    (r) =>
      r.stationId === stationId &&
      (r.timetableId ? r.timetableId === train?.$id : r.trainNumber === number),
  );
  const own =
    progress.find(
      (stop) =>
        stationKey(getStationDisplayName(stop.station)) ===
        stationKey(getStationDisplayName(stationId)),
    )?.record || localRecord;
  const cancellationRecord = value.records.find(
    (record) =>
      (record.timetableId === train?.$id ||
        (!record.timetableId && record.trainNumber === train?.trainNumber)) &&
      record.cancellation,
  );
  const canCancel = canManageCancellations || (writable && !!own);
  const ownIndex = progress.findIndex(
    (stop) =>
      stationKey(getStationDisplayName(stop.station)) ===
      stationKey(getStationDisplayName(stationId)),
  );
  const cancellation = train ? trainCancellation(train, value.records) : null;
  const cancellationOptions = progress.filter(
    (stop) =>
      stop.index >= (canManageCancellations ? 0 : ownIndex) &&
      stop.index < progress.length - 1 &&
      !progress.some(
        (later) =>
          (later.index >= stop.index && later.departureRecorded) ||
          (later.index > stop.index && later.arrivalRecorded),
      ),
  );
  const selectedCancellationPoint = cancellationOptions.some((stop) => stop.station === cancelFrom)
    ? cancelFrom
    : cancellationOptions[0]?.station || '';
  async function cancelTrain(restore = false) {
    if (!train || !canCancel || cancellationLock.current) return;
    cancellationLock.current = true;
    setCancelling(true);
    setCancelError('');
    try {
      const result = await disFetch<{ record: EddEntry }>(
        canManageCancellations ? '/api/dis/train-cancellation' : '/api/dis/edd',
        {
          method: 'POST',
          body: JSON.stringify(
            canManageCancellations
              ? {
                  sessionId,
                  timetableId: train.$id,
                  fromStation: restore ? cancellation!.fromStation : selectedCancellationPoint,
                  reason: cancelReason,
                  restore,
                  expectedRevision: cancellationRecord?.revision,
                }
              : {
                  command: 'edit',
                  sessionId,
                  stationId,
                  id: own!.$id,
                  expectedRevision: own!.revision,
                  action: restore ? 'restore-route' : 'cancel-route',
                  cancellationFrom: selectedCancellationPoint,
                  reason: cancelReason,
                },
          ),
        },
      );
      applyRecord(result.record);
      void refresh().catch((error) =>
        setCancelError(error instanceof Error ? error.message : String(error)),
      );
      setCancelReason('');
    } catch (error) {
      setCancelError(error instanceof Error ? error.message : String(error));
    } finally {
      cancellationLock.current = false;
      setCancelling(false);
    }
  }
  const driver = value.drivers.find(
    (driver) =>
      driver.timetableId === train?.$id || (!driver.timetableId && driver.trainNumber === number),
  );
  return (
    <GvdDialog
      title={
        t('Vlak') +
        ' ' +
        (train?.trainType || '') +
        ' ' +
        number +
        (driver?.userName ? ' · ' + driver.userName : '')
      }
      onClose={onClose}
    >
      <div className="train-overview-body">
        <ActionFeedback message={t(error)} error />
        {matches.length > 1 && (
          <label>
            {t('Cestovný poriadok')}
            <select
              className="aero-select"
              value={train?.$id}
              onChange={(e) => setChosen(e.target.value)}
            >
              {matches.map((train) => (
                <option key={train.$id} value={train.$id}>
                  {getStationDisplayName(train.stops[0]?.station || '')} →{' '}
                  {getStationDisplayName(train.stops.at(-1)?.station || '')}
                </option>
              ))}
            </select>
          </label>
        )}
        {!train ? (
          <p>{t('Pre tento vlak zatiaľ nie je dostupný cestovný poriadok.')}</p>
        ) : (
          <>
            <p className="train-overview-route">
              {getStationDisplayName(train.stops[0].station)} →{' '}
              {getStationDisplayName(train.stops.at(-1)!.station)}
            </p>
            {train.notes && <p className="train-overview-key">{train.notes}</p>}
            <dl className="train-overview-facts">
              <div>
                <dt>{t('Rušňovodič')}</dt>
                <dd>{driver?.userName || '—'}</dd>
              </div>
              <div>
                <dt>{t('Najvyššia rýchlosť')}</dt>
                <dd>{t('{0} km/h', train.maxSpeed)}</dd>
              </div>
              <div>
                <dt>{t('Hmotnosť (t)')}</dt>
                <dd>{driver?.tonnage ?? '—'}</dd>
              </div>
              <div>
                <dt>{t('Posledný zápis výpravcu')}</dt>
                <dd>
                  {last
                    ? getStationDisplayName(last.station) +
                      ' · ' +
                      formatMinute(last.departureRecorded ? last.departure : last.arrival)
                    : t('Zatiaľ bez hlásenia')}
                </dd>
              </div>
            </dl>
            <p className="train-overview-key">
              {t('Zelená: zapísané výpravcom. Odhady nie sú potvrdenou polohou vlaku.')}
            </p>
            <table className="aero-grid train-overview-table">
              <thead>
                <tr>
                  {['Dopravňa', 'Príchod', 'Odchod', 'Koľaj', 'Meškanie / náskok'].map((label) => (
                    <th key={label}>{t(label)}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {overview.map((point, rowIndex) => {
                  if (point.index === undefined)
                    return (
                      <tr key={'route-' + rowIndex}>
                        <th
                          className={
                            ['Stanica', 'Odbočka', 'Výhybňa'].includes(
                              pointKind(getStationDisplayName(point.station)),
                            )
                              ? 'train-point-major'
                              : 'train-point-minor'
                          }
                        >
                          {getStationDisplayName(point.station)}
                          <small>{t('Prechádzajúci')}</small>
                        </th>
                        <td>—</td>
                        <td>—</td>
                        <td>—</td>
                        <td>—</td>
                      </tr>
                    );
                  const i = point.index;
                  const stop = progress[i];
                  const untimedPass =
                    train.stops[i].kind === 'pass' &&
                    pointKind(getStationDisplayName(stop.station)) === 'Zastávka';
                  return (
                    <tr key={i} className={last?.index === i ? 'train-last-report' : ''}>
                      <th
                        className={
                          ['Stanica', 'Odbočka', 'Výhybňa'].includes(
                            pointKind(getStationDisplayName(stop.station)),
                          )
                            ? 'train-point-major'
                            : 'train-point-minor'
                        }
                      >
                        {getStationDisplayName(stop.station)}
                        <small>
                          {t(
                            i === 0
                              ? 'Vychádzajúci'
                              : i === progress.length - 1
                                ? 'Končiaci'
                                : train.stops[i].kind === 'pass'
                                  ? 'Prechádzajúci'
                                  : 'Zastavujúci',
                          )}
                        </small>
                      </th>
                      {(['arrival', 'departure'] as const).map((event) => {
                        const excluded =
                          untimedPass ||
                          (event === 'arrival' ? i === 0 : i === progress.length - 1);
                        const recorded =
                          event === 'arrival' ? stop.arrivalRecorded : stop.departureRecorded;
                        const planned =
                          event === 'arrival' ? stop.plannedArrival : stop.plannedDeparture;
                        const actual = stop[event];
                        return (
                          <td
                            key={event}
                            className={recorded ? 'train-time-recorded' : 'train-time-estimated'}
                          >
                            {excluded ? (
                              '—'
                            ) : (
                              <>
                                <strong>{formatMinute(actual).slice(0, 5)}</strong>
                                <small>
                                  {t(
                                    recorded
                                      ? 'Zapísané'
                                      : stop.reconstructed
                                        ? 'Spätne odhadnuté'
                                        : 'Odhad',
                                  )}{' '}
                                  · {t('Plán')}: {formatMinute(planned).slice(0, 5)}
                                </small>
                                {stop.dwell && event === 'departure' && <small>{t('Pobyt')}</small>}
                              </>
                            )}
                          </td>
                        );
                      })}
                      <td>{stop.record?.track || train.stops[i].track || '–'}</td>
                      <td>
                        {(['arrival', 'departure'] as const).map((event) => {
                          if (
                            untimedPass ||
                            (event === 'arrival' && i === 0) ||
                            (event === 'departure' && i === progress.length - 1)
                          )
                            return null;
                          const delta = Math.round(
                            stop[event] -
                              (event === 'arrival' ? stop.plannedArrival : stop.plannedDeparture),
                          );
                          return (
                            <small
                              key={event}
                              className={
                                'train-delay ' +
                                (delta > 0 ? 'late' : delta < 0 ? 'early' : 'ontime')
                              }
                            >
                              <span>{t(event === 'arrival' ? 'Príchod' : 'Odchod')}</span>
                              <strong>
                                {delta ? (delta > 0 ? '+' : '') + delta + ' min' : t('Načas')}
                              </strong>
                            </small>
                          );
                        })}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {cancellation && (
              <p className="train-cancellation-notice">
                {t('Vlak zrušený od dopravného bodu')}:{' '}
                <strong>{getStationDisplayName(cancellation.fromStation)}</strong> ·{' '}
                {cancellation.reason}
              </p>
            )}
            {canCancel && (
              <details className="train-cancellation">
                <summary>{t('Zrušenie vlaku v relácii')}</summary>
                <p>
                  {t(
                    'Zrušenie platí od vybraného bodu po cieľ. Už zapísané pohyby zostanú zachované.',
                  )}
                </p>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void cancelTrain(!!cancellation);
                  }}
                >
                  {!cancellation && (
                    <label>
                      {t('Od dopravného bodu')}
                      <select
                        className="aero-select"
                        value={selectedCancellationPoint}
                        onChange={(e) => setCancelFrom(e.target.value)}
                      >
                        {!cancellationOptions.length && (
                          <option value="">{t('Žiadny ďalší dopravný bod')}</option>
                        )}
                        {cancellationOptions.map((stop) => (
                          <option key={stop.station} value={stop.station}>
                            {getStationDisplayName(stop.station)}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                  <label>
                    {t('Dôvod')}
                    <input
                      className="aero-input"
                      value={cancelReason}
                      maxLength={500}
                      onChange={(e) => setCancelReason(e.target.value)}
                    />
                  </label>
                  <button
                    className="aero-btn"
                    disabled={
                      cancelling ||
                      (!cancellation && !selectedCancellationPoint) ||
                      !cancelReason.trim() ||
                      (!!cancellation && !canManageCancellations && !own?.cancellation)
                    }
                  >
                    {t(cancellation ? 'Obnoviť vlak' : 'Zrušiť vlak')}
                  </button>
                </form>
                <ActionFeedback message={t(cancelError)} error />
              </details>
            )}
          </>
        )}
      </div>
    </GvdDialog>
  );
}
