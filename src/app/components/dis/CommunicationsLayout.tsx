'use client';

import { AeroIcon } from '@/app/components/ui/AeroIcon';
import { chatEndpointKey, type ChatContact } from '@/lib/dis/chat';
import { useTranslation } from '@/lib/i18n/client';
import { useRef, useState, type CSSProperties, type ReactNode } from 'react';
import './communications.css';

export function ConversationHeading({
  name,
  actions,
  detail,
}: {
  name: string;
  actions?: ReactNode;
  detail?: string;
}) {
  return (
    <header className="comms-heading">
      <div className="comms-heading-name">
        <strong>{name}</strong>
        {detail && <span>{detail}</span>}
      </div>
      {actions && <div className="comms-heading-actions">{actions}</div>}
    </header>
  );
}

export function ContactDirectory({
  contacts,
  target,
  unread,
  incomingCallKey,
  onSelect,
  headerAction,
}: {
  contacts: ChatContact[];
  target: string;
  unread: Record<string, number>;
  incomingCallKey?: string;
  onSelect: (contact: ChatContact) => void;
  headerAction?: ReactNode;
}) {
  const t = useTranslation();
  const [height, splitter] = useCommsHeight('contacts', 132, 1);
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const search = query.trim().toLocaleLowerCase();
  const visible = contacts.filter((contact) =>
    [
      contact.name,
      contact.robloxUsername,
      contact.operatorName,
      contact.trainNumber,
      ...(contact.trainsHere || []).flatMap((train) => [train.name, train.trainNumber]),
    ].some((name) => name?.toLocaleLowerCase().includes(search)),
  );
  const groups = [
    {
      label: 'Stanice a výpravcovia',
      icon: 'station',
      matches: (c: ChatContact) => c.kind === 'station',
    },
    {
      label: 'Rušňovodiči',
      icon: 'train',
      matches: (c: ChatContact) => c.kind === 'driver' && (!c.role || c.role.startsWith('driver')),
    },
    {
      label: 'Ostatný personál',
      icon: 'staff',
      matches: (c: ChatContact) => c.kind === 'driver' && !!c.role && !c.role.startsWith('driver'),
    },
  ] as const;
  return (
    <div
      className="comms-directory"
      style={{ '--comms-contacts-height': height + 'px' } as CSSProperties}
    >
      <div className="comms-directory-header">
        <button
          type="button"
          className="comms-directory-toggle"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          <span className="comms-directory-caret" aria-hidden="true" />
          <AeroIcon name="staff" /> {t('Kontakty')}
          <span className="comms-directory-count">
            {contacts.filter((contact) => contact.kind !== 'session').length}
          </span>
        </button>
        {headerAction}
      </div>
      {open && (
        <>
          <div className="comms-directory-body">
            <input
              className="aero-input"
              aria-label={t('Vyhľadať kontakt')}
              placeholder={t('Vyhľadať kontakt')}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
            <div className="session-chat-contacts">
              {groups.map((group) => {
                const members = visible.filter(group.matches);
                if (!members.length) return null;
                return (
                  <section key={group.label} className="session-chat-contact-group">
                    <strong>{t(group.label)}</strong>
                    {members.map((contact) => {
                      const key = chatEndpointKey(contact);
                      const location = contact.location?.stationName;
                      return (
                        <button
                          key={key}
                          type="button"
                          className={`session-chat-contact${unread[key] || incomingCallKey === key ? ' has-notification' : ''}`}
                          aria-pressed={key === target}
                          onClick={() => {
                            onSelect(contact);
                            setOpen(false);
                            setQuery('');
                          }}
                        >
                          <AeroIcon name={group.icon} />
                          <span>
                            {contactTitle(contact)}
                            {(location ||
                              contactEmployee(contact) ||
                              !!contact.trainsHere?.length) && (
                              <small>
                                {[
                                  contactEmployee(contact),
                                  location,
                                  contact.location?.trackLabel,
                                  ...(contact.trainsHere || []).map(
                                    (train) => train.trainNumber + ' · ' + train.name,
                                  ),
                                ]
                                  .filter(Boolean)
                                  .join(' · ')}
                              </small>
                            )}
                          </span>
                          {incomingCallKey === key && (
                            <span
                              title={t('Prichádzajúci hovor')}
                              aria-label={t('Prichádzajúci hovor')}
                            >
                              <AeroIcon name="phone" />
                            </span>
                          )}
                          {!!unread[key] && <strong className="comms-unread">{unread[key]}</strong>}
                        </button>
                      );
                    })}
                  </section>
                );
              })}
              {!visible.some((c) => c.kind !== 'session') && (
                <p className="session-chat-empty">{t('Žiadne kontakty')}</p>
              )}
            </div>
          </div>
          <div {...splitter} aria-label={t('Zmeniť veľkosť panela {0}', t('Kontakty'))} />
        </>
      )}
    </div>
  );
}

function useCommsHeight(id: string, initial: number, direction: 1 | -1) {
  const key = 'dis-comms-height:' + id;
  const [height, setHeight] = useState(() => {
    try {
      return Math.max(70, Math.min(420, Number(localStorage.getItem(key)) || initial));
    } catch {
      return initial;
    }
  });
  const drag = useRef<{ y: number; height: number } | null>(null);
  const size = useRef(height);
  function resize(value: number) {
    size.current = Math.max(70, Math.min(420, value));
    setHeight(size.current);
  }
  function persist() {
    try {
      localStorage.setItem(key, String(size.current));
    } catch {}
  }
  return [
    height,
    {
      className: 'comms-splitter',
      role: 'separator',
      tabIndex: 0,
      'aria-orientation': 'horizontal' as const,
      'aria-valuemin': 70,
      'aria-valuemax': 420,
      'aria-valuenow': height,
      onPointerDown(event: React.PointerEvent<HTMLDivElement>) {
        if (event.button !== 0) return;
        event.currentTarget.focus();
        drag.current = { y: event.clientY, height: size.current };
        event.currentTarget.setPointerCapture(event.pointerId);
      },
      onPointerMove(event: React.PointerEvent<HTMLDivElement>) {
        if (drag.current)
          resize(drag.current.height + direction * (event.clientY - drag.current.y));
      },
      onLostPointerCapture() {
        drag.current = null;
        persist();
      },
      onKeyDown(event: React.KeyboardEvent<HTMLDivElement>) {
        if (!['ArrowUp', 'ArrowDown'].includes(event.key)) return;
        event.preventDefault();
        resize(size.current + direction * (event.key === 'ArrowDown' ? 16 : -16));
        persist();
      },
    },
  ] as const;
}

export function CommunicationsComposer({ children }: { children: ReactNode }) {
  const t = useTranslation();
  const [height, splitter] = useCommsHeight('composer', 215, -1);
  return (
    <div
      className="session-chat-composer"
      style={{ '--comms-composer-height': height + 'px' } as CSSProperties}
    >
      <div {...splitter} aria-label={t('Zmeniť veľkosť panela {0}', t('Dopravné správy'))} />
      {children}
    </div>
  );
}

export function contactTitle(contact: ChatContact) {
  return contact.kind === 'driver' ? contact.trainNumber || contact.name : contact.name;
}

export function contactEmployee(contact: ChatContact) {
  return contact.kind === 'station'
    ? contact.operatorName
    : contact.kind === 'driver' && contact.trainNumber
      ? contact.operatorName || contact.robloxUsername
      : undefined;
}

export function ConversationTabs({
  contacts,
  target,
  unread = {},
  activeCallKey,
  incomingCallKey,
  onSelect,
  onClose,
  onMove,
}: {
  contacts: ChatContact[];
  target: string;
  unread?: Record<string, number>;
  activeCallKey?: string;
  incomingCallKey?: string;
  onSelect: (key: string) => void;
  onClose: (key: string) => void;
  onMove: (from: string, to: string) => void;
}) {
  const t = useTranslation();
  const [height, splitter] = useCommsHeight('tabs', 96, 1);
  const dragging = useRef<string | null>(null);
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  const groups = [
    { kind: 'session', label: 'Celá relácia' },
    { kind: 'station', label: 'Stanice' },
    { kind: 'driver', label: 'Rušňovodiči' },
  ] as const;
  return (
    <>
      <div
        className="session-chat-tabs"
        style={{ height, maxHeight: '35vh', scrollbarWidth: 'none', flexShrink: 0 }}
        aria-label={t('Rozhovory')}
      >
        {groups.map(({ kind, label }) => {
          const members = contacts.filter((contact) => contact.kind === kind);
          if (!members.length) return null;
          return (
            <section
              className={'comms-tab-group' + (kind === 'session' ? ' comms-tab-group-session' : '')}
              key={kind}
              aria-label={t(label)}
            >
              {kind !== 'session' && <small className="comms-tab-label">{t(label)}</small>}
              <div className="comms-tab-items">
                {members.map((contact, index) => {
                  const key = chatEndpointKey(contact);
                  const name = kind === 'session' ? t(label) : contactTitle(contact);
                  const employee = contactEmployee(contact);
                  return (
                    <div
                      key={key}
                      className={[
                        'session-chat-tab',
                        (unread[key] || incomingCallKey === key) && 'has-notification',
                        key === target && 'is-selected',
                        dropTarget === key && 'is-drop-target',
                      ]
                        .filter(Boolean)
                        .join(' ')}
                      draggable={kind !== 'session'}
                      onDragStart={(event) => {
                        dragging.current = key;
                        event.dataTransfer.setData('text/plain', key);
                        event.dataTransfer.effectAllowed = 'move';
                      }}
                      onDragOver={(event) => {
                        if (!dragging.current?.startsWith(kind + ':') || dragging.current === key)
                          return;
                        event.preventDefault();
                        event.dataTransfer.dropEffect = 'move';
                        if (dropTarget !== key) setDropTarget(key);
                      }}
                      onDrop={(event) => {
                        event.preventDefault();
                        if (dragging.current) onMove(dragging.current, key);
                        dragging.current = null;
                        setDropTarget(null);
                      }}
                      onDragEnd={() => {
                        dragging.current = null;
                        setDropTarget(null);
                      }}
                      onContextMenu={
                        kind === 'session'
                          ? undefined
                          : (event) => {
                              event.preventDefault();
                              onClose(key);
                            }
                      }
                    >
                      <button
                        type="button"
                        aria-pressed={key === target}
                        title={
                          contact.robloxUsername ? t('Roblox: {0}', contact.robloxUsername) : name
                        }
                        onClick={() => onSelect(key)}
                        onKeyDown={(event) => {
                          if (kind === 'session' || !event.altKey) return;
                          const step =
                            event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : 0;
                          const destination = members[index + step];
                          if (step && destination) {
                            event.preventDefault();
                            onMove(key, chatEndpointKey(destination));
                          }
                        }}
                      >
                        <AeroIcon
                          name={
                            kind === 'driver' ? 'train' : kind === 'station' ? 'station' : 'staff'
                          }
                        />
                        <span className="comms-tab-title">
                          <strong>{name}</strong>
                          {employee && <small>{employee}</small>}
                        </span>
                        {unread[key] ? <span className="comms-unread">{unread[key]}</span> : null}
                        {incomingCallKey === key ? (
                          <span
                            title={t('Prichádzajúci hovor')}
                            aria-label={t('Prichádzajúci hovor')}
                          >
                            <AeroIcon name="phone" />
                          </span>
                        ) : activeCallKey === key ? (
                          ' •'
                        ) : (
                          ''
                        )}
                      </button>
                      {kind !== 'session' && (
                        <button
                          type="button"
                          className="session-chat-tab-close"
                          aria-label={t('Zavrieť rozhovor {0}', name)}
                          title={t('Zavrieť rozhovor')}
                          onClick={() => onClose(key)}
                        >
                          <span aria-hidden="true">×</span>
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>
          );
        })}
      </div>
      <div {...splitter} aria-label={t('Zmeniť veľkosť panela {0}', t('Rozhovory'))} />
    </>
  );
}

export function reorderConversationTabs(tabs: ChatContact[], from: string, to: string) {
  const source = tabs.findIndex((tab) => chatEndpointKey(tab) === from);
  const destination = tabs.findIndex((tab) => chatEndpointKey(tab) === to);
  if (
    source < 0 ||
    destination < 0 ||
    source === destination ||
    tabs[source].kind === 'session' ||
    tabs[source].kind !== tabs[destination].kind
  )
    return tabs;
  const ordered = [...tabs];
  ordered.splice(source, 1);
  ordered.splice(destination, 0, tabs[source]);
  return ordered;
}
