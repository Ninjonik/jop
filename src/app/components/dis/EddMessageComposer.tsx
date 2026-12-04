'use client';
import { AeroIcon } from '@/app/components/ui/AeroIcon';
import { ActionFeedback } from '@/app/components/ui/DispatcherFeedback';
import { useResizablePanel } from '@/app/components/ui/ResizablePanel';
import { useDisAuth } from '@/lib/dis/auth-context';
import { operatingClockParts } from '@/lib/dis/clock';
import {
  formatEddMessage,
  messageKinds,
  messageLabels,
  offsetEddTime,
  stationForms,
  type EddEntry,
  type EddMessage,
  type EddMessageKind,
  type EddReply,
  type EddSendCommand,
} from '@/lib/dis/edd';
import { confirmedTelephoneMode, telephoneProcedureApplies } from '@/lib/dis/edd-journal';
import { useDisResource } from '@/lib/dis/use-dis-resource';
import { useSessionClock } from '@/lib/dis/use-session-clock';
import { useLocale, useTranslation } from '@/lib/i18n/client';
import { getStationDisplayName } from '@/lib/station/display-name';
import { useEffect, useId, useRef, useState } from 'react';
import './edd.css';
import type { EddSnapshot } from './EddWorkstation';
import { playMessageSound } from './message-sounds';

export function EddMessageComposer({
  sessionId,
  stationId,
  reply: incomingReply,
  selected,
  onOpenChat,
  onSend,
}: {
  sessionId: string;
  stationId: string;
  reply?: EddReply;
  selected?: EddEntry;
  onOpenChat?: (stationId: string) => void;
  onSend: (command: EddSendCommand, preview: EddMessage) => Promise<boolean>;
}) {
  const t = useTranslation(),
    locale = useLocale();
  const { profile, canOperateStation } = useDisAuth();
  const { expand } = useResizablePanel();
  useEffect(() => {
    if (incomingReply) expand();
  }, [incomingReply, expand]);
  const { clock, now, error: clockError } = useSessionClock(sessionId);
  const panel = useRef<HTMLDetailsElement>(null);

  useEffect(() => {
    if ((incomingReply || selected) && panel.current) panel.current.open = true;
  }, [incomingReply, selected]);
  const current = operatingClockParts(clock?.offsetMinutes || 0, now);
  const {
    value,
    error: loadError,
    refresh,
  } = useDisResource<EddSnapshot>(
    `/api/dis/edd?${new URLSearchParams({ sessionId, stationId })}`,
    { records: [], messages: [], contacts: [] },
    5000,
  );
  const writable = canOperateStation && value.canWrite === true;
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const commandLock = useRef(false);
  const [toStation, setToStation] = useState(''),
    [kind, setKind] = useState<EddMessageKind>('expected');
  const [trainNumber, setTrainNumber] = useState(''),
    [messageTime, setMessageTime] = useState(''),
    [text, setText] = useState('');
  const [passage, setPassage] = useState(false);
  const [lineTrack, setLineTrack] = useState('');
  const [telephoneScope, setTelephoneScope] =
    useState<NonNullable<EddMessage['telephoneScope']>>('full');
  const [telephoneDirection, setTelephoneDirection] =
    useState<NonNullable<EddMessage['telephoneDirection']>>('towards-recipient');
  const [expectedWait, setExpectedWait] = useState('');
  const [connection, setConnection] = useState('');
  const [boundary, setBoundary] = useState<'time' | 'train'>('time');
  const [replyToId, setReplyToId] = useState(''),
    [wholeTrainConfirmed, setWholeTrainConfirmed] = useState(false);
  const ownName = getStationDisplayName(stationId),
    ownForms = stationForms(ownName);
  const [locative, setLocative] = useState(ownForms.stationLocative),
    [genitive, setGenitive] = useState(ownForms.stationGenitive);
  const trainList = useId();
  const requestId = useRef(crypto.randomUUID());

  useEffect(() => {
    requestId.current = crypto.randomUUID();
  }, [
    toStation,
    kind,
    trainNumber,
    messageTime,
    text,
    replyToId,
    locative,
    genitive,
    wholeTrainConfirmed,
    passage,
    lineTrack,
    telephoneScope,
    telephoneDirection,
    boundary,
    expectedWait,
    connection,
  ]);
  const [appliedSelection, setAppliedSelection] = useState<EddEntry>();
  if (selected && selected !== appliedSelection) {
    setAppliedSelection(selected);
    setTrainNumber(selected.trainNumber);
    setPassage(selected.movement === 'pass' && !selected.actualArrival);
    setMessageTime(
      (kind === 'arrival' || kind === 'odhlaska'
        ? selected.actualArrival || selected.actualDeparture || ''
        : kind === 'departure'
          ? selected.actualDeparture || ''
          : selected.schedDeparture || ''
      ).slice(0, 5),
    );
  }
  const [appliedReply, setAppliedReply] = useState<EddReply>();
  if (incomingReply && incomingReply !== appliedReply) {
    setAppliedReply(incomingReply);
    const { message, kind } = incomingReply;
    if (
      incomingReply.stationId === stationId &&
      message.sessionId === sessionId &&
      [message.fromStation, message.toStation].includes(stationId)
    ) {
      setKind(kind);
      setToStation(message.fromStation === stationId ? message.toStation : message.fromStation);
      setTrainNumber(message.trainNumber);
      setMessageTime(message.time.slice(0, 5));
      setReplyToId(message.id);
      setText('');
    }
  }
  const original =
    value.messages?.find((m) => m.id === replyToId) ||
    (incomingReply?.message.id === replyToId ? incomingReply.message : undefined);
  const modeChange = kind === 'telephone-start' || kind === 'telephone-end';
  const showMovement = ['offer', 'expected', 'departure'].includes(kind);
  const destination = stationForms(getStationDisplayName(toStation));
  const preview: EddMessage = {
    id: '',
    sessionId,
    fromStation: stationId,
    toStation,
    kind,
    trainNumber: modeChange && boundary === 'time' ? '' : trainNumber,
    time: kind === 'accept' && original ? original.time : messageTime || current.minuteTime,
    date: current.date,
    createdAt: '',
    operator: profile?.name || '',
    userId: profile?.userId || '',
    text,
    passage: kind === 'accept' ? original?.passage : showMovement && passage,
    lineTrack: kind === 'accept' ? original?.lineTrack : lineTrack.trim() || undefined,
    ...(modeChange && { telephoneScope, telephoneDirection }),
    expectedWaitMinutes: kind === 'wait' && expectedWait ? Number(expectedWait) : undefined,
    alternateConnection: kind === 'odhlaska' && connection.trim() ? connection.trim() : undefined,
    expectedDepartureReply: original?.kind === 'expected' && ['accept', 'wait'].includes(kind),
    receivingStation:
      kind === 'query' || modeChange ? (toStation ? destination.stationName : '—') : ownName,
    destinationGenitive: kind === 'query' && toStation ? destination.stationGenitive : undefined,
    stationName: kind === 'accept' && original ? original.stationName : ownName,
    stationLocative: kind === 'accept' && original ? original.stationLocative : locative,
    stationGenitive: kind === 'accept' && original ? original.stationGenitive : genitive,
  };

  const equipment = value.contacts.find((c) => c.stationId === toStation)?.blockMethod;
  const activeTrack = original?.lineTrack || lineTrack.trim();
  const mode = confirmedTelephoneMode(value.messages || [], stationId, toStation, activeTrack);
  const telephone = mode?.kind === 'telephone-start';
  const tracks = [
    ...new Set(
      value.records.flatMap((record) =>
        (['arrival', 'departure'] as const).flatMap((side) =>
          record.neighbourStations?.[side] === toStation
            ? [record.journal?.[side]?.lineTrack?.value, record.suggestedLineTracks?.[side]].filter(
                (track): track is string => !!track,
              )
            : [],
        ),
      ),
    ),
  ].sort();
  const timedReport =
    (modeChange && boundary === 'time') ||
    (kind === 'odhlaska' && !!connection.trim()) ||
    ['offer', 'accept', 'expected', 'arrival', 'departure'].includes(kind);
  const applies = telephoneProcedureApplies(
    mode,
    kind === 'odhlaska' ? 'clearanceAt' : 'acceptedAt',
    kind === 'odhlaska' || ['accept', 'wait'].includes(kind) ? toStation : stationId,
  );
  const equipmentOnly = equipment && equipment !== 'telephone';
  const operationalExchange = ['offer', 'accept', 'wait', 'cancel', 'odhlaska'].includes(kind);
  return (
    <details ref={panel} className="edd-chat-presets">
      <summary>{t('Dopravné správy')}</summary>
      <div className="edd-global-composer">
        <ActionFeedback message={t(error || loadError || clockError)} error />
        <section className="edd-presets">
          {writable && (
            <form
              className="edd-composer"
              onSubmit={async (e) => {
                e.preventDefault();
                if (commandLock.current) return;
                commandLock.current = true;
                setBusy(true);
                setError('');
                const submission: EddSendCommand = {
                  sessionId,
                  stationId,
                  requestId: requestId.current,
                  toStation,
                  trainNumber: preview.trainNumber,
                  kind,
                  time: preview.time,
                  date: preview.date,
                  text,
                  ...(replyToId && { replyToId }),
                  wholeTrainConfirmed,
                  passage: showMovement ? passage : undefined,
                  lineTrack: preview.lineTrack,
                  expectedWaitMinutes: preview.expectedWaitMinutes,
                  alternateConnection: preview.alternateConnection,
                  ...(modeChange && { telephoneScope, telephoneDirection }),
                  telephoneWorking: telephone,
                  stationLocative: locative,
                  stationGenitive: genitive,
                };
                // Preserve the submitted message in the outbox; edits made afterward stay untouched.
                const sending = onSend(submission, preview);
                requestId.current = crypto.randomUUID();
                setText('');
                setWholeTrainConfirmed(false);
                setReplyToId('');
                setKind('expected');
                onOpenChat?.(toStation);
                playMessageSound('outgoing');
                try {
                  if (await sending) {
                    void refresh();
                    if (panel.current) panel.current.open = false;
                  }
                } finally {
                  commandLock.current = false;
                  setBusy(false);
                }
              }}
            >
              {modeChange && (
                <div className="edd-composer-options">
                  <label>
                    {t('Účinnosť')}
                    <select
                      className="aero-select"
                      value={boundary}
                      onChange={(event) =>
                        setBoundary(event.target.value === 'train' ? 'train' : 'time')
                      }
                    >
                      <option value="time">{t('Od času')}</option>
                      <option value="train">{t('Od vlaku')}</option>
                    </select>
                  </label>
                  <label>
                    {t('Rozsah')}
                    <select
                      className="aero-select"
                      value={telephoneScope}
                      onChange={(event) =>
                        setTelephoneScope(event.target.value as typeof telephoneScope)
                      }
                    >
                      <option value="full">{t('Telefonické dorozumievanie')}</option>
                      <option value="clearance">{t('Len telefonické odhlášky')}</option>
                      <option value="directional">{t('Odhlášky len v určenom smere')}</option>
                    </select>
                  </label>
                  {telephoneScope !== 'full' && (
                    <label>
                      {t('Smer')}
                      <select
                        className="aero-select"
                        value={telephoneDirection}
                        onChange={(event) =>
                          setTelephoneDirection(event.target.value as typeof telephoneDirection)
                        }
                      >
                        <option value="towards-recipient">
                          {ownName} → {destination.stationName || '—'}
                        </option>
                        <option value="towards-sender">
                          {destination.stationName || '—'} → {ownName}
                        </option>
                      </select>
                    </label>
                  )}
                </div>
              )}
              <div className="edd-composer-fields">
                <label>
                  {t('Adresát')}
                  <select
                    className="aero-select"
                    required
                    value={toStation}
                    onChange={(e) => {
                      setToStation(e.target.value);
                      setLineTrack('');
                      onOpenChat?.(e.target.value);
                      setReplyToId('');
                    }}
                  >
                    <option value="">{t('Vyberte stanicu')}</option>
                    {(value.contacts || []).map((contact) => (
                      <option key={contact.stationId} value={contact.stationId}>
                        {contact.name}
                        {contact.neighbour ? ` — ${t('Susedná stanica')}` : ''}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  {t('Číslo vlaku')}
                  <input
                    className="aero-input"
                    required={
                      modeChange ? boundary === 'train' : kind !== 'note' && kind !== 'occupied'
                    }
                    disabled={
                      (modeChange && boundary === 'time') || kind === 'note' || kind === 'occupied'
                    }
                    list={trainList}
                    maxLength={32}
                    value={trainNumber}
                    onChange={(e) => {
                      setTrainNumber(e.target.value);
                      setReplyToId('');
                    }}
                  />
                  <datalist id={trainList}>
                    {[...new Set(value.records.map((record) => record.trainNumber))].map(
                      (number) => (
                        <option key={number} value={number} />
                      ),
                    )}
                  </datalist>
                </label>
                <label>
                  {t('Druh správy')}
                  <select
                    className="aero-select"
                    value={kind}
                    onChange={(e) => {
                      setKind(e.target.value as EddMessageKind);
                      if (['telephone-start', 'telephone-end'].includes(e.target.value))
                        setMessageTime(current.minuteTime);
                      else if (selected)
                        setMessageTime(
                          (e.target.value === 'arrival' || e.target.value === 'odhlaska'
                            ? selected.actualArrival || selected.actualDeparture || ''
                            : e.target.value === 'departure'
                              ? selected.actualDeparture || ''
                              : selected.schedDeparture || ''
                          ).slice(0, 5),
                        );
                      if (!['accept', 'wait', 'cancel', 'correction'].includes(e.target.value))
                        setReplyToId('');
                      setWholeTrainConfirmed(false);
                    }}
                  >
                    {messageKinds.map((k) => (
                      <option
                        key={k}
                        value={k}
                        disabled={
                          ['accept', 'wait', 'cancel', 'correction'].includes(k) && !replyToId
                        }
                      >
                        {t(messageLabels[k])}
                      </option>
                    ))}
                  </select>
                </label>
                {timedReport && (
                  <label>
                    {t(modeChange ? 'Čas účinnosti' : 'Čas hláseného pohybu')}
                    <span className="edd-message-time">
                      <input
                        className="aero-input"
                        placeholder={current.minuteTime}
                        value={messageTime}
                        disabled={kind === 'accept'}
                        required={modeChange || (kind === 'odhlaska' && !!connection.trim())}
                        onChange={(e) => setMessageTime(e.target.value)}
                      />
                      <button
                        type="button"
                        className="aero-btn"
                        disabled={kind === 'accept'}
                        onClick={() => setMessageTime(current.minuteTime)}
                      >
                        <AeroIcon name="refresh" />
                        {t('Teraz')}
                      </button>
                    </span>
                  </label>
                )}
              </div>
              {modeChange && (
                <p className="edd-composer-status">
                  {t(
                    kind === 'telephone-start'
                      ? 'Zmenu potvrďte po dohode o vlakoch v medzistaničnom úseku.'
                      : 'Obnovenie potvrďte po dohode a po overení pripravenosti zariadenia.',
                  )}
                </p>
              )}
              {telephone && (
                <p>
                  {t('Telefonické dorozumievanie (mimoriadny postup)')} · {mode.text}
                </p>
              )}
              {equipmentOnly &&
                !applies &&
                operationalExchange &&
                original?.kind !== 'expected' && (
                  <p className="edd-composer-status">
                    {t('Táto správa vyžaduje telefonické dorozumievanie.')}
                  </p>
                )}
              {replyToId && (
                <p>
                  {t('Odpoveď na vybranú správu')}{' '}
                  <button
                    type="button"
                    className="aero-btn"
                    onClick={() => {
                      setReplyToId('');
                      setKind('expected');
                    }}
                  >
                    {t('Zrušiť')}
                  </button>
                </p>
              )}
              {!ownForms.known && (
                <details>
                  <summary>{t('Skloňovanie názvu stanice')}</summary>
                  <label>
                    {t('v / vo')}{' '}
                    <input
                      className="aero-input"
                      required
                      value={locative}
                      onChange={(e) => setLocative(e.target.value)}
                    />
                  </label>
                  <label>
                    {t('z / zo')}{' '}
                    <input
                      className="aero-input"
                      required
                      value={genitive}
                      onChange={(e) => setGenitive(e.target.value)}
                    />
                  </label>
                </details>
              )}
              {modeChange || ['cancel', 'correction', 'note', 'wait'].includes(kind) ? (
                <textarea
                  rows={1}
                  className="aero-input"
                  required={['note', 'correction'].includes(kind)}
                  aria-label={t(
                    ['note', 'correction'].includes(kind)
                      ? 'Text správy'
                      : 'Doplňujúci text (nepovinné)',
                  )}
                  placeholder={t(
                    ['note', 'correction'].includes(kind)
                      ? 'Text správy'
                      : 'Doplňujúci text (nepovinné)',
                  )}
                  maxLength={500}
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                />
              ) : null}
              {(showMovement || modeChange || operationalExchange) && (
                <div className="edd-composer-options">
                  {showMovement && (
                    <label>
                      {t('Pohyb')}
                      <select
                        className="aero-select"
                        value={passage ? 'passage' : 'departure'}
                        onChange={(event) => setPassage(event.target.value === 'passage')}
                      >
                        <option value="departure">{t('Odchod')}</option>
                        <option value="passage">{t('Prechod')}</option>
                      </select>
                    </label>
                  )}
                  <label>
                    {t(modeChange ? 'Trať. koľ.' : 'Iná traťová koľaj')}
                    {tracks.length ? (
                      <select
                        className="aero-select"
                        required={modeChange && tracks.length > 1}
                        disabled={!!original}
                        value={activeTrack}
                        onChange={(event) => setLineTrack(event.target.value)}
                      >
                        <option value="">—</option>
                        {tracks.map((track) => (
                          <option key={track} value={track}>
                            {track}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <input
                        className="aero-input"
                        maxLength={16}
                        disabled={!!original}
                        value={activeTrack}
                        onChange={(event) => setLineTrack(event.target.value)}
                        placeholder="—"
                      />
                    )}
                  </label>
                </div>
              )}
              {timedReport && kind !== 'accept' && (
                <details className="edd-compose-extra">
                  <summary>{t('Ďalšie možnosti')}</summary>
                  <label>
                    {t('Posun (min)')}
                    <input
                      className="aero-input edd-offset"
                      type="number"
                      defaultValue="0"
                      disabled={kind === 'accept'}
                      onChange={(e) => {
                        try {
                          setMessageTime(
                            offsetEddTime(
                              (kind === 'arrival'
                                ? selected?.actualArrival || selected?.schedArrival
                                : selected?.actualDeparture || selected?.schedDeparture) ||
                                current.minuteTime,
                              current.date,
                              Number(e.target.value),
                            ).time,
                          );
                        } catch (err) {
                          setError((err as Error).message);
                        }
                      }}
                    />
                  </label>
                  {!modeChange && !['cancel', 'correction', 'note', 'wait'].includes(kind) && (
                    <textarea
                      rows={1}
                      className="aero-input"
                      aria-label={t('Doplňujúci text (nepovinné)')}
                      placeholder={t('Doplňujúci text (nepovinné)')}
                      maxLength={500}
                      value={text}
                      onChange={(e) => setText(e.target.value)}
                    />
                  )}
                </details>
              )}
              {kind === 'wait' && original?.kind === 'offer' && (
                <label>
                  {t('Predpokladané čakanie (min)')}
                  <input
                    className="aero-input"
                    type="number"
                    min={1}
                    max={1440}
                    value={expectedWait}
                    onChange={(event) => setExpectedWait(event.target.value)}
                  />
                </label>
              )}
              {kind === 'odhlaska' && (
                <label>
                  {t('Náhradné spojenie')}
                  <input
                    className="aero-input"
                    maxLength={80}
                    value={connection}
                    onChange={(event) => setConnection(event.target.value)}
                    placeholder={t('Prázdne pri bežnom spojení')}
                  />
                </label>
              )}
              {kind === 'odhlaska' && (
                <label>
                  <input
                    type="checkbox"
                    checked={wholeTrainConfirmed}
                    onChange={(e) => setWholeTrainConfirmed(e.target.checked)}
                  />{' '}
                  {t('Celý vlak uvoľnil oddiel a sú splnené podmienky odhlášky.')}
                </label>
              )}
              <div className="edd-message-preview">
                <small>{t('Náhľad správy')}</small>
                <p>{formatEddMessage(preview, locale)}</p>
              </div>
              <button
                className="aero-btn edd-composer-send"
                disabled={
                  !toStation ||
                  (equipmentOnly &&
                    operationalExchange &&
                    !applies &&
                    original?.kind !== 'expected') ||
                  (['note', 'correction'].includes(kind) && !text.trim()) ||
                  busy ||
                  !clock ||
                  !!clockError ||
                  (kind === 'odhlaska' && !wholeTrainConfirmed)
                }
              >
                <AeroIcon name="send" /> {t('Odoslať správu')}
              </button>
            </form>
          )}
        </section>
      </div>
    </details>
  );
}
