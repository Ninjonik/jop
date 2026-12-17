'use client';
import { AeroIcon } from '@/app/components/ui/AeroIcon';
import { ActionFeedback } from '@/app/components/ui/DispatcherFeedback';
import { WorkspacePage } from '@/app/components/ui/WorkspacePage';
import { disFetch } from '@/lib/dis/api-client';
import { useDisAuth } from '@/lib/dis/auth-context';
import { operatingClockParts } from '@/lib/dis/clock';
import {
  eddClock,
  type EddEntry,
  type EddHandover,
  type EddMessage,
  type EddMovement,
} from '@/lib/dis/edd';
import { trainCancellation } from '@/lib/dis/train-progress';
import { useDisResource } from '@/lib/dis/use-dis-resource';
import { useSessionClock } from '@/lib/dis/use-session-clock';
import { useUserPreference } from '@/lib/dis/use-user-preference';
import { useTranslation } from '@/lib/i18n/client';
import { getStationDisplayName } from '@/lib/station/display-name';
import { useRef, useState } from 'react';
import { EddJournalGrid } from './EddJournalGrid';
import { GvdDialog } from './GvdDialog';
import { TrainCategoryOptions } from './TrainCategoryOptions';
import { useTrainWorkspace } from './TrainWorkspace';
import './edd.css';
import { playMessageSound } from './message-sounds';

export type EddProps = {
  workplace?: string[];
  sessionId: string;
  stationId: string;
  placeId: string;
  active?: boolean;
  onSelectTrain?: (train: string) => void;
  onSelectEntry?: (entry: EddEntry) => void;
};
export type EddSnapshot = {
  handovers?: EddHandover[];
  canWrite?: boolean;
  operator?: string | null;
  records: EddEntry[];
  messages: EddMessage[];
  contacts: {
    stationId: string;
    name: string;
    neighbour: boolean;
    blockMethod?: import('@/lib/dis/edd-block').BlockMethod;
  }[];
};
const movementNames: Record<EddMovement, string> = {
  stop: 'Zastavujúci',
  origin: 'Vychádzajúci',
  terminus: 'Končiaci',
  pass: 'Prechádzajúci',
};
export function EddWorkstation({
  sessionId,
  stationId,
  workplace = [stationId],
  active = true,
  onSelectTrain,
  onSelectEntry,
}: EddProps) {
  const traffic = useTrainWorkspace();
  const t = useTranslation();
  const { profile, canOperateStation } = useDisAuth();
  const ownName = getStationDisplayName(stationId);
  const { clock, now, error: clockError } = useSessionClock(sessionId);
  const current = operatingClockParts(clock?.offsetMinutes || 0, now);
  const scope = { sessionId, stationId };
  const [combined, setCombined] = useState(true);
  const multi = workplace.length > 1;
  const together = multi && combined;
  const {
    value,
    error: loadError,
    loading,
    refresh,
    applyConfirmed,
  } = useDisResource<EddSnapshot>(
    active && sessionId && stationId
      ? `/api/dis/edd?${new URLSearchParams({ ...scope, ...(multi ? { workplace: '1' } : {}) })}`
      : null,
    { records: [], messages: [], contacts: [] },
    5000,
  );
  const localRecords = value.records.filter((r) => r.stationId === stationId);
  const writable = canOperateStation && value.canWrite !== false;
  const [preferences, setPreferences, preferenceError] = useUserPreference<{
    filter: string;
  }>('edd-workstation', { filter: 'active' });
  const [search, setSearch] = useState(''),
    [selectedId, setSelectedId] = useState('');
  const [editRevision, setEditRevision] = useState(0);
  const selected = value.records.find((r) => r.$id === selectedId);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [notice, setNotice] = useState('');
  const commandLock = useRef(false);
  const [handoverText, setHandoverText] = useState<string>();
  const pendingHandover = value.handovers?.find((item) => !item.to);
  const [creating, setCreating] = useState(false);
  const [manual, setManual] = useState({
    trainNumber: '',
    trainType: 'Os',
    schedArrival: '',
    schedDeparture: '',
    track: '',
    movement: 'stop' as EddMovement,
  });
  const [details, setDetails] = useState({ track: '', notes: '', movement: 'stop' as EddMovement });
  const existingManual = localRecords.filter(
    (record) => record.trainNumber === manual.trainNumber.trim(),
  );
  const [reason, setReason] = useState('');
  function cancelledAt(record: EddEntry) {
    const train = traffic.value.timetables.find((t) =>
      record.timetableId ? t.$id === record.timetableId : t.trainNumber === record.trainNumber,
    );
    if (!train) return false;
    const cancellation = trainCancellation(train, traffic.value.records);
    if (!cancellation) return false;
    const cutoff = train.stops.findIndex((s) => s.station === cancellation.fromStation);
    return cutoff >= 0 && train.stops.findIndex((s) => s.station === record.stationId) >= cutoff;
  }
  async function command(payload: object, reportError?: (message: string) => void) {
    const edit = payload as { id?: string; command?: string; replyToId?: string };
    const target =
      edit.command === 'send' && edit.replyToId
        ? value.messages.find((m) => m.id === edit.replyToId)?.toStation
        : edit.command === 'edit'
          ? value.records.find((r) => r.$id === edit.id)?.stationId
          : undefined;
    if (commandLock.current) return false;
    commandLock.current = true;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const result = await disFetch<{
        record?: EddEntry;
        handovers?: EddHandover[];
        message?: EddMessage;
      }>('/api/dis/edd', {
        method: 'POST',
        body: JSON.stringify({ ...scope, stationId: target || stationId, ...payload }),
      });
      if (
        result.record?.$id === selectedId &&
        (payload as { expectedRevision?: number }).expectedRevision === editRevision
      )
        setEditRevision(result.record.revision);
      setNotice('Uložené.');
      if (
        edit.command === 'send' &&
        !result.message?.eddOnly &&
        !result.message?.expectedDepartureReply
      )
        playMessageSound('outgoing');
      if (result.handovers)
        applyConfirmed((previous) => ({ ...previous, handovers: result.handovers }));
      if (result.message) {
        const updated = result.message;
        applyConfirmed((previous) => ({
          ...previous,
          messages: [
            updated,
            ...previous.messages.filter((message) => message.id !== updated.id),
          ].sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
        }));
      }
      if (result.record) {
        const saved = result.record;
        traffic.applyRecord(saved);
        applyConfirmed((previous) => ({
          ...previous,
          records: previous.records.some((record) => record.$id === saved.$id)
            ? previous.records.map((record) => (record.$id === saved.$id ? saved : record))
            : [...previous.records, saved],
        }));
      }
      void traffic.refresh();
      void refresh();
      return true;
    } catch (e) {
      const message = e instanceof Error ? e.message : 'Úkon zlyhal.';
      setError(message);
      reportError?.(message);
      void refresh();
      return false;
    } finally {
      commandLock.current = false;
      setBusy(false);
    }
  }
  function choose(record: EddEntry, prepareCommunication = false) {
    if (!prepareCommunication) setSelectedId(record.$id);
    setEditRevision(record.revision);
    setDetails({ track: record.track, notes: record.notes || '', movement: record.movement });
    if (prepareCommunication) onSelectEntry?.(record);
    setReason('');
    if (prepareCommunication) onSelectTrain?.(`${record.trainType} ${record.trainNumber}`);
  }
  const records = (together ? value.records : localRecords).filter((record) => {
    const done =
      ['departed', 'passed', 'cancelled'].includes(record.status) ||
      (record.movement === 'terminus' && !!record.actualArrival);
    return (
      (preferences.filter === 'all' ||
        (preferences.filter === 'completed' ? done : record.status !== 'cancelled')) &&
      `${record.trainType} ${record.trainNumber} ${record.direction}`
        .toLocaleLowerCase()
        .includes(search.toLocaleLowerCase())
    );
  });
  if (!sessionId || !stationId)
    return <p className="p-3">{t('Vyberte reláciu a stanicu v hornej lište.')}</p>;
  return (
    <WorkspacePage
      className="edd-workstation"
      title={t('Elektronický dopravný denník —') + ' ' + ownName}
      icon="table"
      scroll={false}
      headerDetails={
        <span className="edd-clock">
          {clock ? current.time : '—'} <small>{clock ? current.date : ''}</small>
        </span>
      }
      toolbar={
        <>
          {multi && (
            <button
              className="aero-btn"
              aria-pressed={together}
              onClick={() => setCombined((v) => !v)}
            >
              {t('Spoločný denník')}
            </button>
          )}
          <input
            className="aero-input"
            aria-label={t('Vyhľadať vlak')}
            placeholder={t('Číslo vlaku…')}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <select
            className="aero-select"
            aria-label={t('Zobrazenie denníka')}
            value={preferences.filter}
            onChange={(e) => setPreferences({ filter: e.target.value })}
          >
            <option value="active">{t('Aktuálne')}</option>
            <option value="all">{t('Všetky')}</option>
            <option value="completed">{t('Ukončené')}</option>
          </select>
          {writable && (
            <button className="aero-btn" onClick={() => setCreating(!creating)}>
              <AeroIcon name="add" /> {t('Mimoriadny vlak')}
            </button>
          )}
          <button className="aero-btn" disabled={busy} onClick={refresh}>
            <AeroIcon name="refresh" /> {t('Obnoviť')}
          </button>
          <button
            type="button"
            className="aero-btn"
            disabled={!writable}
            onClick={() => {
              const active = localRecords.filter(
                (record) =>
                  ['approaching', 'arrived'].includes(record.status) &&
                  (!record.actualArrival || record.movement !== 'terminus'),
              );
              const answered = new Set(value.messages.map((message) => message.replyToId));
              const reports = value.messages.filter(
                (message) =>
                  message.toStation === stationId &&
                  ['offer', 'expected'].includes(message.kind) &&
                  !answered.has(message.id),
              );
              setHandoverText(
                [
                  ...active.map((record) =>
                    [
                      record.trainType,
                      record.trainNumber,
                      record.track && t('Koľaj') + ' ' + record.track,
                      record.notes,
                    ]
                      .filter(Boolean)
                      .join(' · '),
                  ),
                  ...reports.map(
                    (message) =>
                      t('Čaká na potvrdenie') + ' · ' + message.trainNumber + ' · ' + message.time,
                  ),
                ]
                  .join('\n')
                  .slice(0, 4000),
              );
            }}
          >
            <AeroIcon name="staff" />{' '}
            {t(pendingHandover ? 'Otvorená odovzdávka' : 'Odovzdávka služby')}
          </button>
          <button className="aero-btn" onClick={() => window.print()}>
            <AeroIcon name="print" /> {t('Tlač denníka')}
          </button>
          <span>
            {t('Výpravca:')}{' '}
            {value.operator === undefined
              ? profile?.name || '—'
              : value.operator || t('Neobsadená')}
          </span>
        </>
      }
    >
      <ActionFeedback message={t(error || loadError || clockError)} error />
      <ActionFeedback message={t(notice)} />
      {creating && (
        <form
          className="edd-toolbar"
          onSubmit={async (e) => {
            e.preventDefault();
            if (existingManual.length > 1) {
              setError(
                'Vlak s týmto číslom už v stanici existuje. Vyberte ho v Denníku alebo v Pláne vlakov.',
              );
              return;
            }
            const existing = existingManual[0];
            if (
              await command(
                existing
                  ? {
                      command: 'edit',
                      action: 'start',
                      id: existing.$id,
                      expectedRevision: existing.revision,
                    }
                  : { command: 'create', ...manual },
              )
            )
              setCreating(false);
          }}
        >
          <input
            className="aero-input"
            required
            aria-label={t('Číslo vlaku')}
            placeholder={t('Číslo vlaku')}
            maxLength={32}
            value={manual.trainNumber}
            onChange={(e) => setManual({ ...manual, trainNumber: e.target.value })}
          />
          <select
            className="aero-select"
            aria-label={t('Kategória')}
            disabled={existingManual.length > 0}
            value={existingManual[0]?.trainType || manual.trainType}
            onChange={(e) => setManual({ ...manual, trainType: e.target.value })}
          >
            <TrainCategoryOptions />
          </select>
          <select
            className="aero-select"
            aria-label={t('Druh pohybu')}
            disabled={existingManual.length > 0}
            value={existingManual[0]?.movement || manual.movement}
            onChange={(e) => setManual({ ...manual, movement: e.target.value as EddMovement })}
          >
            {Object.entries(movementNames).map(([key, label]) => (
              <option key={key} value={key}>
                {t(label)}
              </option>
            ))}
          </select>
          <input
            className="aero-input edd-track"
            aria-label={t('Koľaj')}
            disabled={existingManual.length > 0}
            placeholder={t('Koľaj')}
            maxLength={16}
            value={existingManual[0]?.track ?? manual.track}
            onChange={(e) => setManual({ ...manual, track: e.target.value })}
          />
          <button className="aero-btn" disabled={busy}>
            {t(existingManual.length ? 'Zaradiť do Denníka' : 'Pridať vlak')}
          </button>
          {existingManual.length > 0 && (
            <span>{t('Vlak už existuje. Použijú sa jeho uložené údaje.')}</span>
          )}
        </form>
      )}
      <div className="edd-body edd-body-single">
        <main className="edd-diary">
          {loading && <p className="p-3">{t('Načítavam denník...')}</p>}
          <EddJournalGrid
            workplace={workplace}
            combined={together}
            operatorId={profile?.userId}
            notificationRecords={value.records}
            active={active}
            records={records}
            timetables={traffic.value.timetables}
            controlledStations={[stationId, ...value.contacts.map((c) => c.stationId)]}
            date={current.date}
            now={current.minuteTime}
            busy={busy || !clock || !!clockError}
            writable={writable}
            onCommand={command}
            messages={value.messages}
            handovers={value.handovers}
            stationId={stationId}
            isCancelled={cancelledAt}
            onOpen={(record) => traffic.openTrain(record.trainNumber)}
            onDetails={(record) => choose(record)}
            onCopy={(record) => {
              choose(record, true);
              void navigator.clipboard
                .writeText(record.trainNumber)
                .catch(() =>
                  setError('Číslo vlaku sa nepodarilo skopírovať. Označte ho a skopírujte ručne.'),
                );
            }}
          />
          {handoverText !== undefined && (
            <GvdDialog title={t('Odovzdávka služby')} onClose={() => setHandoverText(undefined)}>
              <div className="edd-handover-dialog">
                {pendingHandover ? (
                  <>
                    <strong>
                      {pendingHandover.from} · {pendingHandover.date} · {pendingHandover.time}
                    </strong>
                    <p>{pendingHandover.text}</p>
                    <button
                      className="aero-btn"
                      disabled={busy || !writable}
                      onClick={async () => {
                        if (
                          await command({
                            command: 'handover',
                            action:
                              pendingHandover.fromId === profile?.userId ? 'withdraw' : 'accept',
                            id: pendingHandover.id,
                          })
                        )
                          setHandoverText(undefined);
                      }}
                    >
                      {t(
                        pendingHandover.fromId === profile?.userId
                          ? 'Stiahnuť odovzdávku'
                          : 'Prevziať službu',
                      )}
                    </button>
                  </>
                ) : (
                  <form
                    onSubmit={async (event) => {
                      event.preventDefault();
                      if (
                        await command({ command: 'handover', action: 'offer', text: handoverText })
                      )
                        setHandoverText(undefined);
                    }}
                  >
                    <label>
                      {t('Poznámka k odovzdávke')}
                      <textarea
                        className="aero-input"
                        required
                        maxLength={4000}
                        value={handoverText}
                        onChange={(event) => setHandoverText(event.target.value)}
                      />
                    </label>
                    <button
                      className="aero-btn"
                      disabled={busy || !writable || !handoverText.trim()}
                    >
                      {t('Odovzdať službu')}
                    </button>
                  </form>
                )}
              </div>
            </GvdDialog>
          )}
          {selected && (
            <GvdDialog
              title={t('Údaje vlaku') + ' · ' + selected.trainNumber}
              compact
              onClose={() => {
                if (!busy) setSelectedId('');
              }}
            >
              <section className="edd-detail">
                <div className="edd-toolbar">
                  <strong>
                    {selected.trainType} {selected.trainNumber}
                  </strong>
                  <span>{t(movementNames[selected.movement])}</span>
                  <button className="aero-btn" onClick={() => setSelectedId('')}>
                    {t('Zavrieť')}
                  </button>
                </div>
                {writable && (
                  <>
                    <form
                      className="edd-toolbar"
                      onSubmit={(e) => {
                        e.preventDefault();
                        void command({
                          command: 'edit',
                          action: 'details',
                          id: selected.$id,
                          expectedRevision: editRevision,
                          ...details,
                        });
                      }}
                    >
                      <label>
                        {t('Koľaj')}{' '}
                        <input
                          className="aero-input edd-track"
                          maxLength={16}
                          value={details.track}
                          onChange={(e) => setDetails({ ...details, track: e.target.value })}
                        />
                      </label>
                      <select
                        className="aero-select"
                        aria-label={t('Druh pohybu')}
                        disabled={
                          !!selected.timetableId ||
                          !!selected.actualArrival ||
                          !!selected.actualDeparture
                        }
                        value={details.movement}
                        onChange={(e) =>
                          setDetails({ ...details, movement: e.target.value as EddMovement })
                        }
                      >
                        {Object.entries(movementNames).map(([key, label]) => (
                          <option key={key} value={key}>
                            {t(label)}
                          </option>
                        ))}
                      </select>
                      <input
                        className="aero-input edd-note-input"
                        aria-label={t('Poznámka')}
                        placeholder={t('Poznámka')}
                        maxLength={500}
                        value={details.notes}
                        onChange={(e) => setDetails({ ...details, notes: e.target.value })}
                      />
                      <button className="aero-btn" disabled={busy}>
                        {t('Uložiť údaje')}
                      </button>
                    </form>
                    <div className="edd-toolbar">
                      <button
                        className="aero-btn"
                        onClick={() => traffic.openTrain(selected.trainNumber)}
                      >
                        {t('Zrušenie vlaku v relácii')}
                      </button>
                    </div>
                    {selected.status === 'cancelled' && (
                      <div className="edd-toolbar">
                        <input
                          className="aero-input edd-note-input"
                          aria-label={t('Dôvod opravy alebo zrušenia')}
                          placeholder={t('Dôvod opravy alebo zrušenia')}
                          value={reason}
                          maxLength={500}
                          onChange={(e) => setReason(e.target.value)}
                        />
                        <button
                          className="aero-btn"
                          disabled={busy || !reason.trim()}
                          onClick={() =>
                            void command({
                              command: 'edit',
                              action: selected.status === 'cancelled' ? 'restore' : 'cancel',
                              id: selected.$id,
                              expectedRevision: editRevision,
                              reason,
                            })
                          }
                        >
                          {t(selected.status === 'cancelled' ? 'Obnoviť vlak' : 'Zrušiť vlak')}
                        </button>
                      </div>
                    )}
                  </>
                )}
                <details>
                  <summary>
                    {t('História zápisov')} ({selected.history.length})
                  </summary>
                  <ul className="edd-history">
                    {selected.history.map((h, i) => (
                      <li key={i}>
                        <strong>
                          {h.operatingDate} {eddClock(h.operatingTime)} · {h.operator}
                        </strong>{' '}
                        ·{' '}
                        {t(
                          (
                            {
                              record: 'Zápis pohybu',
                              correct: 'Oprava',
                              details: 'Úprava údajov',
                              cancel: 'Zrušenie',
                              restore: 'Obnovenie vlaku',
                            } as Record<string, string>
                          )[h.action.split(':')[0]] || h.action,
                        )}
                        {h.action.includes(':')
                          ? ` / ${t(h.action.split(':')[1] === 'arrival' ? 'Príchod' : 'Odchod')}`
                          : ''}
                        {h.reason ? ` — ${h.reason}` : ''}
                        <details>
                          <summary>{t('Pred zmenou / po zmene')}</summary>
                          <HistoryValues before={h.before} after={h.after} />
                        </details>
                      </li>
                    ))}
                  </ul>
                </details>
              </section>
            </GvdDialog>
          )}
        </main>
      </div>
      <footer className="edd-footer">
        {preferenceError && <span> {t(preferenceError)}</span>}
      </footer>
    </WorkspacePage>
  );
}

function HistoryValues({ before, after }: { before: string; after: string }) {
  const t = useTranslation();
  const read = (json: string) => {
    try {
      return JSON.parse(json) as Record<string, unknown>;
    } catch {
      return {};
    }
  };
  const left = read(before),
    right = read(after);
  const fields = [
    ['Príchod', 'arrival', 'actualArrival'],
    ['Odchod', 'departure', 'actualDeparture'],
    ['Koľaj', 'track', 'track'],
    ['Poznámka', 'notes', 'notes'],
    ['Stav', 'status', 'status'],
  ];
  return (
    <dl>
      {fields
        .filter(([, a, b]) => right[b] !== undefined || left[a] !== undefined)
        .map(([label, a, b]) => (
          <div key={label}>
            <dt>{t(label)}</dt>
            <dd>
              {t(
                String(
                  ['arrival', 'departure'].includes(a)
                    ? eddClock(String(left[a] || ''))
                    : (left[a] ?? '—'),
                ),
              )}{' '}
              →{' '}
              {t(
                String(
                  ['actualArrival', 'actualDeparture'].includes(b)
                    ? eddClock(String(right[b] ?? left[a] ?? ''))
                    : (right[b] ?? left[a] ?? '—'),
                ),
              )}
            </dd>
          </div>
        ))}
    </dl>
  );
}
