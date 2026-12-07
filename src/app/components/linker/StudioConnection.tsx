'use client';

import { apiOrigin } from '@/lib/api-client';
import { disFetch, DisRequestError } from '@/lib/dis/api-client';
import { useDisReadVisible } from '@/lib/dis/read-visibility';
import { useTranslation } from '@/lib/i18n/client';
import type { StudioManifest } from '@/lib/station/studio-link';
import { useEffect, useRef, useState } from 'react';
import { AeroIcon } from '../ui/AeroIcon';
import { ActionFeedback } from '../ui/DispatcherFeedback';

type Session = { id: string; code: string; pairUntil: string; expiresAt: string; revision: number };
type Status = {
  paired: boolean;
  connected: boolean;
  placeId?: string;
  universeId?: string;
  revision: number;
  report: {
    linked: string[];
    selectedObjects: number;
    issues: number;
    dirty: boolean;
    receivedAt: string;
  } | null;
};
const endpoint = '/api/roblox/studio-link';

export default function StudioConnection({
  manifest,
  onLinked,
  onNext,
}: {
  manifest: StudioManifest;
  onLinked: (keys: string[]) => void;
  onNext: () => void;
}) {
  const t = useTranslation();
  const visible = useDisReadVisible();
  const [session, setSession] = useState<Session | null>(null);
  const [status, setStatus] = useState<Status | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const latest = useRef({ manifest, onLinked });
  const operation = useRef<AbortController | null>(null);
  useEffect(
    () => () => {
      operation.current?.abort();
    },
    [],
  );
  const wake = useRef<(() => void) | null>(null);
  useEffect(() => {
    latest.current = { manifest, onLinked };
    wake.current?.();
  }, [manifest, onLinked]);

  useEffect(() => {
    if (!session || !visible) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    let revision = session.revision;
    let published = '';
    let stopped = false;
    let running = false;
    const request = <T,>(body: unknown) =>
      disFetch<T>(endpoint, {
        method: 'POST',
        body: JSON.stringify(body),
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]),
      });
    async function sync() {
      if (running || stopped) return;
      running = true;
      try {
        if (document.visibilityState === 'hidden') return;
        // Serialize writes and status reads. A timed-out CAS write is reconciled
        // through status before the next attempt, rather than blindly replayed.
        const current = await request<Status>({ action: 'status', id: session!.id });
        if (stopped) return;
        revision = current.revision;
        setStatus(current);
        latest.current.onLinked(current.report?.dirty ? [] : (current.report?.linked ?? []));
        const wanted = latest.current.manifest;
        const signature = JSON.stringify(wanted);
        if (signature !== published) {
          const result = await request<{ revision: number }>({
            action: 'update',
            id: session!.id,
            revision,
            manifest: wanted,
          });
          if (stopped) return;
          revision = result.revision;
          published = signature;
        }
        setError(null);
      } catch (failure) {
        if (!stopped && failure instanceof DisRequestError && failure.status === 410) {
          stopped = true;
          setSession(null);
          setStatus(null);
          latest.current.onLinked([]);
        }
        if (!controller.signal.aborted)
          setError(failure instanceof Error ? failure.message : 'Prepojenie so Studiom zlyhalo.');
      } finally {
        running = false;
        if (!stopped) timer = setTimeout(sync, 2000);
      }
    }
    wake.current = () => {
      clearTimeout(timer);
      timer = setTimeout(sync, 0);
    };
    void sync();
    return () => {
      stopped = true;
      wake.current = null;
      controller.abort();
      clearTimeout(timer);
    };
  }, [session, visible]);

  async function changeConnection(createNew: boolean) {
    if (operation.current) return;
    const controller = new AbortController();
    operation.current = controller;
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]);
    setBusy(true);
    try {
      if (session) {
        try {
          await disFetch(endpoint, {
            method: 'POST',
            body: JSON.stringify({ action: 'disconnect', id: session.id }),
            signal,
          });
        } catch (failure) {
          if (!(failure instanceof DisRequestError && failure.status === 410)) throw failure;
        }
      }
      const created = createNew
        ? await disFetch<Session>(endpoint, {
            method: 'POST',
            body: JSON.stringify({ action: 'create' }),
            signal,
          })
        : null;
      signal.throwIfAborted();
      setSession(created);
      setStatus(null);
      onLinked([]);
      setError(null);
    } catch (failure) {
      if (!controller.signal.aborted)
        setError(failure instanceof Error ? failure.message : 'Prepojenie so Studiom zlyhalo.');
    } finally {
      operation.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }
  return (
    <section
      className="flex w-full flex-wrap items-center gap-2 border-t border-[var(--aero-ribbon-border)] pt-2"
      aria-label={t('Roblox Studio')}
    >
      <button className="aero-btn" onClick={() => void changeConnection(true)} disabled={busy}>
        <AeroIcon name="link" />
        {t(session ? 'Nový párovací kód' : 'Pripojiť Roblox Studio')}
      </button>
      {session && (
        <>
          <label className="flex flex-wrap items-center gap-2">
            {t('Párovací kód')}
            <input
              className="aero-input w-44 font-mono"
              readOnly
              value={session.code}
              onFocus={(event) => event.target.select()}
            />
          </label>
          <span>
            {t(
              status?.connected
                ? 'Studio je pripojené. Vyberte prvky v pláne a pokračujte v Studiu.'
                : status?.paired
                  ? 'Studio je spárované. Otvorte nástroj JOP Linker.'
                  : 'V plugine JOP Linker zadajte adresu API a tento kód.',
            )}
          </span>
          <input
            className="aero-input min-w-48 flex-1"
            readOnly
            aria-label={t('Adresa API')}
            value={apiOrigin || window.location.origin}
            onFocus={(event) => event.target.select()}
          />
          <button className="aero-btn" onClick={() => void changeConnection(false)} disabled={busy}>
            {t('Odpojiť')}
          </button>
          {status?.report && (
            <span>
              {status.report.dirty
                ? t('Obnovte kontrolu v Studiu.')
                : t(
                    'Prepojené: {0} · Problémy: {1}',
                    status.report.linked.length,
                    status.report.issues,
                  )}
            </span>
          )}
          <button className="aero-btn" onClick={onNext} disabled={!manifest.pieces.length}>
            {t('Ďalší neprepojený')}
          </button>
        </>
      )}
      <ActionFeedback message={error ? t(error) : null} error />
    </section>
  );
}
