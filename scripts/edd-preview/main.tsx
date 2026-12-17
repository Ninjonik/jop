import type { DisplayMessage } from '@/app/components/dis/ChatMessageView';
import { ChatMessageView } from '@/app/components/dis/ChatMessageView';
import { ChatMuteButton } from '@/app/components/dis/ChatMuteButton';
import {
  CommunicationsComposer,
  ContactDirectory,
  ConversationHeading,
  ConversationTabs,
  contactEmployee,
  contactTitle,
  reorderConversationTabs,
} from '@/app/components/dis/CommunicationsLayout';
import { DisClockOffsetButton } from '@/app/components/dis/DisClock';
import { DisModuleButtons } from '@/app/components/dis/DisModuleButtons';
import { EddMessageComposer } from '@/app/components/dis/EddMessageComposer';
import { EddTableView } from '@/app/components/dis/EddTableView';
import { EmergencyAudio } from '@/app/components/dis/EmergencyAudio';
import { GvdDialog } from '@/app/components/dis/GvdDialog';
import { ModuleArrowNavigation } from '@/app/components/dis/ModuleArrowNavigation';
import { SettingsView } from '@/app/components/dis/SettingsView';
import { TpvFullView } from '@/app/components/dis/TpvFullView';
import { TrainWorkspace } from '@/app/components/dis/TrainWorkspace';
import { useWorkplaceInbox } from '@/app/components/dis/WorkplaceInbox';
import { ResizablePanel } from '@/app/components/ui/ResizablePanel';
import '@/app/globals.css';
import { useDisAuth } from '@/lib/dis/auth-context';
import {
  chatEndpointKey,
  globalChatContact,
  mergeChatMessages,
  type ChatContact,
  type ChatMessage,
} from '@/lib/dis/chat';
import type { EddEntry, EddReply } from '@/lib/dis/edd';
import { emptyRadioTerminal } from '@/lib/dis/radio';
import { useEddOutbox } from '@/lib/dis/use-edd-outbox';
import { I18nProvider, setLocale, useTranslation } from '@/lib/i18n/client';
import { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import {
  advancePreviewClock,
  disFetch,
  previewBlockWorking,
  previewChatHistory,
  previewEarlyArrival,
  previewOverlap,
  previewPlainMessage,
  previewWaiting,
  simulateFailure,
} from './api';
import { setStation } from './auth';
import { ConnectingDemo } from './connecting-demo';
import './preview.css';
function Preview() {
  const { profile } = useDisAuth();
  const outbox = useEddOutbox(profile);
  const [selectedEntry, setSelectedEntry] = useState<EddEntry>();
  const [demo, setDemo] = useState(new URLSearchParams(location.search).has('tracks'));
  const [soundSettings, setSoundSettings] = useState(false);
  const [admin, setAdmin] = useState(true);
  const [view, setView] = useState<'edd' | 'tpv'>(
    new URLSearchParams(location.search).has('alerts') ? 'tpv' : 'edd',
  );
  const [stationId, select] = useState('kolarovo');
  const [multiple, setMultiple] = useState(true);
  const inbox = useWorkplaceInbox(
    'edd-preview',
    stationId,
    'preview',
    multiple ? ['kolarovo', 'vesele'] : [stationId],
    view === 'edd',
  );
  const [target, setTarget] = useState('vesele');
  const [reply, setReply] = useState<EddReply>();
  return (
    <BrowserRouter>
      <I18nProvider>
        <ModuleArrowNavigation tabs={['edd', 'tpv'] as const} active={view} onSelect={setView} />
        <TrainWorkspace sessionId="edd-preview" stationId={stationId} writable active>
          <div
            className="dis-portal"
            style={{ height: '100vh', display: 'flex', flexDirection: 'column' }}
          >
            <div className="edd-toolbar">
              <button className="aero-btn" onClick={() => setDemo(true)}>
                Nadeždovo ↔ Solinky · 91 / 92
              </button>
              {demo && (
                <GvdDialog title="Spojovacie koľaje bez TZZ" onClose={() => setDemo(false)}>
                  <ConnectingDemo />
                </GvdDialog>
              )}
              {soundSettings && (
                <GvdDialog title="Nastavenia zvuku" onClose={() => setSoundSettings(false)}>
                  <SettingsView />
                </GvdDialog>
              )}
              <button className="aero-btn" onClick={() => setSoundSettings(true)}>
                Nastavenia zvuku
              </button>
              <select
                aria-label="Test: zabezpečenie"
                className="aero-select"
                defaultValue="rpb"
                onChange={(e) => previewBlockWorking(e.target.value as 'rpb' | 'ah' | 'telephone')}
              >
                <option value="rpb">Test: RPB</option>
                <option value="ah">Test: AH</option>
                <option value="telephone">Test: telefón</option>
              </select>
              <strong>EDD · UKÁŽKOVÉ ÚDAJE / SAMPLE DATA</strong>
              <span>Bez pripojenia k hre / No game connection</span>
              <label>
                <input
                  type="checkbox"
                  checked={admin}
                  onChange={(e) => setAdmin(e.target.checked)}
                />
                Administrator
              </label>
              <DisClockOffsetButton sessionId="edd-preview" canManage={admin} />
              <nav className="menubar">
                <DisModuleButtons<'edd' | 'tpv'>
                  tabs={[{ id: 'edd', title: 'Dopravný denník', icon: 'table' }]}
                  general={false}
                  activeTab={view}
                  hasPlace
                  toolOpen={false}
                  onSelect={setView}
                  journalAlerts={inbox.count}
                />
              </nav>
              <button className="aero-btn" onClick={previewOverlap}>
                Test: prekrytie vlakov
              </button>
              <button className="aero-btn" onClick={() => setView('tpv')}>
                TPV
              </button>
              <label>
                <input
                  type="checkbox"
                  checked={multiple}
                  onChange={(e) => {
                    setMultiple(e.target.checked);
                    setReply(undefined);
                    if (!e.target.checked) {
                      select('kolarovo');
                      setStation('kolarovo');
                      setTarget('vesele');
                    }
                  }}
                />{' '}
                Prevzaté obe stanice / Own both stations
              </label>
              <select
                aria-label="Preview station"
                className="aero-select"
                value={stationId}
                onChange={(e) => {
                  setStation(e.target.value);
                  select(e.target.value);
                  setReply(undefined);
                  setTarget(e.target.value === 'kolarovo' ? 'vesele' : 'kolarovo');
                }}
              >
                <option value="kolarovo">Kolárovo — Novák</option>
                {multiple && <option value="vesele">Veselé — Kováč</option>}
              </select>
              <button className="aero-btn" onClick={() => setLocale('sk')}>
                Slovensky
              </button>
              <button className="aero-btn" onClick={() => setLocale('en')}>
                English
              </button>
              <button
                className="aero-btn"
                onClick={() => document.documentElement.classList.toggle('dark')}
              >
                Svetlá / tmavá
              </button>
              <button className="aero-btn" onClick={advancePreviewClock}>
                Test: +1 min
              </button>
              <button className="aero-btn" onClick={previewEarlyArrival}>
                Test: skorý príchod
              </button>
              <button className="aero-btn" onClick={previewWaiting}>
                Test: automatický pobyt
              </button>
              <button className="aero-btn" onClick={simulateFailure}>
                Test: ďalšie uloženie zlyhá
              </button>
            </div>
            <div className="edd-preview-layout">
              <div className="dis-workspace-left">
                <div
                  className="edd-preview-workspace"
                  style={{ display: view === 'edd' ? '' : 'none' }}
                >
                  <EddTableView
                    sessionId="edd-preview"
                    stationId={stationId}
                    workplace={multiple ? ['kolarovo', 'vesele'] : [stationId]}
                    placeId="113144512557419"
                    active={view === 'edd'}
                    onSelectEntry={setSelectedEntry}
                  />
                </div>
                <div
                  className="tpv-preview-split"
                  style={{ display: view === 'tpv' ? undefined : 'none' }}
                >
                  <TpvFullView
                    sessionId="edd-preview"
                    stationId={stationId}
                    placeId="113144512557419"
                    active={view === 'tpv'}
                  />
                </div>
              </div>
              <ResizablePanel
                id="edd-preview-communication"
                title="Komunikácia"
                edge="right"
                defaultSize={340}
                responsive
              >
                <PreviewChat
                  key={stationId}
                  stationId={stationId}
                  target={target}
                  onTarget={setTarget}
                  outgoing={outbox.messages}
                  onRetry={outbox.retry}
                  onConfirm={outbox.confirm}
                  operatingMessages={
                    <EddMessageComposer
                      key={stationId}
                      sessionId="edd-preview"
                      stationId={stationId}
                      reply={reply}
                      onSend={outbox.send}
                      selected={selectedEntry?.stationId === stationId ? selectedEntry : undefined}
                      onOpenChat={setTarget}
                    />
                  }
                  onReply={setReply}
                />
              </ResizablePanel>
            </div>
          </div>
        </TrainWorkspace>
      </I18nProvider>
    </BrowserRouter>
  );
}
function PreviewChat({
  stationId,
  target,
  onReply,
  onTarget,
  outgoing,
  onRetry,
  onConfirm,
  operatingMessages,
}: {
  operatingMessages?: import('react').ReactNode;
  stationId: string;
  target: string;
  onTarget: (target: string) => void;
  onReply: (reply: EddReply) => void;
  outgoing: DisplayMessage[];
  onRetry: (id: string) => Promise<boolean>;
  onConfirm: (message: ChatMessage) => void;
}) {
  const t = useTranslation();
  const [, refresh] = useState(0);
  const [text, setText] = useState('');
  useEffect(() => {
    const timer = setInterval(() => refresh((n) => n + 1), 500);
    return () => clearInterval(timer);
  }, []);
  const terminal = useRef(emptyRadioTerminal);
  const sampleContacts: ChatContact[] = [
    {
      kind: 'station',
      id: stationId === 'vesele' ? 'kolarovo' : 'vesele',
      name: stationId === 'vesele' ? 'Kolárovo' : 'Veselé',
      operatorName: stationId === 'vesele' ? 'Novák' : 'Kováč',
      trainsHere: [{ name: 'R. Kováč', trainNumber: '5849' }],
    },
    { kind: 'station', id: 'lubina', name: 'Lubina' },
    {
      kind: 'driver',
      id: 'sample-driver',
      name: 'R. Kováč',
      robloxUsername: 'Kovac',
      location: { stationName: 'Veselé', trackLabel: '2' },
      trainNumber: '5849',
      operatorName: 'R. Kováč',
    },
  ];
  const [openTabs, setOpenTabs] = useState([globalChatContact, ...sampleContacts]);
  const tabs = openTabs.map(
    (tab) => sampleContacts.find((contact) => contact.id === tab.id) ?? tab,
  );
  const selectContact = (contact: ChatContact) => {
    setOpenTabs((previous) =>
      previous.some((item) => item.id === contact.id) ? previous : [...previous, contact],
    );
    onTarget(contact.id);
  };
  const activeContact =
    sampleContacts.find((c) => c.id === target) ||
    (target === globalChatContact.id ? globalChatContact : sampleContacts[0]);
  const saved = previewChatHistory(stationId, target);
  useEffect(() => {
    for (const message of saved) onConfirm(message);
  }, [saved, onConfirm]);
  const messages = mergeChatMessages<DisplayMessage>(
    outgoing.filter(
      (message) => message.sender.id === stationId && message.recipient.id === target,
    ),
    saved,
  ).filter((message) => !message.edd?.expectedDepartureReply && !message.edd?.eddOnly);
  return (
    <aside className="edd-preview-chat comms-redesign">
      <ContactDirectory
        contacts={sampleContacts}
        target={chatEndpointKey(activeContact)}
        unread={{}}
        onSelect={selectContact}
        headerAction={
          <EmergencyAudio
            socket={null}
            enabled={false}
            terminal={emptyRadioTerminal}
            terminalRef={terminal}
          />
        }
      />
      <ConversationTabs
        contacts={tabs}
        target={chatEndpointKey(activeContact)}
        onSelect={(key) => {
          const contact = tabs.find((item) => chatEndpointKey(item) === key);
          if (contact) selectContact(contact);
        }}
        onClose={(key) => {
          const remaining = tabs.filter((tab) => chatEndpointKey(tab) !== key);
          setOpenTabs(remaining);
          if (key === chatEndpointKey(activeContact)) onTarget(remaining.at(-1)?.id || '');
        }}
        onMove={(from, to) => setOpenTabs(reorderConversationTabs(tabs, from, to))}
      />
      <ConversationHeading
        name={activeContact.kind === 'session' ? t('Celá relácia') : contactTitle(activeContact)}
        detail={contactEmployee(activeContact)}
      />
      <div className="session-chat-voice">
        <ChatMuteButton
          owner="preview"
          sessionId="edd-preview"
          target={chatEndpointKey(activeContact)}
        />
      </div>
      <div className="session-chat-log" role="log" aria-label={t('Správy vo vybranom rozhovore')}>
        {!messages.length && <p className="comms-empty">{t('Zatiaľ žiadne správy.')}</p>}
        {messages.map((message) => (
          <ChatMessageView
            key={message._id}
            message={message}
            own={message.sender.id === stationId}
            onRetry={() => void onRetry(message.clientMessageId!)}
            actionsVisible={message._id === messages.at(-1)?._id}
            stationId={stationId}
            onEddReply={onReply}
            offerAnswered={messages.some(
              (reply) =>
                reply.edd?.replyToId === message.edd?.id &&
                ['accept', 'wait', 'cancel'].includes(reply.edd?.kind || ''),
            )}
            onAcknowledge={(id) =>
              void disFetch('/api/dis/edd', {
                method: 'POST',
                body: JSON.stringify({
                  sessionId: 'edd-preview',
                  stationId,
                  command: 'receive',
                  id,
                  acknowledge: true,
                }),
              }).then(() => refresh((n) => n + 1))
            }
          />
        ))}
      </div>
      <CommunicationsComposer>
        {operatingMessages}
        <form
          className="comms-write"
          onSubmit={(e) => {
            e.preventDefault();
            previewPlainMessage(stationId, target, text);
            setText('');
            refresh((n) => n + 1);
          }}
        >
          <input
            className="aero-input"
            aria-label={t('Text správy')}
            required
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder={t('Napíšte správu…')}
          />
          <button className="aero-btn">{t('Odoslať správu')}</button>
        </form>
      </CommunicationsComposer>
    </aside>
  );
}
createRoot(document.getElementById('root')!).render(<Preview />);
