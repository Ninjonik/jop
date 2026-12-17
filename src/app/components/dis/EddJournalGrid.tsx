'use client';
import { AeroIcon } from '@/app/components/ui/AeroIcon';
import { eddClock, formatEddMessage, type EddEntry, type EddHandover } from '@/lib/dis/edd';
import {
  canEditJournalColumn,
  confirmedTelephoneMode,
  isJournalEntry,
  isTelephoneJournalColumn,
  journalClearanceActive,
  journalDeviation,
  journalOrder,
  journalRows,
  parseJournalTime,
  telephoneProcedureApplies,
  type JournalColumn,
  type JournalSide,
} from '@/lib/dis/edd-journal';
import { clockMinutes, formatMinute, stationKey, type Timetable } from '@/lib/dis/timetable';
import { trainProgress, type TrainStopProgress } from '@/lib/dis/train-progress';
import { useLocale, useTranslation } from '@/lib/i18n/client';
import { getStationDisplayName } from '@/lib/station/display-name';
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { EddHelp } from './EddHelp';
import { GvdDialog } from './GvdDialog';
import { playDepartureOfferSound } from './message-sounds';

type Field = JournalColumn | 'movement';
type Draft = {
  record: EddEntry;
  side: JournalSide;
  field: Field;
  value: string;
  original: string;
  date: string;
  reason: string;
};
const columns: { field: Field; label: string; width: number }[] = [
  { field: 'lineTrack', label: 'Trať. koľ.', width: 45 },
  { field: 'expectedDeparture', label: 'Predv. odchod', width: 77 },
  { field: 'acceptedAt', label: 'Prijatie', width: 67 },
  { field: 'neighbourDeparture', label: 'Odchod sus. stanice', width: 79 },
  { field: 'stationTrack', label: 'Stan. koľ.', width: 48 },
  { field: 'movement', label: 'Príchod / odchod', width: 82 },
  { field: 'clearanceAt', label: 'Odhláška', width: 67 },
];
function cellValue(r: EddEntry, side: JournalSide, field: Field) {
  if (field === 'movement')
    return (side === 'arrival' ? r.actualArrival : r.actualDeparture)?.slice(0, 5) || '';
  if (r.journal?.[side]?.[field]) return r.journal[side]![field]!.value;
  if (field === 'lineTrack') return r.suggestedLineTracks?.[side] || '';
  if (field !== 'stationTrack') return '';
  const otherSide = side === 'arrival' ? 'departure' : 'arrival';
  return r.journal?.[otherSide]?.stationTrack ? '' : r.track;
}
const isTrack = (field: Field) => field === 'lineTrack' || field === 'stationTrack';
export function EddJournalGrid({
  active = true,
  records,
  timetables,
  controlledStations,
  date,
  now,
  busy,
  writable,
  onCommand,
  messages = [],
  handovers = [],
  stationId = '',
  workplace = [stationId],
  combined = false,
  operatorId = '',
  notificationRecords = records,
  onOpen,
  onCopy,
  onDetails,
  isCancelled,
}: {
  active?: boolean;
  records: EddEntry[];
  timetables: Timetable[];
  controlledStations: string[];
  date: string;
  now: string;
  busy: boolean;
  writable: boolean;
  onCommand: (payload: object, reportError?: (message: string) => void) => Promise<boolean>;
  handovers?: EddHandover[];
  messages?: import('@/lib/dis/edd').EddMessage[];
  stationId?: string;
  workplace?: string[];
  combined?: boolean;
  operatorId?: string;
  notificationRecords?: EddEntry[];
  onOpen: (record: EddEntry) => void;
  onCopy: (record: EddEntry) => void;
  onDetails: (record: EddEntry) => void;
  isCancelled: (record: EddEntry) => boolean;
}) {
  const t = useTranslation();
  const locale = useLocale();
  const [view, setView] = useState<'journal' | 'plan'>('journal');
  const [drafts, setDrafts] = useState<Partial<Record<'journal' | 'plan', Draft>>>({});
  const draft = drafts[view] || null;
  const setDraft = useCallback(
    (value: Draft | null) => setDrafts((previous) => ({ ...previous, [view]: value || undefined })),
    [view],
  );
  const [help, setHelp] = useState(false);
  const [error, setError] = useState('');
  const [selected, setSelected] = useState('');
  const [notes, setNotes] = useState<{
    record: EddEntry;
    text: string;
    category: string;
    minutes: number;
    explanation: string;
  } | null>(null);
  const table = useRef<HTMLTableElement>(null);
  const workspace = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const unfocus = () => {
      setSelected('');
      const active = document.activeElement as HTMLElement | null;
      if (active && workspace.current?.contains(active)) active.blur();
    };
    const outside = (event: PointerEvent) => {
      const target = event.target as HTMLElement | null;
      if (
        target?.closest?.(
          '.edd-journal-table tbody,[data-edd-cell],.edd-cell-input,.edd-cell-editor,.edd-journal-tools,.gvd-dialog',
        )
      )
        return;
      unfocus();
      // A changed draft is retained, never silently saved or discarded on blur.
      if (draft && draft.value === draft.original) setDraft(null);
    };
    const escape = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape' || notes || busy) return;
      setDraft(null);
      setError('');
      unfocus();
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', escape);
    };
  }, [draft, notes, busy, setDraft]);
  const submitting = useRef(false);
  const expectedRequest = useRef<{ signature: string; id: string } | null>(null);
  const trains = useMemo(
    () => new Map(timetables.map((train) => [train.$id, train])),
    [timetables],
  );
  const controlled = useMemo(
    () => new Set(controlledStations.map(stationKey)),
    [controlledStations],
  );
  const journalScroll = useRef<HTMLDivElement>(null);
  const followsJournal = useRef(false);
  const [archived, setArchived] = useState<Set<string>>(new Set());
  const [menu, setMenu] = useState<EddEntry | null>(null);
  const responses = new Map(
    messages.filter((m) => m.expectedDepartureReply).map((m) => [m.replyToId, m]),
  );
  const incoming = messages
    .filter((m) => m.kind === 'expected' && workplace.includes(m.toStation) && !responses.has(m.id))
    .reverse();
  const [selectedOfferId, setSelectedOfferId] = useState('');
  const offer = incoming.find((message) => message.id === selectedOfferId) || incoming[0];
  const firstOfferId = incoming[0]?.id;
  const [ack, setAck] = useState<string[]>([]);
  const actuals = notificationRecords
    .flatMap((r) => {
      const d = r.incomingDeparture;
      if (
        r.actualArrival ||
        r.actualDeparture ||
        !d ||
        d.userId === operatorId ||
        !d.at ||
        typeof window === 'undefined'
      )
        return [];
      const key = JSON.stringify(['edd-actual', operatorId, r.sessionId, r.stationId, d.id]);
      try {
        if (localStorage.getItem(key)) return [];
      } catch {}
      return ack.includes(key) ? [] : [{ ...d, key, train: r.trainNumber, to: r.stationId }];
    })
    .sort((a, b) => a.at.localeCompare(b.at));
  const arrival = actuals[0];
  const actualId = arrival?.key;
  useEffect(() => {
    if (active && writable && !firstOfferId && actualId)
      playDepartureOfferSound(actualId, 'actualDeparture');
  }, [active, writable, actualId, firstOfferId]);
  useEffect(() => {
    if (active && writable && firstOfferId) playDepartureOfferSound(firstOfferId);
  }, [active, writable, firstOfferId]);
  const showOffers = active && writable && !notes && !menu && !!offer;
  function telephoneNeighbour(record: EddEntry, side: JournalSide, field: Field = 'clearanceAt') {
    const neighbour = record.neighbourStations?.[side];
    if (!neighbour) return undefined;
    if (record.blockWorking?.[side] === 'telephone') return neighbour;
    const track = record.journal?.[side]?.lineTrack?.value || record.suggestedLineTracks?.[side];
    const mode = confirmedTelephoneMode(messages, record.stationId, neighbour, track);
    return telephoneProcedureApplies(
      mode,
      field === 'acceptedAt' ? 'acceptedAt' : 'clearanceAt',
      side === 'departure' ? record.stationId : neighbour,
    )
      ? neighbour
      : undefined;
  }
  async function answerOffer(message: (typeof messages)[number], accept: boolean) {
    setError('');
    const saved = await onCommand(
      {
        command: 'send',
        requestId: crypto.randomUUID(),
        toStation: message.fromStation,
        trainNumber: message.trainNumber,
        kind: accept ? 'accept' : 'wait',
        replyToId: message.id,
        time: message.time,
      },
      (error) => setError(t(error)),
    );
    if (saved) setSelectedOfferId(incoming[incoming.indexOf(message) + 1]?.id || '');
  }
  const shown = records.filter((r) =>
    view === 'journal' ? isJournalEntry(r) && !archived.has(r.$id) : !isJournalEntry(r),
  );
  if (view === 'journal') shown.sort(journalOrder);
  const lastJournalRow = view === 'journal' ? shown.at(-1)?.$id : undefined;
  useEffect(() => {
    const node = journalScroll.current;
    if (node && lastJournalRow && followsJournal.current) node.scrollTop = node.scrollHeight;
  }, [lastJournalRow]);
  function direction(r: EddEntry, side: JournalSide) {
    const train =
      trains.get(r.timetableId || '') ||
      timetables.find((train) => train.trainNumber === r.trainNumber);
    const i =
      train?.stops.findIndex((stop) => stationKey(stop.station) === stationKey(r.stationId)) ?? -1;
    if (!train || i < 0) return '—';
    const rest = side === 'arrival' ? train.stops.slice(0, i).reverse() : train.stops.slice(i + 1);
    const point = rest.find((stop) => controlled.has(stationKey(stop.station)));
    return point ? getStationDisplayName(point.station) : '—';
  }
  const parkedDrafts = useRef(new Map<string, Draft>());
  function begin(record: EddEntry, side: JournalSide, field: Field, initial?: string) {
    if (
      field !== 'movement' &&
      !canEditJournalColumn(side, field, !!telephoneNeighbour(record, side, field))
    )
      return;
    if (
      field === 'expectedDeparture' &&
      side === 'departure' &&
      workplace.includes(record.neighbourStations?.departure || '')
    ) {
      setError(t('Obe dopravne ovládate vy. Zapíšte skutočný odchod.'));
      return;
    }
    if (busy || !writable || isCancelled(record) || record.status === 'cancelled') return;
    if (field === 'movement' && record.lockedEvents?.[side]) return;
    const key = (d: Pick<Draft, 'record' | 'side' | 'field'>) =>
      [view, d.record.$id, d.side, d.field].join(':');
    if (draft) parkedDrafts.current.set(key(draft), draft);
    const original = cellValue(record, side, field);
    setSelected(record.$id);
    setError('');
    const targetKey = key({ record, side, field });
    const parked = parkedDrafts.current.get(targetKey);
    if (parked) {
      parkedDrafts.current.delete(targetKey);
      setDraft(parked);
      return;
    }
    setDraft({
      record,
      side,
      field,
      original: field === 'lineTrack' ? record.journal?.[side]?.lineTrack?.value || '' : original,
      value: initial ?? original,
      date:
        record.eventDates[side] || record.journal?.[side]?.[field as JournalColumn]?.date || date,
      reason: '',
    });
  }
  function moveFocus(key: string, offset: number) {
    requestAnimationFrame(() => {
      const cells = Array.from(
        table.current?.querySelectorAll<HTMLButtonElement>(
          'button[data-edd-cell]:not(:disabled)',
        ) || [],
      );
      const i = cells.findIndex((cell) => cell.dataset.eddCell === key);
      cells[Math.max(0, Math.min(cells.length - 1, i + offset))]?.focus();
    });
  }
  async function save(offset = 0) {
    if (!draft || busy || submitting.current) return;
    submitting.current = true;
    setError('');
    const d = draft;
    const key = [d.record.$id, d.side, d.field].join(':');
    try {
      const latest = records.find((record) => record.$id === d.record.$id);
      if (
        latest &&
        latest.revision !== d.record.revision &&
        cellValue(latest, d.side, d.field) !== cellValue(d.record, d.side, d.field)
      )
        throw new Error('Údaj sa medzitým zmenil. Zrušte úpravu a otvorte bunku znova.');
      const parsed = isTrack(d.field)
        ? { time: d.value.trim(), date: d.date }
        : parseJournalTime(
            d.value,
            d.side === 'arrival' ? d.record.schedArrival : d.record.schedDeparture,
            d.date,
          );
      const telephoneWorking = isTelephoneJournalColumn(d.field);
      const neighbour = telephoneNeighbour(d.record, d.side, d.field);
      if (telephoneWorking && !neighbour) {
        setError(t('Tento údaj je dostupný iba pri telefonickom dorozumievaní.'));
        return;
      }
      let payload: object;
      if (d.field === 'expectedDeparture' && d.side === 'departure') {
        const toStation = (latest || d.record).neighbourStations?.departure;
        if (!toStation)
          throw new Error('Pre tento vlak sa nepodarilo určiť nasledujúcu riadenú dopravňu.');
        const offer = {
          command: 'send',
          kind: 'expected',
          lineTrack:
            d.record.journal?.departure?.lineTrack?.value ||
            d.record.suggestedLineTracks?.departure ||
            undefined,
          eddOnly: true,
          passage: d.record.movement === 'pass' && !d.record.actualArrival,
          toStation,
          trainNumber: d.record.trainNumber,
          time: parsed.time,
          date: parsed.date,
          text: d.reason.trim(),
        };
        const signature = JSON.stringify([stationId, d.record.$id, offer]);
        if (expectedRequest.current?.signature !== signature)
          expectedRequest.current = { signature, id: crypto.randomUUID() };
        payload = { ...offer, requestId: expectedRequest.current.id };
      } else if (d.field === 'movement') {
        const event =
          d.side === 'departure' && d.record.movement === 'pass' && !d.record.actualArrival
            ? 'passage'
            : d.side;
        payload = {
          action: d.original ? 'correct' : 'record',
          event,
          time: parsed.time,
          date: parsed.date,
        };
      } else
        payload = {
          action: 'journal',
          telephoneWorking,
          telephoneNeighbour: neighbour,
          lineTrackContext:
            latest?.journal?.[d.side]?.lineTrack?.value || d.record.suggestedLineTracks?.[d.side],
          date: parsed.date,
          journalEdit: { side: d.side, column: d.field, value: parsed.time },
        };
      let rejection = '';
      if (
        await onCommand(
          {
            command: 'edit',
            ...payload,
            stationId: d.record.stationId,
            reason: d.reason,
            id: d.record.$id,
            expectedRevision: latest?.revision ?? d.record.revision,
          },
          (message) => {
            rejection = message;
          },
        )
      ) {
        expectedRequest.current = null;
        setDraft(null);
        setView('journal');
        moveFocus(key, offset);
      } else
        setError(
          t(rejection || 'Zápis nebol uložený. Údaje zostali rozpísané; skontrolujte hlásenie.'),
        );
    } catch (e) {
      setError(
        t(e instanceof Error && !('issues' in e) ? e.message : 'Čas musí mať formát HH:mm.'),
      );
    } finally {
      submitting.current = false;
    }
  }
  function keyDown(e: KeyboardEvent, record: EddEntry, side: JournalSide, field: Field) {
    const key = [record.$id, side, field].join(':');
    if (e.key.startsWith('Arrow')) {
      e.preventDefault();
      moveFocus(
        key,
        e.key === 'ArrowLeft'
          ? -1
          : e.key === 'ArrowRight'
            ? 1
            : e.key === 'ArrowUp'
              ? -columns.length
              : columns.length,
      );
    } else if (
      e.altKey &&
      !e.ctrlKey &&
      !e.metaKey &&
      e.key.toLowerCase() === 't' &&
      !isTrack(field)
    ) {
      e.preventDefault();
      begin(record, side, field, now);
    } else if (/^[0-9+-]$/.test(e.key) && !e.ctrlKey && !e.metaKey) {
      e.preventDefault();
      begin(record, side, field, e.key);
    }
  }
  const forecasts = useMemo(() => {
    const result = new Map<string, TrainStopProgress>();
    for (const train of timetables)
      for (const stop of trainProgress(train, records, clockMinutes(now)))
        if (stop.record) result.set(stop.record.$id, stop);
    return result;
  }, [timetables, records, now]);
  const selectedRecord = records.find((r) => r.$id === selected);
  return (
    <div ref={workspace} className="edd-journal-workspace">
      <div className="edd-toolbar">
        <button
          className="aero-btn"
          onClick={() =>
            setArchived(
              new Set(
                records
                  .filter(
                    (r) =>
                      (['departed', 'passed', 'cancelled'].includes(r.status) ||
                        (r.movement === 'terminus' && !!r.actualArrival)) &&
                      !journalRows(r).some((side) =>
                        journalClearanceActive(r, side, !!telephoneNeighbour(r, side)),
                      ),
                  )
                  .map((r) => r.$id),
              ),
            )
          }
        >
          {t('Archivácia')}
        </button>
        {!!archived.size && (
          <button className="aero-btn" onClick={() => setArchived(new Set())}>
            {t('Zobraziť archivované')}
          </button>
        )}
      </div>
      {view === 'journal' &&
        messages
          .filter(
            (message) =>
              message.telephoneScope && message.toStation === stationId && !message.acknowledgedAt,
          )
          .map((message) => (
            <div className="edd-toolbar edd-telephone-agreement" key={message.id}>
              <span>{formatEddMessage(message, locale)}</span>
              <button
                type="button"
                className="aero-btn"
                disabled={!writable || busy}
                onClick={() =>
                  void onCommand(
                    { command: 'receive', id: message.id, acknowledge: true },
                    (error) => setError(t(error)),
                  )
                }
              >
                {t('Potvrdiť účinnosť')}
              </button>
            </div>
          ))}
      {active && writable && !offer && !notes && !menu && arrival && (
        <GvdDialog compact title={t('Skutočný odchod')}>
          <div className="edd-offer-dialog">
            <div className="edd-offer-list">
              <table>
                <thead>
                  <tr>
                    {['Zo stanice', 'Do stanice', 'Vlak', 'Odchod', 'Trať. koľ.'].map((x) => (
                      <th key={x}>{t(x)}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {actuals.map((d) => (
                    <tr key={d.key} className={d.key === arrival.key ? 'edd-offer-selected' : ''}>
                      <td>{getStationDisplayName(d.from)}</td>
                      <td>{getStationDisplayName(d.to)}</td>
                      <td>{d.train}</td>
                      <td>{eddClock(d.time)}</td>
                      <td>{d.track || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="edd-offer-actions">
              <button
                type="button"
                className="aero-btn"
                onClick={() => {
                  try {
                    localStorage.setItem(arrival.key, '1');
                  } catch {}
                  setAck((a) => [...a, arrival.key]);
                }}
              >
                OK
              </button>
            </div>
          </div>
        </GvdDialog>
      )}
      {showOffers && offer && (
        <GvdDialog compact title={t('Ponúknuté predvídané odchody')}>
          <div className="edd-offer-dialog">
            <div className="edd-offer-list">
              <table>
                <thead>
                  <tr>
                    <th>{t('Zo stanice')}</th>
                    {workplace.length > 1 && <th>{t('Do stanice')}</th>}
                    <th>{t('Číslo vlaku')}</th>
                    <th>{t('Plán')}</th>
                    <th>{t('Predv. odchod')}</th>
                    <th>{t('Trať. koľ.')}</th>
                  </tr>
                </thead>
                <tbody>
                  {incoming.map((message) => {
                    const planned = timetables
                      .find((train) => train.trainNumber === message.trainNumber)
                      ?.stops.find((stop) =>
                        [message.fromStation, getStationDisplayName(message.fromStation)].some(
                          (name) => stationKey(stop.station) === stationKey(name),
                        ),
                      )?.departure;
                    return (
                      <tr
                        key={message.id}
                        className={message.id === offer.id ? 'edd-offer-selected' : undefined}
                        onClick={() => setSelectedOfferId(message.id)}
                      >
                        <td>{getStationDisplayName(message.fromStation)}</td>
                        {workplace.length > 1 && (
                          <td>{getStationDisplayName(message.toStation)}</td>
                        )}
                        <td>
                          <button
                            type="button"
                            aria-pressed={message.id === offer.id}
                            onClick={() => setSelectedOfferId(message.id)}
                            title={getStationDisplayName(message.fromStation)}
                          >
                            {message.trainNumber}
                          </button>
                        </td>
                        <td>{eddClock(planned)}</td>
                        <td title={message.passage ? t('Predvídaný prechod') : undefined}>
                          {eddClock(message.time)}
                        </td>
                        <td>{message.lineTrack || '—'}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            {offer.text && <p>{offer.text}</p>}
            {error && <p role="alert">{error}</p>}
            <div className="edd-offer-actions">
              <button
                type="button"
                className="aero-btn edd-offer-refuse"
                disabled={busy}
                onClick={() => void answerOffer(offer, false)}
              >
                {t('Odmietnuť')}
              </button>
              <button
                type="button"
                className="aero-btn edd-offer-confirm"
                disabled={busy}
                onClick={() => void answerOffer(offer, true)}
              >
                {t('Súhlas')}
              </button>
            </div>
          </div>
        </GvdDialog>
      )}
      {menu && (
        <GvdDialog compact title={menu.trainNumber} onClose={() => setMenu(null)}>
          <div className="edd-toolbar">
            <button
              className="aero-btn"
              onClick={() => {
                onCopy(menu);
                setMenu(null);
              }}
            >
              {t('Kopírovať')}
            </button>
            <button
              className="aero-btn"
              onClick={() => {
                onOpen(menu);
                setMenu(null);
              }}
            >
              {t('Údaje vlaku')}
            </button>
            {writable && (
              <button
                className="aero-btn"
                onClick={() => {
                  onDetails(menu);
                  setMenu(null);
                }}
              >
                {t('Upraviť')}
              </button>
            )}
          </div>
        </GvdDialog>
      )}
      <div className="edd-toolbar edd-journal-tools">
        <button
          className="aero-btn"
          aria-pressed={view === 'journal'}
          onClick={() => {
            setView('journal');
            setSelected('');
            setError('');
          }}
        >
          {t('Denník')}
        </button>
        <button
          className="aero-btn"
          aria-pressed={view === 'plan'}
          onClick={() => {
            setView('plan');
            setSelected('');
            setError('');
          }}
        >
          {t('Plán vlakov')} ({records.filter((r) => !isJournalEntry(r)).length})
        </button>
        <span className="edd-muted">
          {t('Zápis priamo do bunky · Enter uloží · Esc zruší · Alt+T teraz')}
        </span>
        <button className="aero-btn edd-help-button" onClick={() => setHelp(true)}>
          {t('Pomocník EDD')}
        </button>
        {selectedRecord && (
          <>
            <strong>
              {selectedRecord.trainType} {selectedRecord.trainNumber}
            </strong>
            <button className="aero-btn" onClick={() => onCopy(selectedRecord)}>
              {t('Kopírovať')}
            </button>
            <button
              className="aero-btn"
              disabled={!!draft}
              onClick={() => onDetails(selectedRecord)}
            >
              {t('Údaje vlaku')}
            </button>
            {writable && view === 'plan' && (
              <button
                className="aero-btn"
                disabled={busy || !!draft}
                onClick={async () => {
                  if (
                    await onCommand({
                      command: 'edit',
                      action: 'start',
                      id: selectedRecord.$id,
                      expectedRevision: selectedRecord.revision,
                    })
                  )
                    setView('journal');
                }}
              >
                {t('Zaradiť do denníka')}
              </button>
            )}
          </>
        )}
      </div>
      <div
        className="edd-table-scroll"
        ref={journalScroll}
        onScroll={(event) => {
          const node = event.currentTarget;
          followsJournal.current =
            view === 'journal' && node.scrollHeight - node.clientHeight - node.scrollTop < 28;
        }}
      >
        <table
          ref={table}
          className="edd-journal-table"
          aria-label={t('Elektronický dopravný denník')}
        >
          <colgroup>
            {combined && <col style={{ width: 110 }} />}
            <col style={{ width: 25 }} />
            <col style={{ width: 72 }} />
            <col style={{ width: 40 }} />
            <col style={{ width: 110 }} />
            {columns.slice(0, 6).map((c) => (
              <col key={c.field} style={{ width: c.width }} />
            ))}
            <col style={{ width: 52 }} />
            <col style={{ width: 67 }} />
            <col style={{ width: 30 }} />
            <col style={{ width: 30 }} />
          </colgroup>
          <thead>
            <tr>
              {combined && <th>{t('Dopravňa')}</th>}
              <th>{t('P/O')}</th>
              <th>{t('Číslo vlaku')}</th>
              <th>{t('Druh')}</th>
              <th>{t('Smer')}</th>
              {columns.slice(0, 6).map((c) => (
                <th key={c.field}>{t(c.label)}</th>
              ))}
              <th>{t('± min')}</th>
              <th>{t('Odhláška')}</th>
              <th title={t('Poznámka / príčina meškania')}>{'P'}</th>
              <th title={t('Opravený záznam')}>{'Z'}</th>
            </tr>
          </thead>
          {view === 'journal' &&
            messages.some((message) => message.telephoneScope && message.acknowledgedAt) && (
              <tbody className="edd-telephone-journal">
                {messages
                  .filter((message) => message.telephoneScope && message.acknowledgedAt)
                  .slice()
                  .reverse()
                  .map((message) => (
                    <tr key={message.id}>
                      <td colSpan={combined ? 15 : 14}>
                        {message.date} · {formatEddMessage(message, locale)}
                        {' · '}
                        {t('Potvrdené')}: {message.acknowledgedBy}
                        {message.acknowledgedOperatingTime &&
                          ' · ' + message.acknowledgedOperatingTime}
                      </td>
                    </tr>
                  ))}
              </tbody>
            )}
          {view === 'journal' && handovers.some((handover) => handover.to) && (
            <tbody className="edd-handover-rows">
              {handovers
                .filter((handover) => handover.to)
                .map((handover) => (
                  <tr key={handover.id}>
                    <td colSpan={combined ? 15 : 14}>
                      <details>
                        <summary>
                          {handover.date} · {handover.time} · {t('Odovzdal')} {handover.from} ·{' '}
                          {t('Prevzal')} {handover.to} · {handover.acceptedTime}
                        </summary>
                        <p>{handover.text}</p>
                      </details>
                    </td>
                  </tr>
                ))}
            </tbody>
          )}
          {shown.map((record) => {
            const rows = journalRows(record);
            const cancelled = record.status === 'cancelled' || isCancelled(record);
            const changed = record.history.some(
              (h) => h.action.startsWith('correct') || (h.action === 'journal' && !!h.reason),
            );
            const hasNote = !!record.notes;
            const disruption =
              !!record.disruption?.category && record.disruption.category !== 'none';
            return (
              <tbody
                key={record.$id}
                data-workplace={combined ? workplace.indexOf(record.stationId) % 4 : undefined}
                className={
                  (selected === record.$id ? 'edd-journal-selected ' : '') +
                  (record.actualArrival || record.actualDeparture ? 'edd-journal-recorded ' : '') +
                  (cancelled ? 'edd-journal-cancelled' : '')
                }
              >
                {rows.map((side) => {
                  const actual = side === 'arrival' ? record.actualArrival : record.actualDeparture;
                  const plan = side === 'arrival' ? record.schedArrival : record.schedDeparture;
                  const forecast = forecasts.get(record.$id);
                  const waiting = side === 'departure' && !actual && !!forecast?.dwell;
                  const deviation = waiting
                    ? Math.round(forecast!.departure - forecast!.plannedDeparture)
                    : journalDeviation(actual, plan);
                  function cell(field: Field) {
                    const key = [record.$id, side, field].join(':');
                    const editing =
                      draft?.record.$id === record.$id &&
                      draft.side === side &&
                      draft.field === field;
                    const value = cellValue(record, side, field);
                    const correction = record.history.findLast(
                      (event) => event.cell?.side === side && event.cell.field === field,
                    );
                    const neighbour = record.neighbourStations?.[side];
                    const expectedSource = record.journal?.[
                      side
                    ]?.expectedDeparture?.source?.replace(/^telephone:/, '');
                    const offer =
                      field === 'expectedDeparture'
                        ? messages.find((message) => {
                            if (
                              message.kind !== 'expected' ||
                              message.trainNumber !== record.trainNumber
                            )
                              return false;
                            const local =
                              side === 'arrival' ? message.toStation : message.fromStation;
                            const remote =
                              side === 'arrival' ? message.fromStation : message.toStation;
                            return (
                              local === record.stationId &&
                              (expectedSource && expectedSource !== 'manual'
                                ? message.id === expectedSource
                                : (!neighbour || neighbour === remote) &&
                                  (!value || message.time.slice(0, 5) === value))
                            );
                          })
                        : undefined;
                    const answer = offer && responses.get(offer.id);
                    const offerStatus =
                      answer?.kind === 'accept' ? 'accepted' : answer ? 'refused' : 'pending';
                    const passage =
                      field === 'movement' &&
                      side === 'arrival' &&
                      record.movement === 'pass' &&
                      !!record.actualDeparture &&
                      !record.actualArrival;
                    const locked = field === 'movement' && !!record.lockedEvents?.[side];
                    const label =
                      t(
                        field === 'movement'
                          ? side === 'arrival'
                            ? 'Príchod'
                            : 'Odchod'
                          : columns.find((c) => c.field === field)!.label,
                      ) +
                      ' ' +
                      record.trainNumber;
                    return (
                      <td
                        key={field}
                        className={
                          editing
                            ? 'edd-cell-editing'
                            : field === 'clearanceAt' &&
                                journalClearanceActive(
                                  record,
                                  side,
                                  !!telephoneNeighbour(record, side),
                                )
                              ? 'edd-clearance-active'
                              : ''
                        }
                      >
                        {correction?.cell && (
                          <span
                            className="edd-cell-correction"
                            title={
                              correction.cell.previous +
                              ' → ' +
                              value +
                              ' · ' +
                              correction.operator +
                              ' · ' +
                              eddClock(correction.operatingTime)
                            }
                            aria-label={t('Opravené')}
                          >
                            Z
                          </span>
                        )}
                        {offer && (
                          <span
                            className={'edd-offer-mark ' + offerStatus}
                            role="img"
                            aria-label={t(
                              offerStatus === 'accepted'
                                ? 'Potvrdené'
                                : offerStatus === 'refused'
                                  ? 'Odmietnuté'
                                  : 'Čaká na potvrdenie',
                            )}
                          />
                        )}
                        {editing ? (
                          <input
                            autoFocus
                            className="edd-cell-input"
                            aria-label={label}
                            value={draft.value}
                            maxLength={16}
                            disabled={busy}
                            onChange={(e) => setDraft({ ...draft, value: e.target.value })}
                            onKeyDown={(e) => {
                              if (e.key === 'Escape') {
                                e.preventDefault();
                                setDraft(null);
                                setError('');
                                setSelected('');
                                (e.currentTarget as HTMLInputElement).blur();
                              }
                              if (e.key === 'Enter' || e.key === 'Tab') {
                                e.preventDefault();
                                void save(e.key === 'Tab' ? (e.shiftKey ? -1 : 1) : 0);
                              }
                              if (
                                e.altKey &&
                                !e.ctrlKey &&
                                !e.metaKey &&
                                e.key.toLowerCase() === 't' &&
                                !isTrack(field)
                              ) {
                                e.preventDefault();
                                setDraft({ ...draft, value: now, date });
                              }
                            }}
                          />
                        ) : (
                          <button
                            type="button"
                            data-edd-cell={key}
                            className={
                              'edd-cell ' + (field === 'movement' && value ? 'edd-actual' : '')
                            }
                            aria-label={label + ' ' + (value || '—')}
                            disabled={
                              busy ||
                              !writable ||
                              cancelled ||
                              locked ||
                              (field !== 'movement' &&
                                !canEditJournalColumn(
                                  side,
                                  field,
                                  !!telephoneNeighbour(record, side, field),
                                ))
                            }
                            title={
                              locked
                                ? t('Potvrdené')
                                : field === 'stationTrack' && !value && record.track
                                  ? t('Plánovaná koľaj') + ': ' + record.track
                                  : field === 'acceptedAt' &&
                                      record.blockWorking?.[side] &&
                                      record.blockWorking[side] !== 'telephone'
                                    ? t(
                                        'Prijatie sa nevytvára z traťového súhlasu. Odhlášku zaznamená potvrdené uvoľnenie TZZ.',
                                      )
                                    : field === 'clearanceAt' &&
                                        record.journal?.[side]?.clearanceAt?.source.startsWith(
                                          'block:',
                                        )
                                      ? t('Odhláška zo zabezpečovacieho zariadenia')
                                      : field === 'movement'
                                        ? t('Plán') + ': ' + eddClock(plan)
                                        : undefined
                            }
                            onClick={() => begin(record, side, field)}
                            onKeyDown={(e) => keyDown(e, record, side, field)}
                          >
                            {passage
                              ? 'pr'
                              : value ||
                                (field === 'movement' && waiting
                                  ? '~' + formatMinute(forecast!.departure).slice(0, 5)
                                  : isTrack(field)
                                    ? '—'
                                    : '\u00a0')}
                          </button>
                        )}
                      </td>
                    );
                  }
                  return (
                    <tr
                      key={side}
                      onClick={() => setSelected(record.$id)}
                      onContextMenu={(e) => {
                        e.preventDefault();
                        setMenu(record);
                      }}
                    >
                      {combined && <td>{getStationDisplayName(record.stationId)}</td>}
                      <td>{side === 'arrival' ? 'P' : 'O'}</td>
                      <td>
                        <button className="edd-journal-number" onClick={() => onOpen(record)}>
                          {record.trainNumber}
                        </button>
                      </td>
                      <td>{record.trainType || '—'}</td>
                      <td className="edd-journal-direction" title={direction(record, side)}>
                        {direction(record, side)}
                      </td>
                      {columns.slice(0, 6).map((c) => cell(c.field))}
                      <td
                        className={
                          deviation === null
                            ? ''
                            : deviation > 0
                              ? 'edd-delay'
                              : deviation < 0
                                ? 'edd-early'
                                : ''
                        }
                      >
                        {deviation === null ? '' : deviation > 0 ? '+' + deviation : deviation}
                      </td>
                      {cell('clearanceAt')}
                      <td>
                        <button
                          className="edd-cell"
                          aria-label={t('Poznámka') + ' ' + record.trainNumber}
                          disabled={!!draft}
                          onClick={() =>
                            setNotes({
                              record,
                              text: record.notes || '',
                              category:
                                record.disruption?.category === 'none'
                                  ? ''
                                  : record.disruption?.category || '',
                              minutes: record.disruption?.minutes || 0,
                              explanation: record.disruption?.explanation || '',
                            })
                          }
                        >
                          {hasNote && disruption ? 'X' : hasNote ? 'P' : disruption ? 'N' : '·'}
                        </button>
                      </td>
                      <td title={record.history.at(-1)?.operator}>{changed ? 'Z' : ''}</td>
                    </tr>
                  );
                })}
              </tbody>
            );
          })}
        </table>
        {!shown.length &&
          (view !== 'journal' ||
            (!handovers.some((handover) => handover.to) &&
              !messages.some((message) => message.telephoneScope && message.acknowledgedAt))) && (
            <p className="edd-journal-empty">
              {t(
                view === 'journal'
                  ? 'Denník zatiaľ nemá prevádzkové zápisy. Vyberte vlak v Pláne vlakov.'
                  : 'Žiadne ďalšie plánované vlaky.',
              )}
            </p>
          )}
      </div>
      {draft && (
        <div
          className="edd-toolbar edd-cell-editor"
          role="group"
          aria-label={t('Rozpracovaný zápis')}
        >
          <strong>
            {draft.record.trainNumber} · {t(draft.side === 'arrival' ? 'Príchod' : 'Odchod')}
          </strong>
          <label>
            {t('Dátum pohybu')}{' '}
            <input
              type="date"
              className="aero-input"
              value={draft.date}
              disabled={busy}
              onChange={(e) => setDraft({ ...draft, date: e.target.value })}
            />
          </label>
          {(!!draft.original ||
            (isTelephoneJournalColumn(draft.field) &&
              !telephoneNeighbour(draft.record, draft.side))) && (
            <input
              className="aero-input"
              aria-label={t('Dôvod opravy')}
              placeholder={t('Dôvod opravy')}
              value={draft.reason}
              disabled={busy}
              maxLength={500}
              onChange={(e) => setDraft({ ...draft, reason: e.target.value })}
            />
          )}
          <button className="aero-btn" disabled={busy} onClick={() => void save()}>
            <AeroIcon name="confirm" />
            {t('Zapísať')}
          </button>
          {!isTrack(draft.field) && (
            <button
              className="aero-btn"
              disabled={busy}
              onClick={() => setDraft({ ...draft, value: now, date })}
            >
              {t('Teraz')}
            </button>
          )}
          <button
            className="aero-btn"
            disabled={busy}
            onClick={() => {
              setDraft(null);
              setError('');
            }}
          >
            {t('Zrušiť úpravu')}
          </button>
          <span>{t('Posun od plánu: +5 alebo -5')}</span>
        </div>
      )}
      {error && (
        <p className="edd-error" role="alert">
          {error}
        </p>
      )}
      <div className="edd-journal-status" role="status">
        {t('Počet vlakov')}: {shown.length} · {t('Časy sú prevádzkové zápisy, nie plánované časy.')}{' '}
        {selectedRecord && forecasts.get(selectedRecord.$id)?.dwell && (
          <strong>
            {t('Pobyt')} · {now}
          </strong>
        )}{' '}
        {busy && t('Ukladám…')}
      </div>
      {help && <EddHelp onClose={() => setHelp(false)} />}
      {notes && (
        <GvdDialog
          compact
          title={t('Poznámka') + ' · ' + notes.record.trainNumber}
          onClose={() => {
            if (!busy) setNotes(null);
          }}
        >
          <form
            className="edd-journal-notes"
            onSubmit={async (e) => {
              e.preventDefault();
              if (
                await onCommand({
                  command: 'edit',
                  action: 'details',
                  id: notes.record.$id,
                  expectedRevision: notes.record.revision,
                  notes: notes.text,
                  disruption: {
                    category: notes.category || 'none',
                    minutes: notes.minutes,
                    explanation: notes.explanation,
                  },
                })
              ) {
                setNotes(null);
                setView('journal');
              }
            }}
          >
            <label>
              {t('Poznámka')}
              <textarea
                className="aero-input"
                rows={5}
                maxLength={500}
                value={notes.text}
                onChange={(e) => setNotes({ ...notes, text: e.target.value })}
              />
            </label>
            <label>
              {t('Príčina meškania')}
              <select
                className="aero-select"
                value={notes.category}
                onChange={(e) => setNotes({ ...notes, category: e.target.value })}
              >
                {[
                  '',
                  'Riadenie dopravy',
                  'Predĺžený pobyt',
                  'Mimoriadne zastavenie',
                  'Zmena súpravy / postrk',
                  'Porucha vozidla',
                  'Porucha infraštruktúry',
                  'Personál / cestujúci',
                  'Iné',
                ].map((c) => (
                  <option key={c} value={c}>
                    {t(c || 'Bez príčiny meškania')}
                  </option>
                ))}
              </select>
            </label>
            <label>
              {t('Minúty')}
              <input
                className="aero-input"
                type="number"
                min={0}
                max={1440}
                value={notes.minutes}
                onChange={(e) => setNotes({ ...notes, minutes: Number(e.target.value) })}
              />
            </label>
            <label>
              {t('Vysvetlenie')}
              <input
                className="aero-input"
                maxLength={500}
                value={notes.explanation}
                onChange={(e) => setNotes({ ...notes, explanation: e.target.value })}
              />
            </label>
            <small>{t('Zjednodušené herné kategórie, nie úradné kódy príčin.')}</small>
            <button className="aero-btn" disabled={busy || !writable}>
              {t('Uložiť údaje')}
            </button>
          </form>
        </GvdDialog>
      )}
    </div>
  );
}
