'use client';
import { useTranslation } from '@/lib/i18n/client';
import {
  canMoveEditorPieces,
  selectedEditorPieces,
  wholeEditorSelection,
  type Cell,
} from '@/lib/station/editor-operations';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';

import TileSvg from '@/app/components/tiles/TileSvg';
import type {
  StateGroupRegistry,
  TileCatalog,
  TileData,
} from '@/app/components/tiles/tile-catalog';

import { zoomEditorView } from '@/lib/station/editor-view';
import { FILLER_TILE_KEY } from '../constants';
import type {
  EditorState,
  PendingPlacementPosition,
  PieceContextMenuState,
  PlacementVariant,
} from '../types';
import { getRenderablePieces, parseCellRef } from '../utils';
import PieceContextMenu from './PieceContextMenu';
import PlacementVariantPicker from './PlacementVariantPicker';

const TRAVERSABLE_PATH_COLORS = ['#0ea5e9', '#f97316', '#a855f7', '#16a34a', '#e11d48'];

function getPathEndpoint(coordinate: string, space: { x: number; y: number }, tileSize: number) {
  const [tileX, tileY] = coordinate.split(',').map(Number);
  const width = space.x * tileSize;
  const height = space.y * tileSize;

  return {
    x: tileX < 0 ? 0 : tileX >= space.x ? width : (tileX + 0.5) * tileSize,
    y: tileY < 0 ? 0 : tileY >= space.y ? height : (tileY + 0.5) * tileSize,
  };
}

function TraversablePathOverlay({
  pieceId,
  tile,
  tileSize,
  rotation,
  mirrored,
}: {
  pieceId: string;
  tile: TileData;
  tileSize: number;
  rotation: 0 | 180;
  mirrored: boolean;
}) {
  const t = useTranslation();
  if (!tile.traversable) {
    return null;
  }

  const width = tile.space.x * tileSize;
  const height = tile.space.y * tileSize;
  const transform = [rotation === 180 ? 'rotate(180deg)' : '', mirrored ? 'scaleX(-1)' : '']
    .filter(Boolean)
    .join(' ');

  return (
    <svg
      aria-label={t('Traversable paths for {0}', pieceId)}
      className="pointer-events-none absolute inset-0"
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      style={{ transform, transformOrigin: 'center' }}
    >
      {Object.entries(tile.traversable).flatMap(([stateName, paths], stateIndex) =>
        Object.entries(paths ?? {}).map(([from, to], pathIndex) => {
          const start = getPathEndpoint(from, tile.space, tileSize);
          const end = getPathEndpoint(to, tile.space, tileSize);
          const color = TRAVERSABLE_PATH_COLORS[stateIndex % TRAVERSABLE_PATH_COLORS.length];
          const labelX = (start.x + end.x) / 2;
          const labelY = (start.y + end.y) / 2;

          return (
            <g key={`${stateName}:${from}:${to}`}>
              <line
                x1={start.x}
                y1={start.y}
                x2={end.x}
                y2={end.y}
                stroke={color}
                strokeWidth={3}
                strokeDasharray="5 3"
              />
              <circle cx={start.x} cy={start.y} r={4} fill={color} />
              <circle cx={end.x} cy={end.y} r={4} fill={color} />
              {pathIndex === 0 ? (
                <text
                  x={labelX}
                  y={labelY - 4}
                  fill={color}
                  fontSize={Math.max(9, tileSize * 0.14)}
                  fontWeight="700"
                  textAnchor="middle"
                  stroke="#ffffff"
                  strokeWidth={2}
                  paintOrder="stroke"
                >
                  {stateName}
                </text>
              ) : null}
            </g>
          );
        }),
      )}
    </svg>
  );
}

interface Props {
  editorState: EditorState;
  onSelectionChange?: (cells: Cell[]) => void;
  onMove?: (ids: string[], dx: number, dy: number) => void;
  fitRequest?: number;
  onFit?: (size: number) => void;
  preview?: boolean;
  onFeedback?: (message: string) => void;
  tiles: TileCatalog;
  stateGroups: StateGroupRegistry;
  tileSize: number;
  selectedCells: [number, number][];
  pendingVariants: PlacementVariant[];
  pendingPosition: PendingPlacementPosition | null;
  onTileClick: (x: number, y: number, event: React.MouseEvent<HTMLButtonElement>) => void;
  onTileContextMenu: (x: number, y: number, event: React.MouseEvent<HTMLButtonElement>) => void;
  onVariantPick: (variant: PlacementVariant) => void;
  contextMenu: PieceContextMenuState | null;
  pendingConnectionPieceId: string | null;
  showTraversablePaths: boolean;
  onContextMenuRotate: () => void;
  onContextMenuMirror: () => void;
  onContextMenuEditText: (textKey: string) => void;
  onContextMenuEditLevelCrossingTimings: () => void;
  onContextMenuEditSwitchSpeed: () => void;
  onContextMenuStartConnection: () => void;
  onContextMenuCancelConnection: () => void;
  onContextMenuConnect: () => void;
  onContextMenuDisconnect: () => void;
  onContextMenuRemove: () => void;
  onSetRouteControlMode: (mode: 'shunt' | 'train') => void;
  onSetSignalRole: (role: 'departure' | 'route') => void;
  onSetSignalAnnouncesNext: (value: boolean) => void;
  onSetSignalBrakingDistance: (value: 'normal' | 'short' | 'repeated') => void;
}

export default function StationCanvas({
  editorState,
  onSelectionChange = () => {},
  onMove = () => {},
  fitRequest,
  onFit = () => {},
  preview,
  onFeedback = () => {},
  tiles,
  stateGroups,
  tileSize,
  selectedCells,
  pendingVariants,
  pendingPosition,
  onTileClick,
  onTileContextMenu,
  onVariantPick,
  contextMenu,
  pendingConnectionPieceId,
  showTraversablePaths,
  onContextMenuRotate,
  onContextMenuMirror,
  onContextMenuEditText,
  onContextMenuEditLevelCrossingTimings,
  onContextMenuEditSwitchSpeed,
  onContextMenuStartConnection,
  onContextMenuCancelConnection,
  onContextMenuConnect,
  onContextMenuDisconnect,
  onContextMenuRemove,
  onSetRouteControlMode,
  onSetSignalRole,
  onSetSignalAnnouncesNext,
  onSetSignalBrakingDistance,
}: Props) {
  const t = useTranslation();
  const renderablePieces = useMemo(() => getRenderablePieces(editorState), [editorState]);
  const selectedKeys = useMemo(
    () => new Set(selectedCells.map(([x, y]) => x + ',' + y)),
    [selectedCells],
  );
  const viewport = useRef<HTMLDivElement>(null),
    board = useRef<HTMLDivElement>(null);
  const position = useRef({ x: 12, y: 12 });
  const previousSize = useRef(tileSize);
  const zoomAnchor = useRef<{ x: number; y: number } | null>(null);
  const applyPosition = (next: { x: number; y: number }) => {
    position.current = next;
    board.current?.style.setProperty('--editor-pan-x', next.x + 'px');
    board.current?.style.setProperty('--editor-pan-y', next.y + 'px');
  };
  useLayoutEffect(() => {
    const view = viewport.current;
    if (!view || previousSize.current === tileSize) return;
    const anchor = zoomAnchor.current ?? { x: view.clientWidth / 2, y: view.clientHeight / 2 };
    applyPosition(zoomEditorView(position.current, previousSize.current, tileSize, anchor));
    previousSize.current = tileSize;
    zoomAnchor.current = null;
  }, [tileSize]);
  const space = useRef(false),
    suppressClick = useRef(false);
  type Gesture = {
    kind: 'move' | 'select' | 'pan';
    sx: number;
    sy: number;
    x: number;
    y: number;
    ids: string[];
    panX: number;
    panY: number;
    moved: boolean;
  };
  const gesture = useRef<Gesture | null>(null);
  const [offset, setOffset] = useState<{
    dx: number;
    dy: number;
    ids: string[];
    valid: boolean;
  } | null>(null);
  const [rectangle, setRectangle] = useState<{ x: number; y: number; w: number; h: number } | null>(
    null,
  );
  useEffect(() => {
    const view = viewport.current;
    if (!view) return;
    const fit = () => {
      if (!view.clientWidth || !view.clientHeight) return;
      const size = Math.max(
        4,
        Math.min(
          96,
          Math.floor(
            Math.min(
              (view.clientWidth - 24) / editorState.width,
              (view.clientHeight - 24) / editorState.height,
            ),
          ),
        ),
      );
      zoomAnchor.current = null;
      previousSize.current = size;
      applyPosition({
        x: (view.clientWidth - editorState.width * size) / 2,
        y: (view.clientHeight - editorState.height * size) / 2,
      });
      onFit(size);
    };
    const frame = window.requestAnimationFrame(fit);
    let previousBounds: { width: number; height: number } | null = null;
    const observer =
      typeof ResizeObserver === 'undefined'
        ? null
        : new ResizeObserver(() => {
            const width = view.clientWidth,
              height = view.clientHeight;
            if (!width || !height) return;
            if (previousBounds) {
              applyPosition({
                x: position.current.x + (width - previousBounds.width) / 2,
                y: position.current.y + (height - previousBounds.height) / 2,
              });
            } else fit();
            previousBounds = { width, height };
          });
    observer?.observe(view);
    return () => {
      window.cancelAnimationFrame(frame);
      observer?.disconnect();
    };
  }, [fitRequest, editorState.width, editorState.height, onFit]);
  useEffect(() => {
    const view = viewport.current;
    if (!view) return;
    const wheel = (event: WheelEvent) => {
      if ((event.target as HTMLElement).closest('.authoring-menu') || !event.deltaY) return;
      event.preventDefault();
      if (gesture.current) return;
      const delta =
        event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? view.clientHeight : 1);
      const next = Math.max(
        4,
        Math.min(96, tileSize * Math.exp(-Math.max(-120, Math.min(120, delta)) * 0.002)),
      );
      if (next === tileSize) return;
      const rect = view.getBoundingClientRect();
      zoomAnchor.current = { x: event.clientX - rect.left, y: event.clientY - rect.top };
      onFit(next);
    };
    view.addEventListener('wheel', wheel, { passive: false });
    return () => view.removeEventListener('wheel', wheel);
  }, [tileSize, onFit]);
  const point = (clientX: number, clientY: number): Cell => {
    const box = board.current!.getBoundingClientRect();
    return [
      Math.max(0, Math.min(editorState.width - 1, Math.floor((clientX - box.left) / tileSize))),
      Math.max(0, Math.min(editorState.height - 1, Math.floor((clientY - box.top) / tileSize))),
    ];
  };
  const pointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (
      (event.button !== 0 && event.button !== 1) ||
      (event.target as HTMLElement).closest('.authoring-menu')
    )
      return;
    const panning = event.button === 1 || space.current || event.shiftKey;
    if (preview && !panning) return;
    if (!panning && (event.ctrlKey || event.metaKey)) return;
    if (!panning && !board.current?.contains(event.target as Node)) return;
    const [x, y] = point(event.clientX, event.clientY),
      id = parseCellRef(editorState.map[y][x]).pieceId;
    const ids = selectedKeys.has(x + ',' + y)
      ? selectedEditorPieces(editorState, selectedCells)
      : editorState.pieces[id]?.type !== 'filler'
        ? [id]
        : [];
    gesture.current = {
      kind: panning ? 'pan' : ids.length ? 'move' : 'select',
      sx: event.clientX,
      sy: event.clientY,
      x,
      y,
      ids,
      panX: position.current.x,
      panY: position.current.y,
      moved: false,
    };
    if (panning) event.preventDefault();
  };
  const pointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const g = gesture.current;
    if (!g) return;
    const dx = Math.round((event.clientX - g.sx) / tileSize),
      dy = Math.round((event.clientY - g.sy) / tileSize);
    if (Math.hypot(event.clientX - g.sx, event.clientY - g.sy) > 5) g.moved = true;
    if (!g.moved) return;
    event.currentTarget.setPointerCapture?.(event.pointerId);
    if (g.kind === 'pan') {
      applyPosition({ x: g.panX + event.clientX - g.sx, y: g.panY + event.clientY - g.sy });
      return;
    }
    if (g.kind === 'move')
      setOffset({ dx, dy, ids: g.ids, valid: canMoveEditorPieces(editorState, g.ids, dx, dy) });
    else {
      const [x, y] = point(event.clientX, event.clientY);
      setRectangle({
        x: Math.min(g.x, x),
        y: Math.min(g.y, y),
        w: Math.abs(g.x - x) + 1,
        h: Math.abs(g.y - y) + 1,
      });
    }
  };
  const cancelGesture = () => {
    gesture.current = null;
    setOffset(null);
    setRectangle(null);
  };
  const pointerUp = (event: React.PointerEvent<HTMLDivElement>) => {
    const g = gesture.current;
    if (!g) return;
    if (g.moved || g.kind === 'pan') suppressClick.current = true;
    if (g.moved) {
      if (g.kind === 'move') {
        const dx = Math.round((event.clientX - g.sx) / tileSize),
          dy = Math.round((event.clientY - g.sy) / tileSize);
        if (canMoveEditorPieces(editorState, g.ids, dx, dy)) onMove(g.ids, dx, dy);
        else onFeedback('Výber sa nezmestí alebo prekrýva iný prvok.');
      } else if (g.kind === 'select') {
        const [x, y] = point(event.clientX, event.clientY);
        const cells: Cell[] = [];
        for (let row = Math.min(g.y, y); row <= Math.max(g.y, y); row++)
          for (let col = Math.min(g.x, x); col <= Math.max(g.x, x); col++) cells.push([col, row]);
        const all = wholeEditorSelection(editorState, cells);
        const ids = new Set(selectedEditorPieces(editorState, all));
        onSelectionChange(
          ids.size
            ? all.filter(([cx, cy]) => ids.has(parseCellRef(editorState.map[cy][cx]).pieceId))
            : all,
        );
      }
    }
    cancelGesture();
    event.currentTarget.releasePointerCapture?.(event.pointerId);
  };

  return (
    <div
      ref={viewport}
      tabIndex={0}
      aria-label={t('Plán stanice')}
      onKeyDown={(event) => {
        if ((event.target as HTMLElement).closest('input,textarea,select')) return;
        if (event.key === ' ') {
          space.current = true;
          event.preventDefault();
        }
        if (event.key === 'Escape') cancelGesture();
      }}
      onKeyUp={(event) => {
        if (event.key === ' ') space.current = false;
      }}
      onBlur={() => {
        space.current = false;
      }}
      className="editor-canvas relative min-h-0 min-w-0 flex-1 overflow-hidden bg-neutral-400"
      onClickCapture={(event) => {
        if (suppressClick.current) {
          event.stopPropagation();
          suppressClick.current = false;
        }
      }}
      onPointerDown={pointerDown}
      onPointerMove={pointerMove}
      onPointerUp={pointerUp}
      onPointerCancel={cancelGesture}
      onContextMenu={(event) => event.preventDefault()}
    >
      <div
        ref={board}
        className="absolute bg-neutral-500"
        style={{
          width: editorState.width * tileSize,
          height: editorState.height * tileSize,
          left: 'var(--editor-pan-x, 12px)',
          top: 'var(--editor-pan-y, 12px)',
          touchAction: 'none',
        }}
      >
        <div
          className="absolute inset-0"
          style={{
            backgroundImage:
              'linear-gradient(to right, rgba(0,0,0,0.2) 1px, transparent 1px), linear-gradient(to bottom, rgba(0,0,0,0.2) 1px, transparent 1px)',
            backgroundSize: `${tileSize}px ${tileSize}px`,
          }}
        />

        {renderablePieces
          .filter(({ pieceId }) => editorState.pieces[pieceId].type !== FILLER_TILE_KEY)
          .map(({ pieceId, anchorX, anchorY }) => {
            const piece = editorState.pieces[pieceId];
            const tile = tiles[piece.type];

            return (
              <div
                key={pieceId}
                className="pointer-events-none absolute"
                style={{
                  transform: offset?.ids.includes(pieceId)
                    ? `translate(${offset.dx * tileSize}px,${offset.dy * tileSize}px)`
                    : undefined,
                  opacity: offset?.ids.includes(pieceId) ? 0.65 : 1,
                  left: anchorX * tileSize,
                  top: anchorY * tileSize,
                  width: tile.space.x * tileSize,
                  height: tile.space.y * tileSize,
                }}
              >
                <TileSvg
                  tileKey={piece.type}
                  trainOnly={piece.type === 'departureButton' && piece.routeControlMode === 'train'}
                  tile={tile}
                  stateGroups={stateGroups}
                  selections={piece.state.groups}
                  textValues={piece.state.texts}
                  orientation={{
                    rotation: piece.rotation,
                    mirrored: piece.mirrored,
                  }}
                  className="h-full w-full object-contain"
                />
                {piece.trackLabel ? (
                  <span
                    className="absolute top-0 right-0 rounded-sm border px-1 text-[10px] leading-tight"
                    style={{
                      background: 'var(--aero-panel-bg)',
                      color: 'var(--aero-text)',
                      borderColor: 'var(--aero-panel-border)',
                    }}
                    aria-label={`${t('Koľaj')}: ${piece.trackLabel}`}
                  >
                    {piece.trackLabel}
                  </span>
                ) : null}
                {showTraversablePaths ? (
                  <TraversablePathOverlay
                    pieceId={pieceId}
                    tile={tile}
                    tileSize={tileSize}
                    rotation={piece.rotation}
                    mirrored={piece.mirrored}
                  />
                ) : null}
              </div>
            );
          })}

        {!preview &&
          editorState.map.map((row, y) =>
            row.map((value, x) => {
              const selected = selectedKeys.has(x + ',' + y);
              const { pieceId } = parseCellRef(value);
              const filler = editorState.pieces[pieceId]?.type === FILLER_TILE_KEY;

              return (
                <button
                  type="button"
                  key={`${x}-${y}`}
                  aria-label={`${t('Bunka')} ${x + 1}, ${y + 1}`}
                  data-cell={`${x},${y}`}
                  onClick={(event) => {
                    if (suppressClick.current) {
                      suppressClick.current = false;
                      return;
                    }
                    onTileClick(x, y, event);
                  }}
                  onContextMenu={(event) => onTileContextMenu(x, y, event)}
                  className={`absolute border ${selected ? 'border-sky-500 bg-sky-400/30' : 'border-transparent'} ${filler ? '' : 'cursor-move'}`}
                  style={{
                    left: x * tileSize,
                    top: y * tileSize,
                    width: tileSize,
                    height: tileSize,
                  }}
                />
              );
            }),
          )}

        {offset &&
          (() => {
            const moving = renderablePieces.filter((p) => offset.ids.includes(p.pieceId));
            const left = Math.min(...moving.map((p) => p.anchorX)),
              top = Math.min(...moving.map((p) => p.anchorY));
            const right = Math.max(
              ...moving.map((p) => p.anchorX + tiles[editorState.pieces[p.pieceId].type].space.x),
            );
            const bottom = Math.max(
              ...moving.map((p) => p.anchorY + tiles[editorState.pieces[p.pieceId].type].space.y),
            );
            return (
              <div
                className="pointer-events-none absolute border-2"
                style={{
                  left: (left + offset.dx) * tileSize,
                  top: (top + offset.dy) * tileSize,
                  width: (right - left) * tileSize,
                  height: (bottom - top) * tileSize,
                  borderColor: offset.valid ? '#1675bd' : '#c0392b',
                }}
              />
            );
          })()}
        {rectangle && (
          <div
            className="pointer-events-none absolute border-2 border-sky-600 bg-sky-400/20"
            style={{
              left: rectangle.x * tileSize,
              top: rectangle.y * tileSize,
              width: rectangle.w * tileSize,
              height: rectangle.h * tileSize,
            }}
          />
        )}
        <PlacementVariantPicker
          variants={pendingVariants}
          position={pendingPosition}
          tileSize={tileSize}
          onPick={onVariantPick}
        />
        <PieceContextMenu
          contextMenu={contextMenu}
          pendingConnectionPieceId={pendingConnectionPieceId}
          onRotate={onContextMenuRotate}
          onMirror={onContextMenuMirror}
          onEditText={onContextMenuEditText}
          onEditLevelCrossingTimings={onContextMenuEditLevelCrossingTimings}
          onEditSwitchSpeed={onContextMenuEditSwitchSpeed}
          onStartConnection={onContextMenuStartConnection}
          onCancelConnection={onContextMenuCancelConnection}
          onConnect={onContextMenuConnect}
          onDisconnect={onContextMenuDisconnect}
          onRemove={onContextMenuRemove}
          onSetRouteControlMode={onSetRouteControlMode}
          onSetSignalRole={onSetSignalRole}
          onSetSignalAnnouncesNext={onSetSignalAnnouncesNext}
          onSetSignalBrakingDistance={onSetSignalBrakingDistance}
        />
      </div>
    </div>
  );
}
