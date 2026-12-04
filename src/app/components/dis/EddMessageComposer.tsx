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
import { useDisResource } from '@/lib/dis/use-dis-resource';
import { useSessionClock } from '@/lib/dis/use-session-clock';
import { useLocale, useTranslation } from '@/lib/i18n/client';
import { getStationDisplayName } from '@/lib/station/display-name';
import { useEffect, useRef, useState } from 'react';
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
  const [replyToId, setReplyToId] = useState(''),
    [wholeTrainConfirmed, setWholeTrainConfirmed] = useState(false);
  const ownName = getStationDisplayName(stationId),
    ownForms = stationForms(ownName);
  const [locative, setLocative] = useState(ownForms.stationLocative),
    [genitive, setGenitive] = useState(ownForms.stationGenitive);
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
  const showMovement = kind === 'offer' || kind === 'expected';
  const destination = stationForms(getStationDisplayName(toStation));
  const preview: EddMessage = {
    id: '',
    sessionId,
    fromStation: stationId,
    toStation,
    kind,
    trainNumber,
    time: kind === 'accept' && original ? original.time : messageTime || current.minuteTime,
    date: current.date,
    createdAt: '',
    operator: profile?.name || '',
    userId: profile?.userId || '',
    text,
    passage: kind === 'accept' ? original?.passage : showMovement && passage,
    lineTrack:
      kind === 'accept' ? original?.lineTrack : showMovement ? lineTrack.trim() : undefined,
    expectedDepartureReply: original?.kind === 'expected' && ['accept', 'wait'].includes(kind),
    receivingStation: kind === 'query' ? destination.stationName : ownName,
    destinationGenitive: kind === 'query' && toStation ? destination.stationGenitive : undefined,
    stationName: kind === 'accept' && original ? original.stationName : ownName,
    stationLocative: kind === 'accept' && original ? original.stationLocative : locative,
    stationGenitive: kind === 'accept' && original ? original.stationGenitive : genitive,
  };

  const equipment = value.contacts.find((c) => c.stationId === toStation)?.blockMethod;
  const mode = value.messages?.find(
    (m) =>
      ['telephone-start', 'telephone-end'].includes(m.kind) &&
      [m.fromStation, m.toStation].includes(toStation) &&
      [m.fromStation, m.toStation].includes(stationId),
  );
  const telephone = mode?.kind === 'telephone-start';
  const timedReport = ['offer', 'accept', 'expected', 'arrival', 'departure'].includes(kind);
  const modeChange = kind === 'telephone-start' || kind === 'telephone-end';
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
                  trainNumber,
                  kind,
                  time: preview.time,
                  date: preview.date,
                  text,
                  ...(replyToId && { replyToId }),
                  wholeTrainConfirmed,
                  passage: showMovement ? passage : undefined,
                  lineTrack: showMovement && lineTrack.trim() ? lineTrack.trim() : undefined,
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
              <div className="edd-composer-fields">
                <label>
                  {t('Adresát')}
                  <select
                    className="aero-select"
                    required
                    value={toStation}
                    onChange={(e) => {
                      setToStation(e.target.value);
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
                    required={!modeChange && kind !== 'note' && kind !== 'occupied'}
                    disabled={modeChange || kind === 'note' || kind === 'occupied'}
                    maxLength={32}
                    value={trainNumber}
                    onChange={(e) => {
                      setTrainNumber(e.target.value);
                      setReplyToId('');
                    }}
                  />
                </label>
                <label>
                  {t('Druh správy')}
                  <select
                    className="aero-select"
                    value={kind}
                    onChange={(e) => {
                      setKind(e.target.value as EddMessageKind);
                      if (selected)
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
                    {t('Čas hláseného pohybu')}
                    <span className="edd-message-time">
                      <input
                        className="aero-input"
                        placeholder={current.minuteTime}
                        value={messageTime}
                        disabled={kind === 'accept'}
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
              {telephone && (
                <p>
                  {t('Telefonické dorozumievanie (mimoriadny postup)')} · {mode.text}
                </p>
              )}
              {equipmentOnly && !telephone && operationalExchange && (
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
                  aria-label={t('Doplňujúci text alebo dôvod')}
                  placeholder={t('Doplňujúci text alebo dôvod')}
                  maxLength={500}
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                />
              ) : null}
              {showMovement && (
                <div className="edd-composer-options">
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
                  <label>
                    {t('Iná traťová koľaj')}
                    <input
                      className="aero-input"
                      maxLength={16}
                      value={lineTrack}
                      onChange={(event) => setLineTrack(event.target.value)}
                      placeholder="—"
                    />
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
                      aria-label={t('Doplňujúci text alebo dôvod')}
                      placeholder={t('Doplňujúci text alebo dôvod')}
                      maxLength={500}
                      value={text}
                      onChange={(e) => setText(e.target.value)}
                    />
                  )}
                </details>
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
                  (equipmentOnly && operationalExchange && !telephone) ||
                  (kind === 'telephone-start' && !text.trim()) ||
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
