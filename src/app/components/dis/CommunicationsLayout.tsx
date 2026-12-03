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
  onSelect,
}: {
  contacts: ChatContact[];
  target: string;
  unread: Record<string, number>;
  onSelect: (contact: ChatContact) => void;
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
    <details
      className="comms-directory"
      style={{ '--comms-contacts-height': height + 'px' } as CSSProperties}
      open={open}
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary>
        <AeroIcon name="staff" /> {t('Kontakty')}{' '}
        <span>{contacts.filter((c) => c.kind !== 'session').length}</span>
      </summary>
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
                      className="session-chat-contact"
                      aria-pressed={key === target}
                      onClick={() => {
                        onSelect(contact);
                        setOpen(false);
                        setQuery('');
                      }}
                    >
                      <AeroIcon name={group.icon} />
                      <span>
                        {contact.kind === 'driver' && contact.operatorName
                          ? contact.operatorName
                          : contact.name}
                        {contact.trainNumber && (
                          <b className="comms-train-number">{contact.trainNumber}</b>
                        )}
                        {(location ||
                          (contact.operatorName && contact.kind === 'station') ||
                          !!contact.trainsHere?.length) && (
                          <small>
                            {[
                              contact.kind === 'station' ? contact.operatorName : location,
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
    </details>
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
