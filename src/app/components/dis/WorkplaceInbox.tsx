'use client';
import { chatEndpointKey, type ChatMessage } from '@/lib/dis/chat';
import { useDisResource } from '@/lib/dis/use-dis-resource';
import { useTranslation } from '@/lib/i18n/client';
import { getStationDisplayName } from '@/lib/station/display-name';
import { useEffect, useState } from 'react';
import { isMuted } from './chat-mute';
import type { EddSnapshot } from './EddWorkstation';
import { playDepartureOfferSound, playOnce } from './message-sounds';

type Inbox = EddSnapshot & {
  inbox?: Pick<ChatMessage, 'recipient' | 'sender' | '_id' | 'createdAt'>[];
};
export function WorkplaceInbox({
  sessionId,
  stationId,
  userId,
  ids,
  sender,
  manual,
  select,
  journalOpen,
  open,
}: {
  sessionId: string;
  stationId: string;
  userId: string;
  ids: string[];
  sender: string;
  manual: boolean;
  select: (id: string) => void;
  journalOpen: boolean;
  open: () => void;
}) {
  const t = useTranslation();
  const multi = ids.length > 1;
  const { value } = useDisResource<Inbox>(
    '/api/dis/edd?' +
      new URLSearchParams({ sessionId, stationId, ...(multi ? { workplace: '1' } : {}) }),
    { records: [], messages: [], contacts: [] },
    6000,
  );
  const [since] = useState(() => new Date().toISOString());
  const [seen, mark] = useState<Record<string, string>>({});
  const waiting = (value.inbox || []).filter(
    (m) =>
      m.recipient.id !== sender &&
      ids.includes(m.recipient.id) &&
      m.createdAt > (seen[m.recipient.id] || since),
  );
  const latest = value.inbox?.find((m) => m.recipient.id === sender)?.createdAt;
  useEffect(() => {
    if (!latest || latest <= since) return;
    const frame = requestAnimationFrame(() =>
      mark((prev) => (prev[sender] === latest ? prev : { ...prev, [sender]: latest })),
    );
    return () => cancelAnimationFrame(frame);
  }, [sender, latest, since]);
  const replies = new Set(
    value.messages.filter((m) => m.expectedDepartureReply).map((m) => m.replyToId),
  );
  const offers = value.messages.filter(
    (m) => m.kind === 'expected' && ids.includes(m.toStation) && !replies.has(m.id),
  );
  const actual = value.records.flatMap((r) => {
    const d = r.incomingDeparture;
    if (
      !d?.at ||
      d.userId === userId ||
      !ids.includes(r.stationId) ||
      r.actualArrival ||
      r.actualDeparture
    )
      return [];
    const key = JSON.stringify(['edd-actual', userId, sessionId, r.stationId, d.id]);
    try {
      if (localStorage.getItem(key)) return [];
    } catch {}
    return [key];
  });
  const first = offers.at(-1)?.id,
    departure = actual[0];
  useEffect(() => {
    if (!journalOpen) {
      if (first) playDepartureOfferSound(first);
      else if (departure) playDepartureOfferSound(departure, 'actualDeparture');
    }
  }, [first, departure, journalOpen]);
  useEffect(() => {
    for (const m of waiting)
      if (!isMuted(userId, sessionId, chatEndpointKey(m.sender))) playOnce(m._id, 'incoming');
  }, [waiting, userId, sessionId]);
  const count = offers.length + actual.length;
  if (!multi && (!count || journalOpen)) return null;
  return (
    <div className="ribbon-bar flex-wrap">
      {multi && (
        <select
          className="aero-select"
          aria-label={t('Odosielateľ')}
          value={manual ? sender : ''}
          onChange={(e) => {
            const id = e.target.value || stationId;
            mark((old) => ({ ...old, [id]: new Date().toISOString() }));
            select(e.target.value);
          }}
        >
          <option value="">
            {t('Podľa pultu')} · {getStationDisplayName(stationId)}
          </option>
          {ids.map((id) => {
            const n = waiting.filter((m) => m.recipient.id === id).length;
            return (
              <option value={id} key={id}>
                {getStationDisplayName(id)} {n ? '(' + n + ')' : ''}
              </option>
            );
          })}
        </select>
      )}
      {waiting.length > 0 && (
        <button
          className="aero-btn"
          onClick={() => {
            const id = waiting.at(-1)!.recipient.id;
            mark((old) => ({ ...old, [id]: new Date().toISOString() }));
            select(id);
          }}
        >
          ✉ {waiting.length}
        </button>
      )}
      {!journalOpen && count > 0 && (
        <button className="aero-btn" onClick={open}>
          EDD · {count}
        </button>
      )}
    </div>
  );
}
