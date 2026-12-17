'use client';
import { ActionFeedback } from '@/app/components/ui/DispatcherFeedback';
import { useResizablePanel } from '@/app/components/ui/ResizablePanel';
import { apiOrigin } from '@/lib/api-client';
import { canPublishAnnouncements } from '@/lib/dis/permissions';
import { useTranslation } from '@/lib/i18n/client';
import { keepSocketConnected, socketReconnectOptions } from '@/lib/reconnect';
import { EmergencyAudio } from './EmergencyAudio';
import { RadioTerminalControls, useRadioTerminal } from './RadioTerminal';

import { AeroIcon } from '@/app/components/ui/AeroIcon';
import { clearDisToken, disFetch, getDisToken } from '@/lib/dis/api-client';
import { useDisAuth } from '@/lib/dis/auth-context';
import {
  chatConversationKey,
  chatEndpointKey,
  globalChatContact,
  mergeChatMessages,
  type ChatClientEvents,
  type ChatContact,
  type ChatMessage,
  type ChatServerEvents,
} from '@/lib/dis/chat';
import type { DriverTrain } from '@/lib/dis/driver-train';
import { stationForms, type EddMessage, type EddReply, type EddSendCommand } from '@/lib/dis/edd';
import { getStationDisplayName } from '@/lib/station/display-name';
import { useCallback, useEffect, useRef, useState } from 'react';
import { io, type Socket } from 'socket.io-client';
import { VoiceCall } from './VoiceCall';

import { ChatMessageView, type DisplayMessage } from './ChatMessageView';
import {
  CommunicationsComposer,
  ContactDirectory,
  ConversationHeading,
  ConversationTabs,
  contactEmployee,
  contactTitle,
  reorderConversationTabs,
} from './CommunicationsLayout';
import { isMuted, setMute, useMute } from './chat-mute';
import { playDepartureOfferSound, playMessageSound, playOnce } from './message-sounds';

export function SessionChatView({
  sessionId,
  stationId,
  driverTrain,
  contactToOpen,
  onEddReply,
  presetMessages = [],
  onRetryPreset,
  onConfirmPreset,
  onSendPreset,
  operatingMessages,
}: {
  sessionId: string;
  stationId: string;
  operatingMessages?: import('react').ReactNode;
  driverTrain?: DriverTrain | null;
  contactToOpen?: { stationId: string; request: number };
  onEddReply?: (reply: EddReply) => void;
  presetMessages?: DisplayMessage[];
  onRetryPreset?: (id: string) => Promise<boolean>;
  onConfirmPreset?: (message: ChatMessage) => void;
  onSendPreset: (command: EddSendCommand, preview: EddMessage) => Promise<boolean>;
}) {
  const t = useTranslation();
  const { profile, canOperateStation } = useDisAuth();
  const mode = canOperateStation && stationId ? 'station' : 'driver';
  const { collapsed: panelCollapsed, expand: expandPanel } = useResizablePanel();
  const expanded = !panelCollapsed;
  const [announcement, setAnnouncement] = useState<'' | 'info' | 'warning' | 'alarm'>('');
  const [connected, setConnected] = useState(false);
  const [voiceSocket, setVoiceSocket] = useState<Socket<ChatServerEvents, ChatClientEvents> | null>(
    null,
  );
  const terminal = useRadioTerminal(voiceSocket, connected);
  const [contacts, setContacts] = useState<ChatContact[]>([globalChatContact]);
  const storageKey = JSON.stringify(['dis-chat', profile?.userId, sessionId, stationId]);
  const [restored] = useState<{
    target?: string;
    tabs?: ChatContact[];
    drafts?: Record<string, string>;
    unfinished?: DisplayMessage[];
    unread?: Record<string, number>;
  }>(() => {
    try {
      return JSON.parse(sessionStorage.getItem(storageKey) || '{}');
    } catch {
      return {};
    }
  });
  const [receivedMessages, setMessages] = useState<DisplayMessage[]>(() =>
    (restored.unfinished || [])
      .filter(
        (message) =>
          message.sessionId === sessionId &&
          message.sender.kind === mode &&
          message.sender.id === (mode === 'station' ? stationId : profile?.userId) &&
          message.senderUserId === profile?.userId &&
          message._id.startsWith('pending-') &&
          message.clientMessageId,
      )
      .map((message) => ({ ...message, delivery: 'failed' })),
  );
  const [target, setTarget] = useState(restored.target || chatEndpointKey(globalChatContact));
  const muteOwner = profile?.userId || '';
  const allMuted = useMute(muteOwner, sessionId, '*');
  const muted = useMute(muteOwner, sessionId, target);
  const [tabs, setTabs] = useState<ChatContact[]>(() => [
    globalChatContact,
    ...(restored.tabs || []).filter((contact) => contact.kind !== 'session'),
  ]);
  const [activeCall, setActiveCall] = useState<ChatContact | null>(null);
  const [incomingCallKey, setIncomingCallKey] = useState<string>();
  const [unread, setUnread] = useState<Record<string, number>>(restored.unread || {});
  const [drafts, setDrafts] = useState<Record<string, string>>(restored.drafts || {});
  useEffect(() => {
    try {
      const unfinished = receivedMessages
        .filter((message) => message.delivery && message._id.startsWith('pending-'))
        .slice(-20);
      sessionStorage.setItem(
        storageKey,
        JSON.stringify({ target, tabs, drafts, unfinished, unread }),
      );
    } catch {}
  }, [storageKey, target, tabs, drafts, receivedMessages, unread]);
  const text = drafts[target] ?? '';
  const [error, setError] = useState('');
  const [selfName, setSelfName] = useState('');
  const seen = useRef(new Set<string>());
  const confirmed = useRef(new Set<string>());
  const connection = useRef<Socket<ChatServerEvents, ChatClientEvents> | null>(null);
  const view = useRef<HTMLDivElement>(null);
  const follow = useRef(true);
  const current = useRef({ expanded: expanded && !panelCollapsed, target });
  const endpointId = mode === 'station' ? stationId : profile?.userId || '';
  const endpointKey = `${mode}:${endpointId}`;
  const messages = mergeChatMessages(
    presetMessages.filter(
      (message) =>
        message.sessionId === sessionId && message.sender.id === endpointId && mode === 'station',
    ),
    receivedMessages,
  ).filter((message) => !message.edd?.expectedDepartureReply && !message.edd?.eddOnly);
  useEffect(() => {
    current.current = { expanded: expanded && !panelCollapsed, target };
  }, [expanded, panelCollapsed, target]);

  useEffect(() => {
    if (!endpointId || !profile) return;
    let active = true;
    const socket: Socket<ChatServerEvents, ChatClientEvents> = io(`${apiOrigin}/chat`, {
      ...socketReconnectOptions,
      path: '/socket.io',
      transports: ['websocket'],
      auth: (callback) => {
        void getDisToken()
          .then((token) => callback({ token }))
          .catch(() => callback({}));
      },
    });
    const stopReconnecting = keepSocketConnected(socket, clearDisToken);
    connection.current = socket;
    socket.on('connect', () => {
      setVoiceSocket(socket);
      socket.emit('chat:subscribe', { sessionId, endpoint: { kind: mode, id: endpointId } });
    });
    socket.on('chat:snapshot', (snapshot) => {
      if (!active) return;
      setConnected(true);
      setError('');
      setContacts(snapshot.contacts);
      setSelfName(snapshot.self?.name || '');
      for (const message of snapshot.messages) {
        onConfirmPreset?.(message);
        seen.current.add(message._id);
        if (message.clientMessageId) confirmed.current.add(message.clientMessageId);
      }
      setMessages((previous) => mergeChatMessages(previous, snapshot.messages));
    });
    socket.on('chat:locations', (locations) => {
      if (!active) return;
      setContacts((previous) =>
        previous.map((contact) =>
          contact.kind === 'driver'
            ? {
                ...contact,
                location: locations[contact.id] ?? { stationName: null, trackLabel: null },
              }
            : contact,
        ),
      );
    });
    socket.on('chat:message', (message) => {
      if (!active || message.sessionId !== sessionId) return;
      onConfirmPreset?.(message);
      if (message.edd?.expectedDepartureReply) return;
      if (message.edd?.eddOnly) {
        if (message.edd.kind === 'expected' && message.senderUserId !== profile.userId)
          playDepartureOfferSound(message.edd.id);
        return;
      }
      const alreadySeen = seen.current.has(message._id);
      seen.current.add(message._id);
      if (message.clientMessageId) confirmed.current.add(message.clientMessageId);
      setMessages((previous) => mergeChatMessages(previous, [message]));
      if (alreadySeen) return;
      if (message.senderUserId !== profile.userId && !message.system) {
        if (message.edd?.kind === 'expected') playDepartureOfferSound(message.edd.id);
        else if (
          !isMuted(
            profile.userId,
            sessionId,
            chatEndpointKey(
              message.recipient.kind === 'session' ? globalChatContact : message.sender,
            ),
          ) ||
          message.edd
        )
          playOnce(message._id, 'incoming');
      }
      if (
        message.senderUserId !== profile.userId &&
        !message.system &&
        (chatEndpointKey(message.recipient) === endpointKey || message.recipient.kind === 'session')
      ) {
        const key =
          message.recipient.kind === 'session'
            ? chatEndpointKey(globalChatContact)
            : chatEndpointKey(message.sender);
        if (!current.current.expanded || current.current.target !== key) {
          const sender = message.recipient.kind === 'session' ? globalChatContact : message.sender;
          setTabs((previous) =>
            previous.some((contact) => chatEndpointKey(contact) === key)
              ? previous
              : [...previous, sender],
          );
          setUnread((previous) => ({ ...previous, [key]: (previous[key] || 0) + 1 }));
        }
      }
    });
    socket.on('chat:error', (message) => {
      setError(message);
      setConnected(false);
    });
    socket.on('connect_error', (error) => {
      setError(error.message);
      setConnected(false);
    });
    socket.on('disconnect', () => {
      setConnected(false);
    });
    const refreshAuth = setInterval(
      () => {
        clearDisToken();
        void getDisToken()
          .then((token) => {
            if (socket.connected) socket.emit('chat:refresh-auth', token);
          })
          .catch(() => {
            // Keep the transport alive; the next handshake obtains a fresh token.
            clearDisToken();
          });
      },
      5 * 60 * 1000,
    );
    return () => {
      stopReconnecting();
      clearInterval(refreshAuth);
      active = false;
      socket.disconnect();
      connection.current = null;
    };
  }, [sessionId, mode, endpointId, endpointKey, profile, onConfirmPreset]);

  const recipient =
    contacts.find((contact) => chatEndpointKey(contact) === target) ??
    tabs.find((contact) => chatEndpointKey(contact) === target);
  const conversation = messages.filter(
    (message) => chatConversationKey(message, { kind: mode, id: endpointId }) === target,
  );
  useEffect(() => {
    if (follow.current && view.current) view.current.scrollTop = view.current.scrollHeight;
  }, [messages, target, expanded]);
  useEffect(() => {
    const log = view.current;
    if (!log || !expanded) return;
    const observer = new ResizeObserver(() => {
      if (follow.current) log.scrollTop = log.scrollHeight;
    });
    observer.observe(log);
    return () => observer.disconnect();
  }, [expanded]);
  const totalUnread = Object.values(unread).reduce((sum, count) => sum + count, 0);

  const chooseTarget = useCallback((value: string) => {
    setTarget(value);
    setUnread((previous) => ({ ...previous, [value]: 0 }));
    follow.current = true;
  }, []);
  useEffect(() => {
    if (!expanded) return;
    const frame = requestAnimationFrame(() =>
      setUnread((previous) => {
        if (!previous[target]) return previous;
        const next = { ...previous };
        delete next[target];
        return next;
      }),
    );
    return () => cancelAnimationFrame(frame);
  }, [expanded, target]);
  const openConversation = useCallback(
    (contact: ChatContact) => {
      const key = chatEndpointKey(contact);
      setTabs((previous) =>
        previous.some((item) => chatEndpointKey(item) === key) ? previous : [...previous, contact],
      );
      chooseTarget(key);
    },
    [chooseTarget],
  );
  const openedRequest = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (!contactToOpen || mode !== 'station' || openedRequest.current === contactToOpen.request)
      return;
    let live = true;
    const contact = contacts.find(
      (item) => item.kind === 'station' && item.id === contactToOpen.stationId,
    );
    if (contact)
      void Promise.resolve().then(() => {
        if (!live) return;
        openedRequest.current = contactToOpen.request;
        openConversation(contact);
        expandPanel();
      });
    return () => {
      live = false;
    };
  }, [contactToOpen, contacts, mode, openConversation, expandPanel]);
  const receipts = useRef(new Set<string>());
  useEffect(() => {
    if (mode !== 'station' || !expanded) return;
    for (const item of conversation) {
      const message = item.edd;
      if (
        !message ||
        message.toStation !== stationId ||
        message.deliveredAt ||
        receipts.current.has(message.id)
      )
        continue;
      receipts.current.add(message.id);
      void disFetch('/api/dis/edd', {
        method: 'POST',
        body: JSON.stringify({
          sessionId,
          stationId,
          command: 'receive',
          id: message.id,
        }),
      }).catch(() => receipts.current.delete(message.id));
    }
  }, [conversation, mode, expanded, sessionId, stationId]);
  const [acknowledgements, setAcknowledgements] = useState<Record<string, string>>({});
  const acknowledging = useRef(new Set<string>());
  async function acknowledge(id: string) {
    if (acknowledging.current.has(id)) return;
    acknowledging.current.add(id);
    setError('');
    setAcknowledgements((previous) => ({ ...previous, [id]: new Date().toISOString() }));
    try {
      const result = await disFetch<{ message: NonNullable<ChatMessage['edd']> }>('/api/dis/edd', {
        method: 'POST',
        body: JSON.stringify({ sessionId, stationId, command: 'receive', id, acknowledge: true }),
      });
      setMessages((previous) =>
        previous.map((message) =>
          message.edd?.id === id ? { ...message, edd: result.message } : message,
        ),
      );
    } catch (error) {
      setError(error instanceof Error ? error.message : '\u00dakon zlyhal.');
    } finally {
      acknowledging.current.delete(id);
      setAcknowledgements((previous) => {
        const next = { ...previous };
        delete next[id];
        return next;
      });
    }
  }
  const replying = useRef(new Set<string>());
  async function replyToMessage(reply: EddReply) {
    // Replies requiring a reason keep the existing editable composer.
    if (reply.kind !== 'accept') {
      onEddReply?.(reply);
      return;
    }
    if (!profile || replying.current.has(reply.message.id)) return;
    replying.current.add(reply.message.id);
    setError('');
    const original = reply.message;
    playMessageSound('outgoing');
    try {
      await onSendPreset(
        {
          sessionId,
          stationId,
          requestId: crypto.randomUUID(),
          toStation: original.fromStation,
          trainNumber: original.trainNumber,
          kind: 'accept',
          replyToId: original.id,
          time: original.time.slice(0, 5),
          date: original.date,
          text: '',
          wholeTrainConfirmed: false,
          ...stationForms(getStationDisplayName(stationId)),
        },
        {
          ...original,
          fromStation: stationId,
          toStation: original.fromStation,
          kind: 'accept',
          replyToId: original.id,
          operator: profile.name,
          userId: profile.userId,
          text: '',
          deliveredAt: undefined,
          acknowledgedAt: undefined,
          acknowledgedBy: undefined,
          deliveredOperatingTime: undefined,
          acknowledgedOperatingTime: undefined,
          sentOperatingTime: undefined,
        },
      );
    } finally {
      replying.current.delete(original.id);
    }
  }
  const onCallChange = useCallback(
    (contact: ChatContact | null, incoming?: boolean) => {
      setActiveCall(contact);
      setIncomingCallKey(contact && incoming ? chatEndpointKey(contact) : undefined);
      if (contact && incoming) {
        expandPanel();
        openConversation(contact);
      }
    },
    [openConversation, expandPanel],
  );
  function closeTab(key: string) {
    const remaining = tabs.filter((tab) => chatEndpointKey(tab) !== key);
    setTabs(remaining);
    if (target === key)
      chooseTarget(chatEndpointKey(remaining[remaining.length - 1] ?? globalChatContact));
  }
  async function deliver(message: DisplayMessage) {
    setMessages((previous) =>
      previous.map((item) => (item._id === message._id ? { ...item, delivery: 'sending' } : item)),
    );
    try {
      const result = await disFetch<{ message: ChatMessage }>('/api/dis/chat', {
        method: 'POST',
        body: JSON.stringify({
          sessionId: message.sessionId,
          endpoint: { kind: message.sender.kind, id: message.sender.id },
          recipient: { kind: message.recipient.kind, id: message.recipient.id },
          content: message.content,
          messageId: message.clientMessageId,
          announcement: message.announcement,
        }),
      });
      setMessages((previous) => mergeChatMessages(previous, [result.message]));
    } catch (error) {
      if (message.clientMessageId && confirmed.current.has(message.clientMessageId)) return;
      setMessages((previous) =>
        previous.map((item) => (item._id === message._id ? { ...item, delivery: 'failed' } : item)),
      );
      setError(
        error instanceof Error
          ? error.message
          : 'Správa nebola odoslaná. Môžete ju skúsiť odoslať znova.',
      );
    }
  }
  function send(event: React.FormEvent) {
    event.preventDefault();
    if (!recipient || !text.trim() || !profile) return;
    setError('');
    const clientMessageId = crypto.randomUUID();
    const message: DisplayMessage = {
      _id: `pending-${clientMessageId}`,
      clientMessageId,
      sessionId,
      sender: {
        kind: mode,
        id: endpointId,
        name:
          mode === 'station'
            ? getStationDisplayName(stationId)
            : driverTrain
              ? `${driverTrain.trainType} ${driverTrain.trainNumber}`
              : driverTrain === null
                ? profile.name
                : selfName || profile.name,
      },
      recipient,
      senderUserId: profile.userId,
      senderName: profile.name,
      senderRobloxUsername: profile.robloxUsername,
      senderRole: profile.role,
      ...(announcement && recipient.kind === 'session' ? { announcement } : {}),
      content: text.trim(),
      createdAt: new Date().toISOString(),
      delivery: 'sending',
    };
    follow.current = true;
    setMessages((previous) => mergeChatMessages(previous, [message]));
    setDrafts((previous) => ({ ...previous, [target]: '' }));
    playMessageSound('outgoing');
    void deliver(message);
  }

  return (
    <section
      className="session-chat comms-redesign"
      aria-label={t('Komunikácia medzi stanicami a rušňovodičmi')}
    >
      <div className="authoring-caption">
        <span>{totalUnread > 0 ? t(' ({0} nových)', totalUnread) : ''}</span>
        <span role="status">{connected ? t('Pripojené naživo') : t('Pripájam…')}</span>
        <span>
          {mode === 'station'
            ? stationId
              ? getStationDisplayName(stationId)
              : t('Vyberte stanicu')
            : t('Rušňovodič: {0}', profile?.name)}
        </span>
        <button
          className="aero-btn"
          title={t('Stlmiť komunikáciu')}
          aria-pressed={!!allMuted}
          onClick={() => setMute(muteOwner, sessionId, '*', allMuted ? '' : 'session')}
        >
          {allMuted ? '🔇' : '🔊'}
        </button>
        <RadioTerminalControls terminal={terminal} connected={connected} />
      </div>
      {activeCall && (!expanded || chatEndpointKey(activeCall) !== target) && (
        <button
          type="button"
          className="aero-btn session-chat-active-call"
          onClick={() => {
            openConversation(activeCall);
          }}
        >
          <AeroIcon name="phone" /> {t('Hovor: {0}', activeCall.name)}
        </button>
      )}
      <div className="session-chat-workspace" hidden={!expanded}>
        <div className="session-chat-conversations">
          <ContactDirectory
            contacts={contacts}
            target={target}
            unread={unread}
            incomingCallKey={incomingCallKey}
            onSelect={openConversation}
            headerAction={
              <EmergencyAudio
                socket={voiceSocket}
                enabled={terminal.isOwner && connected}
                terminal={terminal.state}
                terminalRef={terminal.current}
              />
            }
          />
          <div className="session-chat-toolbar">
            {!connected && (
              <button
                type="button"
                className="aero-btn"
                onClick={() => {
                  clearDisToken();
                  setError('');
                  connection.current?.disconnect().connect();
                }}
              >
                <AeroIcon name="refresh" /> {t('Znova pripojiť')}
              </button>
            )}
          </div>
          <ConversationTabs
            contacts={tabs.map(
              (tab) =>
                contacts.find((contact) => chatEndpointKey(contact) === chatEndpointKey(tab)) ??
                tab,
            )}
            target={target}
            unread={unread}
            activeCallKey={activeCall ? chatEndpointKey(activeCall) : undefined}
            incomingCallKey={incomingCallKey}
            onSelect={chooseTarget}
            onClose={closeTab}
            onMove={(from, to) =>
              setTabs((previous) => reorderConversationTabs(previous, from, to))
            }
          />
          <ConversationHeading
            name={
              recipient?.kind === 'session'
                ? t('Celá relácia')
                : recipient
                  ? contactTitle(recipient)
                  : t('Rozhovory')
            }
            detail={recipient && (contactEmployee(recipient) || recipient.robloxUsername)}
          />
          <div
            className="session-chat-voice"
            hidden={!!activeCall && chatEndpointKey(activeCall) !== target}
          >
            <select
              className="aero-select"
              aria-label={t('Zvuk konverzácie')}
              value={muted}
              onChange={(e) => setMute(muteOwner, sessionId, target, e.target.value)}
            >
              <option value="">{t('Zvuk')}</option>
              <option value="15">🔇 15 min</option>
              <option value="60">🔇 1 h</option>
              <option value="session">🔇 {t('Do konca relácie')}</option>
              <option value="always">🔇 {t('Natrvalo')}</option>
            </select>
            <VoiceCall
              ownerId={muteOwner}
              sessionId={sessionId}
              socket={voiceSocket}
              recipient={recipient}
              connected={connected}
              terminalRef={terminal.current}
              enabled={
                terminal.isOwner && !terminal.state.emergencies.some((call) => call.outgoing)
              }
              mode={mode}
              onCallChange={onCallChange}
            />
          </div>
          <ActionFeedback message={t(error)} error />
          {!endpointId && <p>{t('Pre staničnú komunikáciu najprv vyberte stanicu.')}</p>}
          <div
            className="session-chat-log"
            ref={view}
            role="log"
            aria-live="polite"
            aria-label={t('Správy vo vybranom rozhovore')}
            onScroll={() => {
              if (view.current)
                follow.current =
                  view.current.scrollHeight - view.current.scrollTop - view.current.clientHeight <
                  60;
            }}
          >
            {!recipient ? (
              <p>{t('Vyberte príjemcu. Správy sú oddelené podľa relácie a rozhovoru.')}</p>
            ) : !conversation.length ? (
              <p className="comms-empty">
                {t('Zatiaľ žiadne správy. Napíšte prvú správu pre')}{' '}
                {recipient.kind === 'session' ? t('Celá relácia') : recipient.name}.
              </p>
            ) : (
              conversation.map((message) => (
                <ChatMessageView
                  key={message._id}
                  message={
                    message.edd && acknowledgements[message.edd.id] && !message.edd.acknowledgedAt
                      ? {
                          ...message,
                          edd: {
                            ...message.edd,
                            acknowledgedAt: acknowledgements[message.edd.id],
                            acknowledgedBy: profile?.name,
                          },
                        }
                      : message
                  }
                  actionsVisible={
                    !message._id.startsWith('pending-') &&
                    message.delivery !== 'failed' &&
                    message._id === conversation.at(-1)?._id
                  }
                  onRetry={() => {
                    if (message.edd && message.clientMessageId && onRetryPreset)
                      void onRetryPreset(message.clientMessageId);
                    else void deliver(message);
                  }}
                  own={message.senderUserId === profile?.userId}
                  stationId={mode === 'station' ? stationId : undefined}
                  onAcknowledge={(id) => void acknowledge(id)}
                  onEddReply={(reply) => void replyToMessage(reply)}
                  offerAnswered={messages.some(
                    (reply) =>
                      reply.delivery !== 'failed' &&
                      reply.edd?.replyToId === message.edd?.id &&
                      ['accept', 'wait', 'cancel'].includes(reply.edd?.kind || ''),
                  )}
                />
              ))
            )}
          </div>
          <CommunicationsComposer>
            {operatingMessages}
            <form className="comms-write" onSubmit={send}>
              {profile &&
                canPublishAnnouncements(profile.role) &&
                recipient?.kind === 'session' && (
                  <select
                    aria-label={t('Druh oznamu')}
                    className="aero-select"
                    value={announcement}
                    onChange={(e) => setAnnouncement(e.target.value as typeof announcement)}
                  >
                    <option value="">{t('Bežná správa')}</option>
                    <option value="info">{t('Oznam')}</option>
                    <option value="warning">{t('Upozornenie')}</option>
                    <option value="alarm">{t('Poplach')}</option>
                  </select>
                )}
              <input
                className="aero-input min-w-0 flex-1"
                aria-label={t('Text správy')}
                placeholder={t('Napíšte správu…')}
                required
                maxLength={1000}
                disabled={!recipient}
                value={text}
                onChange={(event) => {
                  const value = event.target.value;
                  setDrafts((previous) => ({ ...previous, [target]: value }));
                }}
              />
              <button className="aero-btn" disabled={!recipient || !text.trim() || !endpointId}>
                <AeroIcon name="send" /> {t('Odoslať')}{' '}
              </button>
            </form>
          </CommunicationsComposer>
        </div>
      </div>
    </section>
  );
}
