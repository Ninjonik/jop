'use client';
import { useTranslation } from '@/lib/i18n/client';

import { AeroIcon } from '@/app/components/ui/AeroIcon';

import { useLayoutEffect, useRef, useState } from 'react';

import type { PieceContextMenuState } from '../types';

interface Props {
  contextMenu: PieceContextMenuState | null;
  pendingConnectionPieceId: string | null;
  onRotate: () => void;
  onMirror: () => void;
  onEditText: (textKey: string) => void;
  onEditLevelCrossingTimings: () => void;
  onEditSwitchSpeed: () => void;
  onStartConnection: () => void;
  onCancelConnection: () => void;
  onConnect: () => void;
  onDisconnect: () => void;
  onRemove: () => void;
  onSetRouteControlMode: (mode: 'shunt' | 'train') => void;
  onSetSignalRole: (role: 'departure' | 'route') => void;
  onSetSignalAnnouncesNext: (value: boolean) => void;
  onSetSignalBrakingDistance: (value: 'normal' | 'short' | 'repeated') => void;
}

const VIEWPORT_MARGIN = 8;

export default function PieceContextMenu({
  contextMenu,
  pendingConnectionPieceId,
  onRotate,
  onMirror,
  onEditText,
  onEditLevelCrossingTimings,
  onEditSwitchSpeed,
  onStartConnection,
  onCancelConnection,
  onConnect,
  onDisconnect,
  onRemove,
  onSetRouteControlMode,
  onSetSignalRole,
  onSetSignalAnnouncesNext,
  onSetSignalBrakingDistance,
}: Props) {
  const t = useTranslation();
  const menuRef = useRef<HTMLDivElement | null>(null);
  const [position, setPosition] = useState({ left: 0, top: 0 });

  useLayoutEffect(() => {
    if (!contextMenu) {
      return;
    }

    const updatePosition = () => {
      const menu = menuRef.current;
      if (!menu) {
        return;
      }

      const { width, height } = menu.getBoundingClientRect();
      const left = Math.max(
        VIEWPORT_MARGIN,
        Math.min(contextMenu.x, window.innerWidth - width - VIEWPORT_MARGIN),
      );
      const opensAbove = contextMenu.y + height > window.innerHeight - VIEWPORT_MARGIN;
      const top = opensAbove
        ? Math.max(VIEWPORT_MARGIN, contextMenu.y - height)
        : Math.max(VIEWPORT_MARGIN, contextMenu.y);

      setPosition({ left, top });
    };

    updatePosition();
    window.addEventListener('resize', updatePosition);
    return () => window.removeEventListener('resize', updatePosition);
  }, [contextMenu]);

  if (!contextMenu) {
    return null;
  }

  return (
    <div
      ref={menuRef}
      onClick={(event) => event.stopPropagation()}
      className="authoring-menu fixed z-30 flex min-w-24 max-w-[calc(100vw-1rem)] flex-col overflow-y-auto border border-[var(--aero-panel-border)] bg-[var(--aero-panel-bg)] shadow-md"
      style={{
        left: position.left,
        top: position.top,
        maxHeight: `calc(100vh - ${VIEWPORT_MARGIN * 2}px)`,
      }}
    >
      <div className="border-b border-[var(--aero-panel-border)] bg-[var(--aero-ribbon-bg)] px-2 py-1 text-left font-mono text-sm text-[var(--aero-text)]">
        {contextMenu.pieceId}
      </div>
      {contextMenu.supportsOrientationChange ? (
        <>
          {contextMenu.canRotate ? (
            <button
              type="button"
              onClick={onRotate}
              className="border-b border-neutral-300 px-2 py-1 text-left text-sm text-[var(--aero-text)]"
            >
              <AeroIcon name="redo" /> {t('Otočiť')}{' '}
            </button>
          ) : null}
          {contextMenu.canMirror ? (
            <button
              type="button"
              onClick={onMirror}
              className="border-b border-neutral-300 px-2 py-1 text-left text-sm text-[var(--aero-text)]"
            >
              <AeroIcon name="split" /> {t('Zrkadliť')}{' '}
            </button>
          ) : null}
        </>
      ) : null}
      {contextMenu.textKeys.map((textKey) => (
        <button
          key={textKey}
          type="button"
          onClick={() => onEditText(textKey)}
          className="border-b border-neutral-300 px-2 py-1 text-left text-sm text-[var(--aero-text)]"
        >
          <AeroIcon name="edit" />
          {t('Upraviť {0}', textKey)}
        </button>
      ))}
      {contextMenu.routeControlMode !== undefined ? (
        <label className="grid gap-1 border-b border-[var(--aero-panel-border)] px-2 py-2 text-sm">
          {t('Funkcia tlačidla')}
          <select
            className="aero-select"
            value={contextMenu.routeControlMode}
            onChange={(e) => onSetRouteControlMode(e.target.value as 'shunt' | 'train')}
          >
            <option value="shunt">
              {contextMenu.departureControl
                ? t('Vlakové cesty') + ' + ' + t('Posunové cesty')
                : t('Posunové cesty')}
            </option>
            <option value="train">{t('Vlakové cesty')}</option>
          </select>
        </label>
      ) : null}
      {contextMenu.signalRole !== undefined ? (
        <>
          <label className="grid gap-1 border-b border-[var(--aero-panel-border)] px-2 py-2 text-sm">
            {t('Funkcia návestidla')}
            <select
              className="aero-select"
              value={contextMenu.signalRole}
              onChange={(e) => onSetSignalRole(e.target.value as 'departure' | 'route')}
            >
              <option value="departure">{t('Odchodové návestidlo')}</option>
              <option value="route">{t('Cestové návestidlo')}</option>
            </select>
          </label>
          {contextMenu.signalRole === 'route' ? (
            <label className="flex items-center gap-2 border-b border-[var(--aero-panel-border)] px-2 py-2 text-sm">
              <input
                type="checkbox"
                checked={contextMenu.signalAnnouncesNext !== false}
                onChange={(e) => onSetSignalAnnouncesNext(e.target.checked)}
              />
              {t('Predzvestí nasledujúce hlavné návestidlo')}
            </label>
          ) : null}
          <label className="grid gap-1 border-b border-[var(--aero-panel-border)] px-2 py-2 text-sm">
            {t('Zábrzdná vzdialenosť k ďalšiemu návestidlu')}
            <select
              className="aero-select"
              value={contextMenu.signalBrakingDistance ?? 'normal'}
              onChange={(e) =>
                onSetSignalBrakingDistance(e.target.value as 'normal' | 'short' | 'repeated')
              }
            >
              <option value="normal">{t('Štandardná')}</option>
              <option value="short">{t('Kratšia – dva biele pásy (Z1 čl. 71)')}</option>
              <option value="repeated">{t('Nedostatočná – opakovanie návesti (Z1 čl. 72)')}</option>
            </select>
            <small className="max-w-80 whitespace-normal">
              {t(
                'Čl. 71 vyžaduje označenie na fyzickom návestidle. Čl. 72 opakuje ďalšie zníženie rýchlosti bielym svetlom; návesť Stoj zostáva zachovaná.',
              )}
            </small>
          </label>
        </>
      ) : null}
      {contextMenu.isTrackCrossing ? (
        <button
          type="button"
          onClick={onEditLevelCrossingTimings}
          className="border-b border-neutral-300 px-2 py-1 text-left text-sm text-[var(--aero-text)]"
        >
          <AeroIcon name="settings" /> {t('Upraviť časy priecestia')}{' '}
        </button>
      ) : null}
      {contextMenu.isSwitch ? (
        <button
          type="button"
          onClick={onEditSwitchSpeed}
          className="border-b border-neutral-300 px-2 py-1 text-left text-sm text-[var(--aero-text)]"
        >
          <AeroIcon name="settings" /> {t('Upraviť rýchlosť do odbočky')}{' '}
        </button>
      ) : null}
      {contextMenu.connectedPieceIds.length > 0 ? (
        <button
          type="button"
          onClick={onDisconnect}
          className="border-b border-neutral-300 px-2 py-1 text-left text-sm text-[var(--aero-text)]"
        >
          <AeroIcon name="delete" />
          {t(
            'Odpojiť: {0}',
            contextMenu.connectedPieceCells.map(([x, y]) => `${x},${y}`).join(' | '),
          )}
        </button>
      ) : null}
      {contextMenu.canCancelPendingConnection ? (
        <button
          type="button"
          onClick={onCancelConnection}
          className="border-b border-neutral-300 px-2 py-1 text-left text-sm text-[var(--aero-text)]"
        >
          <AeroIcon name="close" /> {t('Zrušiť výber')}{' '}
        </button>
      ) : null}
      {contextMenu.canConnectToPending ? (
        <button
          type="button"
          onClick={onConnect}
          className="border-b border-neutral-300 px-2 py-1 text-left text-sm text-[var(--aero-text)]"
        >
          <AeroIcon name="link" />
          {t(
            'Prepojiť s: {0}',
            contextMenu.pendingConnectionEndpointKey ?? pendingConnectionPieceId,
          )}
        </button>
      ) : null}
      {contextMenu.canStartConnection ? (
        <button
          type="button"
          onClick={onStartConnection}
          className="border-b border-neutral-300 px-2 py-1 text-left text-sm text-[var(--aero-text)]"
        >
          <AeroIcon name="link" /> {t('Vybrať na prepojenie')}{' '}
        </button>
      ) : null}
      <button
        type="button"
        onClick={onRemove}
        className="px-2 py-1 text-left text-sm text-[var(--aero-text)]"
      >
        <AeroIcon name="delete" /> {t('Odstrániť')}{' '}
      </button>
    </div>
  );
}
