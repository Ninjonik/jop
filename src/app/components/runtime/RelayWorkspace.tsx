'use client';

import { useTranslation } from '@/lib/i18n/client';
import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AeroIcon } from '../ui/AeroIcon';
import RuntimeStationClient from './RuntimeStationClient';
import { tileSize, useBoardView } from './boardView';
import {
  arrangePanels,
  landing,
  panelBounds,
  type Panel,
  type Point,
  type Positions,
  type Size,
} from './relayLayout';

type Station = { id: string; name: string; claimed: boolean };
interface Props {
  sessionId: string;
  storageKey: string;
  stations: Station[];
  selected: string;
  active: boolean;
  readOnly: boolean;
  select: (id: string) => void;
  release: (id: string) => void;
  add: () => void;
}

function readPositions(key: string): Positions {
  try {
    const value = JSON.parse(localStorage.getItem(key) || '{}');
    if (value && typeof value === 'object' && !Array.isArray(value)) return value;
  } catch {
    // Private browsing can disable storage. Arrangement still works in memory.
  }
  return {};
}

// A claim refresh, a desk movement or a clock tick must not re-render the tile grid.
const StationFeed = memo(function StationFeed({
  sessionId,
  id,
  name,
  claimed,
  active,
  readOnly,
  selected,
  tools,
  measure,
}: Station &
  Pick<Props, 'sessionId' | 'active' | 'readOnly'> & {
    selected: boolean;
    tools: HTMLDivElement | null;
    measure: (id: string, width: number, height: number) => void;
  }) {
  return (
    <RuntimeStationClient
      sessionId={sessionId}
      stationId={id}
      active={active && selected}
      buzzerEnabled={claimed}
      readOnly={readOnly}
      desk={{ name, selected, tools, measure }}
    />
  );
});

function MovePanel({
  panel,
  name,
  drop,
}: {
  panel: Panel;
  name: string;
  drop: (point: Point) => void;
}) {
  const t = useTranslation();
  const drag = useRef<{
    pointer: number;
    node: HTMLElement;
    x: number;
    y: number;
    step: number;
  } | null>(null);
  function cancel() {
    if (drag.current) {
      drag.current.node.style.translate = '';
      drag.current.node.classList.remove('moving');
      drag.current = null;
    }
  }
  useLayoutEffect(() => cancel, []);
  return (
    <button
      type="button"
      className="relay-grip"
      aria-label={t('Presunúť pult {0}', name)}
      onPointerDown={(e) => {
        if (e.button !== 0 || drag.current) return;
        const node = e.currentTarget.parentElement!;
        const step = node.getBoundingClientRect().width / panel.width;
        if (!step) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        node.classList.add('moving');
        drag.current = { pointer: e.pointerId, node, x: e.clientX, y: e.clientY, step };
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (d?.pointer !== e.pointerId) return;
        d.node.style.translate = `${((e.clientX - d.x) * tileSize) / d.step}px ${((e.clientY - d.y) * tileSize) / d.step}px`;
      }}
      onLostPointerCapture={cancel}
      onPointerCancel={cancel}
      onPointerUp={(e) => {
        const d = drag.current;
        if (d?.pointer !== e.pointerId) return;
        cancel();
        drop({ x: panel.x + (e.clientX - d.x) / d.step, y: panel.y + (e.clientY - d.y) / d.step });
      }}
      onKeyDown={(e) => {
        const dx = Number(e.key === 'ArrowRight') - Number(e.key === 'ArrowLeft');
        const dy = Number(e.key === 'ArrowDown') - Number(e.key === 'ArrowUp');
        if (!dx && !dy) return;
        e.preventDefault();
        drop({ x: panel.x + dx, y: panel.y + dy });
      }}
    >
      <span>{name}</span>
    </button>
  );
}

export default function RelayWorkspace({
  sessionId,
  storageKey,
  stations,
  selected,
  active,
  readOnly,
  select,
  release,
  add,
}: Props) {
  const t = useTranslation();
  const [tools, setTools] = useState<HTMLDivElement | null>(null);
  const [moving, setMoving] = useState(false);
  const [sizes, setSizes] = useState<Record<string, Size>>({});
  const [positions, setPositions] = useState(() => readPositions(storageKey));
  const measure = useCallback((id: string, width: number, height: number) => {
    setSizes((prev) =>
      prev[id]?.width === width && prev[id]?.height === height
        ? prev
        : { ...prev, [id]: { width, height } },
    );
  }, []);
  const { viewport, surface, fitButton, commands } = useBoardView(1, 1, sessionId, true);
  // A refreshed list of claims may be returned in a different order.
  const [order, setOrder] = useState(() => stations.map((s) => s.id));
  const kept = order.filter((id) => stations.some((s) => s.id === id));
  const added = stations.filter((s) => !order.includes(s.id));
  if (kept.length !== order.length || added.length) setOrder([...kept, ...added.map((s) => s.id)]);
  const panels = arrangePanels(order, sizes, positions);
  const { x, y, width, height } = panelBounds(panels);
  // New claims can arrive asynchronously and in a different order after reconnect.
  // Never reset a manual zoom for a station snapshot or a change of active desk.
  const layoutKey = JSON.stringify(panels.map((p) => [p.id, p.width, p.height]).sort());
  const previous = useRef('');
  useLayoutEffect(() => {
    commands.current.bounds({ x, y, width, height }, previous.current !== layoutKey);
    previous.current = layoutKey;
  }, [commands, x, y, width, height, layoutKey, positions]);

  useEffect(() => {
    if (!active || !moving) return;
    function key(e: KeyboardEvent) {
      if (e.key === 'Escape') setMoving(false);
    }
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [active, moving]);

  function save(next: Positions) {
    setPositions(next);
    try {
      localStorage.setItem(storageKey, JSON.stringify(next));
    } catch {
      // Retain the current arrangement for this session.
    }
  }
  function move(panel: Panel, point: Point) {
    const others = panels.filter((p) => p.id !== panel.id);
    const position = landing({ ...panel, ...point }, others);
    save({
      ...positions,
      ...Object.fromEntries(
        panels.map((p) => [p.id, p.id === panel.id ? position : { x: p.x, y: p.y }]),
      ),
    });
  }

  return (
    <>
      <div
        className="ribbon-bar relay-ribbon flex-wrap"
        role="group"
        aria-label={t('Ovládané stanice')}
      >
        {stations.map((s) => (
          <span key={s.id} className="station-control-tab">
            <button
              type="button"
              className={`aero-btn ${s.id === selected ? 'active' : ''}`}
              aria-pressed={s.id === selected}
              title={t('Priblížiť pult {0}', s.name)}
              onClick={() => {
                select(s.id);
                const panel = panels.find((p) => p.id === s.id);
                if (panel) commands.current.focus(panel);
              }}
            >
              {s.name}
            </button>
            {s.claimed && (
              <button
                type="button"
                className="aero-btn"
                onClick={() => release(s.id)}
                aria-label={t('Uvoľniť stanicu {0}', s.name)}
              >
                <AeroIcon name="close" />
              </button>
            )}
          </span>
        ))}
        <button type="button" className="aero-btn" onClick={add}>
          <AeroIcon name="add" />
          {t('Ďalšia stanica')}
        </button>
        <span className="relay-view-tools">
          <button
            type="button"
            className="aero-btn"
            ref={fitButton}
            onClick={() => commands.current.fit()}
          >
            <AeroIcon name="zoomReset" />
            {t('Všetky pulty')}
          </button>
          <button
            type="button"
            className="aero-btn"
            aria-label={t('Zoom out')}
            onClick={() => commands.current.zoom(1 / 1.2)}
          >
            <AeroIcon name="zoomOut" />
          </button>
          <button
            type="button"
            className="aero-btn"
            aria-label={t('Zoom in')}
            onClick={() => commands.current.zoom(1.2)}
          >
            <AeroIcon name="zoomIn" />
          </button>
        </span>
        <button
          type="button"
          className={`aero-btn ${moving ? 'active' : ''}`}
          aria-pressed={moving}
          onClick={() => setMoving(!moving)}
        >
          <AeroIcon name={moving ? 'confirm' : 'split'} />
          {moving ? t('Hotovo') : t('Presúvať pulty')}
        </button>
        {moving && (
          <>
            <button
              type="button"
              className="aero-btn"
              onClick={() => {
                previous.current = '';
                save({});
              }}
            >
              <AeroIcon name="undo" />
              {t('Obnoviť rozloženie')}
            </button>
            <span className="relay-hint">
              {t('Potiahnite pult alebo použite šípky. Esc ukončí presúvanie.')}
            </span>
          </>
        )}
        {readOnly && (
          <span className="relay-hint">{t('Náhľad administrátora – ovládanie je vypnuté.')}</span>
        )}
        <div className="relay-station-tools" ref={setTools} hidden={moving || readOnly} />
      </div>
      <div
        ref={viewport}
        tabIndex={0}
        role="group"
        aria-label={t('Rozloženie pultov')}
        className="relay-viewport relay-desk relative flex-1 min-h-0 min-w-0"
        onContextMenu={(e) => e.preventDefault()}
        onAuxClick={(e) => {
          if (e.button === 1) e.preventDefault();
        }}
      >
        <div ref={surface} className="relay-surface">
          {stations.map((s) => {
            const panel = panels.find((p) => p.id === s.id);
            const current = s.id === selected;
            return (
              <div
                key={s.id}
                className="relay-panel"
                role="group"
                aria-label={s.name}
                data-station={s.id}
                data-selected={current && stations.length > 1}
                onPointerDownCapture={(e) => {
                  if (
                    !moving &&
                    !current &&
                    e.button !== 1 &&
                    e.target instanceof Element &&
                    e.target.closest('button')
                  )
                    select(s.id);
                }}
                onFocusCapture={() => {
                  if (!moving && !current) select(s.id);
                }}
                style={
                  panel
                    ? {
                        left: panel.x * tileSize,
                        top: panel.y * tileSize,
                        width: panel.width * tileSize,
                        height: panel.height * tileSize,
                      }
                    : { visibility: 'hidden' }
                }
              >
                <div inert={moving}>
                  <StationFeed
                    {...s}
                    sessionId={sessionId}
                    selected={current}
                    active={active}
                    readOnly={readOnly}
                    tools={tools}
                    measure={measure}
                  />
                </div>
                {moving && panel && (
                  <MovePanel panel={panel} name={s.name} drop={(p) => move(panel, p)} />
                )}
              </div>
            );
          })}
        </div>
        {panels.length === 0 && (
          <div role="status" className="relay-wait">
            {t('Loading station snapshot...')}
          </div>
        )}
      </div>
    </>
  );
}
