'use client';
import { AeroIcon } from '@/app/components/ui/AeroIcon';
import { eddClock, type EddEntry } from '@/lib/dis/edd';
import {
  canEditJournalColumn,
  isJournalEntry,
  isTelephoneJournalColumn,
  journalDeviation,
  journalRows,
  parseJournalTime,
  type JournalColumn,
  type JournalSide,
} from '@/lib/dis/edd-journal';
import { clockMinutes, formatMinute, stationKey, type Timetable } from '@/lib/dis/timetable';
import { trainProgress, type TrainStopProgress } from '@/lib/dis/train-progress';
import { useTranslation } from '@/lib/i18n/client';
import { getStationDisplayName } from '@/lib/station/display-name';
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { EddHelp } from './EddHelp';
import { GvdDialog } from './GvdDialog';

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
  return field === 'stationTrack' ? r.track : '';
}
const isTrack = (field: Field) => field === 'lineTrack' || field === 'stationTrack';
export function EddJournalGrid({
  records,
  timetables,
  controlledStations,
  date,
  now,
  busy,
  writable,
  onCommand,
  onOpen,
  onCopy,
  onDetails,
  isCancelled,
}: {
  records: EddEntry[];
  timetables: Timetable[];
  controlledStations: string[];
  date: string;
  now: string;
  busy: boolean;
  writable: boolean;
  onCommand: (payload: object) => Promise<boolean>;
  onOpen: (record: EddEntry) => void;
  onCopy: (record: EddEntry) => void;
  onDetails: (record: EddEntry) => void;
  isCancelled: (record: EddEntry) => boolean;
}) {
  const t = useTranslation();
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
  const trains = useMemo(
    () => new Map(timetables.map((train) => [train.$id, train])),
    [timetables],
  );
  const controlled = useMemo(
    () => new Set(controlledStations.map(stationKey)),
    [controlledStations],
  );
  const shown = records.filter((r) =>
    view === 'journal' ? isJournalEntry(r) : !isJournalEntry(r),
  );
  if (view === 'journal')
    shown.sort((a, b) =>
      (a.journalStartedAt || a.history[0]?.at || '').localeCompare(
        b.journalStartedAt || b.history[0]?.at || '',
      ),
    );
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
    if (field !== 'movement' && !canEditJournalColumn(side, field, true)) return;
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
      const parsed = isTrack(d.field)
        ? { time: d.value.trim(), date: d.date }
        : parseJournalTime(
            d.value,
            d.side === 'arrival' ? d.record.schedArrival : d.record.schedDeparture,
            d.date,
          );
      if (d.original && d.original !== parsed.time && !d.reason.trim())
        throw new Error('Uveďte dôvod opravy.');
      const telephoneWorking = isTelephoneJournalColumn(d.field);
      if (telephoneWorking && !d.reason.trim()) {
        setError(t('Uveďte dôvod telefonického dorozumievania.'));
        return;
      }
      if (
        d.field === 'clearanceAt' &&
        !window.confirm(t('Celý vlak uvoľnil oddiel a sú splnené podmienky odhlášky.'))
      )
        return;
      let payload: object;
      if (d.field === 'movement') {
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
          date: parsed.date,
          journalEdit: { side: d.side, column: d.field, value: parsed.time },
        };
      if (
        await onCommand({
          command: 'edit',
          ...payload,
          reason: d.reason,
          id: d.record.$id,
          expectedRevision: d.record.revision,
        })
      ) {
        setDraft(null);
        setView('journal');
        moveFocus(key, offset);
      } else setError(t('Zápis nebol uložený. Údaje zostali rozpísané; skontrolujte hlásenie.'));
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
      <div className="edd-table-scroll">
        <table
          ref={table}
          className="edd-journal-table"
          aria-label={t('Elektronický dopravný denník')}
        >
          <colgroup>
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
                    const passage =
                      field === 'movement' &&
                      side === 'arrival' &&
                      record.movement === 'pass' &&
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
                      <td key={field} className={editing ? 'edd-cell-editing' : ''}>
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
                              (field !== 'movement' && !canEditJournalColumn(side, field, true))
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
                                        : t(
                                            'Ručný zápis neodosiela správu ani neovláda zabezpečovacie zariadenie.',
                                          )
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
                    <tr key={side} onClick={() => setSelected(record.$id)}>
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
        {!shown.length && (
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
          {(!!draft.original || isTelephoneJournalColumn(draft.field)) && (
            <input
              className="aero-input"
              aria-label={t(
                isTelephoneJournalColumn(draft.field)
                  ? 'Uveďte dôvod telefonického dorozumievania.'
                  : 'Dôvod opravy',
              )}
              placeholder={t(
                isTelephoneJournalColumn(draft.field)
                  ? 'Uveďte dôvod telefonického dorozumievania.'
                  : 'Dôvod opravy',
              )}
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
