import { useTranslation } from '@/lib/i18n/client';
import { setMute, useMute } from './chat-mute';

export function ChatMuteButton({
  owner,
  sessionId,
  target,
}: {
  owner: string;
  sessionId: string;
  target: string;
}) {
  const t = useTranslation();
  const muted = !!useMute(owner, sessionId, target);
  const all = target === '*';
  const label = muted ? t('Zrušiť stlmenie') : t('Stlmiť');
  const title = all ? (muted ? t('Zapnúť zvuk komunikácie') : t('Stlmiť komunikáciu')) : label;
  return (
    <button
      type="button"
      className="aero-btn chat-mute-toggle"
      title={title}
      aria-label={title}
      onClick={() => setMute(owner, sessionId, target, muted ? '' : all ? 'session' : 'always')}
    >
      <svg
        aria-hidden="true"
        viewBox="0 0 24 24"
        width="16"
        height="16"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M3 9h4l5-4v14l-5-4H3z" fill="currentColor" />
        <path d={muted ? 'M16 9l6 6m0-6-6 6' : 'M16 8a6 6 0 0 1 0 8m3-11a10 10 0 0 1 0 14'} />
      </svg>
      {!all && label}
    </button>
  );
}
