'use client';

import { AeroIcon } from '@/app/components/ui/AeroIcon';
import { chatEndpointKey, type ChatContact } from '@/lib/dis/chat';
import { useTranslation } from '@/lib/i18n/client';
import { useState, type ReactNode } from 'react';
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
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const search = query.trim().toLocaleLowerCase();
  const visible = contacts.filter((contact) =>
    [contact.name, contact.robloxUsername].some((name) =>
      name?.toLocaleLowerCase().includes(search),
    ),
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
                        {contact.name}
                        {(location || contact.robloxUsername) && (
                          <small>
                            {[location, contact.location?.trackLabel, contact.robloxUsername]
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
    </details>
  );
}
