'use client';
import { formatDwell } from '@/lib/dis/timetable';
import { useTranslation } from '@/lib/i18n/client';
import { useState, type ClipboardEventHandler } from 'react';

/** Commit the completed clock on blur. Intermediate digits must never move a
 * whole train or become individual entries in the undo stack. */
export function GvdClockInput({
  label,
  cell,
  value,
  disabled,
  onCommit,
  onSelect,
  onPaste,
}: {
  label: string;
  cell?: string;
  value: string | number;
  disabled: boolean;
  onCommit: (value: string) => void;
  onSelect?: () => void;
  onPaste?: ClipboardEventHandler<HTMLInputElement>;
}) {
  const t = useTranslation();
  const [typed, setTyped] = useState<string | null>(null);
  const dwell = typeof value === 'number';
  return (
    <input
      className="aero-input"
      aria-label={label}
      data-cell={cell}
      disabled={disabled}
      placeholder="—"
      inputMode={dwell ? 'decimal' : 'numeric'}
      title={dwell ? '0⁵ = 30 s · 1⁵ = 1 min 30 s' : t('Čas zadajte napr. 0830 alebo 08:30:30.')}
      value={typed ?? (dwell ? formatDwell(value) : value)}
      onChange={(e) => setTyped(e.target.value)}
      onFocus={(e) => {
        onSelect?.();
        e.target.select();
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          setTyped(null);
        }
        if (e.key === 'Enter' && !cell) {
          e.preventDefault();
          e.currentTarget.blur();
        }
      }}
      onPaste={(e) => {
        onPaste?.(e);
        if (e.defaultPrevented) setTyped(null);
      }}
      onBlur={() => {
        if (typed !== null && typed !== String(value)) onCommit(typed);
        setTyped(null);
      }}
    />
  );
}

export function GvdTimeLock({
  label,
  locked,
  disabled,
  onToggle,
}: {
  label: string;
  locked: boolean;
  disabled: boolean;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      className="gvd-time-lock"
      title={label}
      aria-label={label}
      aria-pressed={locked}
      onClick={onToggle}
      disabled={disabled}
    >
      <svg
        width="14"
        height="15"
        viewBox="0 0 16 17"
        aria-hidden="true"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
      >
        <path d={locked ? 'M5 8V5a3 3 0 0 1 6 0v3' : 'M5 8V5a3 3 0 0 1 6 0'} />
        <rect x="3" y="8" width="10" height="7" rx="1" fill={locked ? 'currentColor' : 'none'} />
      </svg>
    </button>
  );
}
