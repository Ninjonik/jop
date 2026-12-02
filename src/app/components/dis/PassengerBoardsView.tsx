'use client';
import { disFetch } from '@/lib/dis/api-client';
import {
  applyBoardOverrides,
  boardRows,
  boardVisitId,
  type BoardControl,
  type BoardControlView,
  type BoardFieldOverride,
  type BoardGroup,
} from '@/lib/dis/passenger-board-control';
import { useDisResource } from '@/lib/dis/use-dis-resource';
import { useTranslation } from '@/lib/i18n/client';
import type { PassengerBoardRow } from '@/lib/roblox/passenger-boards';
import { useId, useRef, useState } from 'react';
import { AeroIcon } from '../ui/AeroIcon';
import { ActionFeedback } from '../ui/DispatcherFeedback';
import { WorkspacePage } from '../ui/WorkspacePage';
import { DisClock } from './DisClock';
import { GvdDialog } from './GvdDialog';

type FieldChange = BoardFieldOverride & {
  action?: 'fields' | 'hide' | 'restore';
  operatingDate?: string;
  revision?: number;
};
type BoardPanelProps = {
  view: BoardControlView;
  busy: boolean;
  error?: string | null;
  loading?: boolean;
  onControl: (control: BoardControl) => Promise<boolean>;
  onFields: (change: FieldChange) => Promise<boolean>;
  onRefresh: () => void;
};
export function PassengerBoardsView({
  sessionId,
  stationId,
}: {
  sessionId: string;
  stationId: string;
}) {
  const t = useTranslation();
  const resource = useDisResource<BoardControlView>(
    `/api/dis/passenger-boards?${new URLSearchParams({ sessionId, stationId })}`,
    { groups: [], controls: [], automatic: null },
    60000,
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const saving = useRef(false);
  async function write(path: string, command: object) {
    if (saving.current) return false;
    saving.current = true;
    setBusy(true);
    setError('');
    try {
      const saved = await disFetch<BoardControlView>(path, {
        method: 'POST',
        body: JSON.stringify({
          sessionId,
          stationId,
          operatingDate: resource.value.clock?.date,
          ...command,
        }),
      });
      resource.applyConfirmed(() => saved);
      return true;
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
      return false;
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }
  return (
    <WorkspacePage
      title={t('Informovanie cestujúcich')}
      icon="table"
      scroll={false}
      toolbar={<DisClock sessionId={sessionId} />}
    >
      <PassengerBoardsPanel
        view={resource.value}
        busy={busy}
        error={error || resource.error}
        loading={resource.loading}
        onControl={(control) =>
          write('/api/dis/passenger-boards', { revision: control.revision, control })
        }
        onFields={(change) =>
          write('/api/dis/passenger-boards/fields', {
            revision: resource.value.overrides?.revision || 0,
            ...change,
          })
        }
        onRefresh={() => void resource.refresh()}
      />
    </WorkspacePage>
  );
}

/** Presentation is separate so it can also be verified with isolated station fixtures. */
export function PassengerBoardsPanel({
  view,
  busy,
  error,
  loading,
  onControl,
  onFields,
  onRefresh,
}: BoardPanelProps) {
  const t = useTranslation();
  const panelId = useId();
  const [tab, setTab] = useState('control');
  const [targetKey, setTargetKey] = useState('');
  const [selectedVisit, setSelectedVisit] = useState('');
  const [dialog, setDialog] = useState<'track' | 'delay' | null>(null);
  const [dialogRowId, setDialogRowId] = useState('');
  const [dialogDate, setDialogDate] = useState<string>();
  const [dialogRevision, setDialogRevision] = useState(0);
  const [locked, setLocked] = useState(false);
  const [draft, setDraft] = useState('');
  const table = useRef<HTMLDivElement>(null);
  const raw = view.automatic;
  const corrected = raw && applyBoardOverrides(raw, view.overrides, view.clock?.date, true);
  const output = raw && applyBoardOverrides(raw, view.overrides, view.clock?.date);
  const allRows = corrected ? [...corrected.arrivals, ...corrected.departures] : [];
  const visits = new Map<
    string,
    { id: string; arrival?: PassengerBoardRow; departure?: PassengerBoardRow }
  >();
  for (const row of allRows) {
    const id = boardVisitId(row.id),
      visit = visits.get(id) || { id };
    if (row.id.endsWith(':arrivals')) visit.arrival = row;
    else visit.departure = row;
    visits.set(id, visit);
  }
  const trains = [...visits.values()].sort(
    (a, b) =>
      (a.departure || a.arrival)!.expectedMinute - (b.departure || b.arrival)!.expectedMinute,
  );
  const selected = visits.get(selectedVisit);
  const selectedRow = selected?.departure || selected?.arrival;
  const target =
    view.groups.find((group) => group.key === targetKey) ||
    view.groups.find((group) => group.mode === 'departures') ||
    view.groups[0];
  const controlFor = (group: BoardGroup): BoardControl =>
    view.controls.find((control) => control.groupKey === group.key) || {
      groupKey: group.key,
      mode: 'automatic',
      selected: [],
      hidden: [],
      revision: 0,
    };
  const control = target && controlFor(target);
  const visibleRows = output && target ? boardRows(output, target, control) : [];
  const overrides =
    view.overrides && view.overrides.operatingDate === view.clock?.date
      ? view.overrides.entries
      : [];
  const isHidden = (row: PassengerBoardRow) =>
    overrides.some((entry) => entry.hidden && boardVisitId(entry.rowId) === boardVisitId(row.id));
  const status = (row: PassengerBoardRow) => {
    const lock = overrides.find((entry) => entry.rowId === row.id);
    return [
      row.cancelled ? t('Odrieknutý') : row.atStation ? t('V stanici') : t('Plánovaný'),
      isHidden(row) ? t('Skrytý na tabuliach') : '',
      lock?.track != null ? t('Koľaj uzamknutá') : '',
      lock?.delay != null ? t('Meškanie uzamknuté') : '',
    ]
      .filter(Boolean)
      .join(' · ');
  };
  const groupName = (group: BoardGroup) =>
    group.mode === 'platform'
      ? `${t('Nástupište')} ${group.track}`
      : t(group.mode === 'arrivals' ? 'Príchodová' : 'Odchodová');
  function chooseTab(next: string) {
    setTab(next);
    const group = view.groups.find((g) => g.mode === next);
    if (group) setTargetKey(group.key);
  }
  function changeDialogRow(id: string, field = dialog!) {
    const row = allRows.find((value) => value.id === id)!;
    const entry = overrides.find((value) => value.rowId === id);
    setDialogRowId(id);
    setLocked(entry?.[field] != null);
    setDraft(String(entry?.[field] ?? row[field]));
  }
  function openField(field: 'track' | 'delay') {
    if (!selectedRow || busy) return;
    setDialog(field);
    setDialogDate(view.clock?.date);
    setDialogRevision(view.overrides?.revision || 0);
    changeDialogRow(selectedRow.id, field);
  }
  const publishRow = target?.mode === 'arrivals' ? selected?.arrival : selected?.departure;
  const canPublish =
    publishRow &&
    target &&
    !isHidden(publishRow) &&
    (target.mode !== 'platform' || (!publishRow.cancelled && publishRow.track === target.track));
  async function publish() {
    if (!target || !control || !publishRow || !canPublish || !output) return;
    const source = target.mode === 'arrivals' ? output.arrivals : output.departures;
    await onControl({
      ...control,
      mode: control.mode === 'automatic' ? 'adjusted' : control.mode,
      selected: [
        publishRow.id,
        ...control.selected.filter(
          (id) => id !== publishRow.id && source.some((value) => value.id === id),
        ),
      ].slice(0, target.capacity),
      hidden: control.hidden.filter(
        (id) => id !== publishRow.id && source.some((value) => value.id === id),
      ),
    });
  }
  const tabs = [
    { key: 'control', label: 'Riadenie' },
    ...(['arrivals', 'departures', 'platform'] as const)
      .filter((mode) => view.groups.some((group) => group.mode === mode))
      .map((mode) => ({
        key: mode,
        label:
          mode === 'arrivals' ? 'Príchodová' : mode === 'departures' ? 'Odchodová' : 'Nástupištné',
      })),
  ];
  const activeTab = tabs.some((item) => item.key === tab) ? tab : 'control';
  const position = visibleRows.findIndex((row) => boardVisitId(row.id) === selectedVisit);
  function move(direction: number) {
    if (
      !control ||
      position < 0 ||
      position + direction < 0 ||
      position + direction >= visibleRows.length
    )
      return;
    const selected = visibleRows.map((row) => row.id);
    [selected[position], selected[position + direction]] = [
      selected[position + direction],
      selected[position],
    ];
    void onControl({ ...control, selected });
  }
  return (
    <div
      className="passenger-control"
      onKeyDown={(event) => {
        if (dialog || busy || (event.target as HTMLElement).matches('input,select,textarea'))
          return;
        if (event.key === 'F3' || event.key === 'F4') {
          event.preventDefault();
          openField(event.key === 'F3' ? 'delay' : 'track');
        }
      }}
    >
      {!dialog && <ActionFeedback message={error} error />}
      <div
        className="passenger-control-tabs"
        role="tablist"
        aria-label={t('Informovanie cestujúcich')}
        onKeyDown={(event) => {
          const index = tabs.findIndex((item) => item.key === activeTab);
          const next =
            event.key === 'Home'
              ? 0
              : event.key === 'End'
                ? tabs.length - 1
                : event.key === 'ArrowRight'
                  ? (index + 1) % tabs.length
                  : event.key === 'ArrowLeft'
                    ? (index + tabs.length - 1) % tabs.length
                    : -1;
          if (next < 0 || !(event.target as HTMLElement).matches('[role="tab"]')) return;
          event.preventDefault();
          chooseTab(tabs[next].key);
          event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]')[next]?.focus();
        }}
      >
        {tabs.map((item) => (
          <button
            key={item.key}
            className="aero-btn"
            role="tab"
            id={`${panelId}-tab-${item.key}`}
            aria-controls={`${panelId}-panel`}
            tabIndex={activeTab === item.key ? 0 : -1}
            aria-selected={activeTab === item.key}
            onClick={() => chooseTab(item.key)}
          >
            {t(item.label)}
          </button>
        ))}
        <span className="passenger-control-station">{raw?.name || '—'}</span>
        <button className="aero-btn" disabled={busy || loading} onClick={onRefresh}>
          <AeroIcon name="refresh" />
          {t('Obnoviť')}
        </button>
      </div>
      <div
        className="passenger-control-grid"
        ref={table}
        role="tabpanel"
        id={`${panelId}-panel`}
        aria-labelledby={`${panelId}-tab-${activeTab}`}
        aria-label={t(tabs.find((item) => item.key === activeTab)!.label)}
      >
        {!raw ? (
          <p className="p-3">
            {t(loading ? 'Načítavam...' : 'Stanica nemá priradené informačné tabule.')}
          </p>
        ) : activeTab === 'platform' ? (
          <table className="workspace-page-table aero-grid">
            <thead>
              <tr>
                {['Tabuľa', 'Režim', 'Vlak', 'Čas', 'Cieľová stanica', 'Meškanie', 'Stav'].map(
                  (label) => (
                    <th key={label}>{t(label)}</th>
                  ),
                )}
              </tr>
            </thead>
            <tbody>
              {view.groups
                .filter((group) => group.mode === 'platform')
                .map((group) => {
                  const state = controlFor(group),
                    row = output && boardRows(output, group, state)[0];
                  return (
                    <tr key={group.key} data-selected={target?.key === group.key || undefined}>
                      <td>
                        <button
                          className="passenger-row-select"
                          onClick={() => {
                            setTargetKey(group.key);
                            if (row) setSelectedVisit(boardVisitId(row.id));
                          }}
                        >
                          {groupName(group)}
                        </button>
                      </td>
                      <td>
                        {t(
                          state.mode === 'automatic'
                            ? 'Automaticky'
                            : state.mode === 'adjusted'
                              ? 'Automaticky s úpravami'
                              : 'Ručne',
                        )}
                      </td>
                      <td>{row ? `${row.category} ${row.number}` : '—'}</td>
                      <td>{row?.time || '—'}</td>
                      <td>{row?.destination || '—'}</td>
                      <td>{row?.delay ?? '—'}</td>
                      <td>{row ? status(row) : t('Tabuľa je prázdna.')}</td>
                    </tr>
                  );
                })}
            </tbody>
          </table>
        ) : activeTab === 'control' ? (
          <table
            className="workspace-page-table aero-grid"
            role="grid"
            aria-label={t('Zoznam vlakov')}
          >
            <thead>
              <tr>
                {[
                  'Vlak',
                  'Príchod',
                  'Koľaj',
                  'Meškanie',
                  'Odchod',
                  'Koľaj',
                  'Meškanie',
                  'Východisková stanica',
                  'Cieľová stanica',
                  'Stav',
                ].map((label, index) => (
                  <th key={index}>{t(label)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {trains.map((train, index) => {
                const row = (train.departure || train.arrival)!;
                return (
                  <tr
                    key={train.id}
                    aria-selected={selectedVisit === train.id}
                    data-selected={selectedVisit === train.id || undefined}
                    tabIndex={
                      selectedVisit === train.id || (!selectedVisit && index === 0) ? 0 : -1
                    }
                    onClick={() => setSelectedVisit(train.id)}
                    onKeyDown={(event) => {
                      if (['Enter', ' '].includes(event.key)) {
                        event.preventDefault();
                        setSelectedVisit(train.id);
                      }
                      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                        event.preventDefault();
                        const next = Math.max(
                          0,
                          Math.min(trains.length - 1, index + (event.key === 'ArrowDown' ? 1 : -1)),
                        );
                        setSelectedVisit(trains[next].id);
                        table.current
                          ?.querySelectorAll<HTMLTableRowElement>('tbody tr')
                          [next]?.focus();
                      }
                    }}
                  >
                    <td>
                      {row.category} {row.number}
                    </td>
                    <td>{train.arrival?.time || '—'}</td>
                    <td>{train.arrival?.track || '—'}</td>
                    <td>{train.arrival?.delay ?? '—'}</td>
                    <td>{train.departure?.time || '—'}</td>
                    <td>{train.departure?.track || '—'}</td>
                    <td>{train.departure?.delay ?? '—'}</td>
                    <td>{train.arrival?.destination || raw.name}</td>
                    <td>{train.departure?.destination || raw.name}</td>
                    <td>
                      {[
                        ...new Set(
                          [train.arrival, train.departure]
                            .filter(Boolean)
                            .map((value) => status(value!)),
                        ),
                      ].join(' / ')}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        ) : (
          <table className="workspace-page-table aero-grid">
            <thead>
              <tr>
                {[
                  'Riadok',
                  'Vlak',
                  'Čas',
                  activeTab === 'arrivals' ? 'Východisková stanica' : 'Cieľová stanica',
                  'Koľaj',
                  'Meškanie',
                  'Stav',
                ].map((label) => (
                  <th key={label}>{t(label)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {visibleRows.map((row, index) => (
                <tr
                  key={row.id}
                  data-selected={selectedVisit === boardVisitId(row.id) || undefined}
                >
                  <td>{index + 1}</td>
                  <td>
                    <button
                      className="passenger-row-select"
                      onClick={() => setSelectedVisit(boardVisitId(row.id))}
                    >
                      {row.category} {row.number}
                    </button>
                  </td>
                  <td>{row.time}</td>
                  <td>{row.destination}</td>
                  <td>{row.track}</td>
                  <td>{row.delay}</td>
                  <td>{status(row)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {raw &&
          activeTab !== 'platform' &&
          !(activeTab === 'control' ? trains.length : visibleRows.length) && (
            <p className="p-3">{t('Žiadne záznamy.')}</p>
          )}
      </div>
      <div className="passenger-control-selection">
        {t('Vybraný vlak')}:{' '}
        {selectedRow
          ? `${selectedRow.category} ${selectedRow.number} · ${selectedRow.destination}`
          : t('Vyberte vlak zo zoznamu.')}
      </div>
      <div className="passenger-control-actions">
        <button
          className="aero-btn"
          disabled={busy || !selectedRow}
          onClick={() => openField('track')}
        >
          {t('Koľaj…')} <small>{'F4'}</small>
        </button>
        <button
          className="aero-btn"
          disabled={busy || !selectedRow}
          onClick={() => openField('delay')}
        >
          {t('Meškanie…')} <small>{'F3'}</small>
        </button>
        <label>
          {t('Cieľová tabuľa')}{' '}
          <select
            className="aero-input"
            disabled={busy || !target}
            value={target?.key || ''}
            onChange={(event) => {
              setTargetKey(event.target.value);
              if (activeTab !== 'control')
                setTab(view.groups.find((group) => group.key === event.target.value)!.mode);
            }}
          >
            {view.groups.map((group) => (
              <option key={group.key} value={group.key}>
                {groupName(group)}
              </option>
            ))}
          </select>
        </label>
        <button className="aero-btn" disabled={busy || !canPublish} onClick={() => void publish()}>
          {t('Vypísať')}
        </button>
        <button
          className="aero-btn"
          disabled={busy || !selectedRow || isHidden(selectedRow)}
          onClick={() =>
            selectedRow &&
            void onFields({ rowId: selectedRow.id, track: null, delay: null, action: 'hide' })
          }
        >
          {t('Odstrániť zo všetkých tabúľ')}
        </button>
        <button
          className="aero-btn"
          disabled={busy || !selectedRow || !isHidden(selectedRow)}
          onClick={() =>
            selectedRow &&
            void onFields({ rowId: selectedRow.id, track: null, delay: null, action: 'restore' })
          }
        >
          {t('Obnoviť na tabuliach')}
        </button>
      </div>
      <div className="passenger-control-actions">
        <label>
          {t('Režim')}{' '}
          <select
            className="aero-input"
            disabled={busy || !control}
            value={control?.mode || 'automatic'}
            onChange={(event) =>
              control &&
              void onControl({
                ...control,
                mode: event.target.value as BoardControl['mode'],
                selected:
                  event.target.value === 'automatic'
                    ? []
                    : event.target.value === 'manual'
                      ? visibleRows.map((row) => row.id)
                      : control.selected,
                hidden: event.target.value === 'automatic' ? [] : control.hidden,
              })
            }
          >
            <option value="automatic">{t('Automaticky')}</option>
            <option value="adjusted">{t('Automaticky s úpravami')}</option>
            <option value="manual">{t('Ručne')}</option>
          </select>
        </label>
        <button
          className="aero-btn"
          disabled={busy || !control || control.mode === 'automatic'}
          onClick={() =>
            control && void onControl({ ...control, mode: 'automatic', selected: [], hidden: [] })
          }
        >
          {t('Späť na automatiku')}
        </button>
        <button
          className="aero-btn"
          disabled={busy || !control}
          onClick={() =>
            control && void onControl({ ...control, mode: 'manual', selected: [], hidden: [] })
          }
        >
          {t('Vyprázdniť tabuľu')}
        </button>
        {[-1, 1].map((direction) => (
          <button
            key={direction}
            className="aero-btn"
            disabled={
              busy ||
              !control ||
              control.mode !== 'manual' ||
              position < 0 ||
              position + direction < 0 ||
              position + direction >= visibleRows.length
            }
            onClick={() => move(direction)}
          >
            {t(direction < 0 ? 'Vyššie' : 'Nižšie')}
          </button>
        ))}
      </div>
      <div className="passenger-control-status">
        <span>
          {t('Obsah tabule potvrdený serverom')} · {target ? groupName(target) : '—'} ·{' '}
          {visibleRows.length}/{target?.capacity || 0}
        </span>
        <span>
          {t('Ručné úpravy platia iba pre prevádzkový deň')} {view.clock?.date || '—'}
        </span>
      </div>
      {dialog && selected && (
        <GvdDialog
          title={`${t(dialog === 'track' ? 'Koľaj pre cestujúcich' : 'Meškanie pre cestujúcich')} · ${selectedRow?.category} ${selectedRow?.number}`}
          compact
          onClose={() => {
            if (!busy) setDialog(null);
          }}
        >
          <ActionFeedback message={error} error />
          <form
            className="passenger-field-form"
            onSubmit={async (event) => {
              event.preventDefault();
              if (busy) return;
              const old = overrides.find((entry) => entry.rowId === dialogRowId);
              const ok = await onFields({
                rowId: dialogRowId,
                operatingDate: dialogDate,
                revision: dialogRevision,
                track: dialog === 'track' ? (locked ? draft.trim() : null) : (old?.track ?? null),
                delay: dialog === 'delay' ? (locked ? Number(draft) : null) : (old?.delay ?? null),
              });
              if (ok) setDialog(null);
            }}
          >
            <label>
              {t('Pohyb')}{' '}
              <select
                className="aero-input"
                value={dialogRowId}
                disabled={busy}
                onChange={(event) => changeDialogRow(event.target.value)}
              >
                {[selected.arrival, selected.departure].filter(Boolean).map((row) => (
                  <option key={row!.id} value={row!.id}>
                    {t(row!.id.endsWith(':arrivals') ? 'Príchod' : 'Odchod')} · {row!.time}
                  </option>
                ))}
              </select>
            </label>
            <label>
              <input
                type="checkbox"
                checked={locked}
                disabled={busy}
                onChange={(event) => setLocked(event.target.checked)}
              />{' '}
              {t('Uzamknúť ručnú hodnotu')}
            </label>
            <label>
              {t(dialog === 'track' ? 'Koľaj' : 'Meškanie')}{' '}
              <input
                className="aero-input"
                type={dialog === 'delay' ? 'number' : 'text'}
                min={0}
                max={1440}
                maxLength={20}
                required={locked && dialog === 'delay'}
                step={1}
                value={draft}
                disabled={busy || !locked}
                onChange={(event) => setDraft(event.target.value)}
              />
            </label>
            <p>
              {t(
                'Uzamknutá hodnota sa používa iba na informovanie cestujúcich. EDD, poloha vlaku ani zabezpečovacie zariadenie sa nemenia.',
              )}
            </p>
            <p>
              {t(
                'Zrušením uzamknutia sa obnovia automatické údaje. Ručné úpravy skončia zmenou prevádzkového dňa.',
              )}
            </p>
            <div>
              <button className="aero-btn" type="submit" disabled={busy}>
                {t('Použiť')}
              </button>{' '}
              <button
                className="aero-btn"
                type="button"
                disabled={busy}
                onClick={() => setDialog(null)}
              >
                {t('Storno')}
              </button>
            </div>
          </form>
        </GvdDialog>
      )}
    </div>
  );
}
