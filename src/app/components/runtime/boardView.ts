import { tiles } from '@/app/data/tiles';
import type { StationLayout } from '@/lib/station/layout';
import { getRenderablePieces } from '@/lib/station/layout';
import { useLayoutEffect, useRef } from 'react';
import type { Rect } from './relayLayout';

export const tileSize = 64;
const gap = 1;

// Only the rendering coordinates change. Split at the two approaches to the
// junction, never across a multi-cell object, even on a revised editor layout.
export function boardPlan(layout: StationLayout, stationId: string) {
  const pieces = getRenderablePieces(layout).filter(
    (p) => layout.pieces[p.pieceId].type !== 'filler',
  );
  const label = pieces.find(
    (p) => layout.pieces[p.pieceId].state.texts?.text?.trim() === 'odb. Solinky',
  );
  let split = layout.width;
  if (stationId.toLowerCase() === 'nadezdovo' && label) {
    const cut = layout.pieces.solprkl ? label.anchorX - 5 : label.anchorX - 4;
    if (
      cut > 0 &&
      pieces.every(
        (p) => p.anchorX >= cut || p.anchorX + tiles[layout.pieces[p.pieceId].type].space.x <= cut,
      )
    )
      split = cut;
  }
  // The join exists only for route traversal. Never hide a newly placed control.
  const joinTiles = new Set(['solsol91', 'solsol92', 'solsol92b', 'solt47_8', 'solt48_8']);
  const join = pieces.filter((p) => p.anchorX < split && p.anchorX >= split - 4);
  const trim =
    split < layout.width &&
    layout.pieces.solprkl &&
    join.length === joinTiles.size &&
    join.every(
      (p) =>
        joinTiles.has(p.pieceId) &&
        ['trackDiagonalLong', 'track'].includes(layout.pieces[p.pieceId].type),
    ) &&
    pieces.every(
      (p) =>
        p.anchorX >= split - 4 ||
        p.anchorX + tiles[layout.pieces[p.pieceId].type].space.x <= split - 4,
    )
      ? 4
      : 0;
  const panels = [{ x: 0, width: split - trim, top: 0, bottom: 0 }];
  if (split < layout.width) {
    const branch = pieces.filter((p) => p.anchorX >= split);
    const top = Math.max(0, Math.min(...branch.map((p) => p.anchorY)) - 1);
    const bottom = Math.max(
      0,
      layout.height -
        Math.max(...branch.map((p) => p.anchorY + tiles[layout.pieces[p.pieceId].type].space.y)) -
        1,
    );
    panels.push({ x: split - trim + gap, width: layout.width - split, top, bottom });
  }
  const width = layout.width - trim + (panels.length - 1) * gap;
  return {
    pieces: pieces.filter((p) => p.anchorX < split - trim || p.anchorX >= split),
    split,
    trim,
    panels,
    width,
  };
}

export function displayColumn(x: number, split: number, trim: number) {
  return x < split ? Math.min(x, split - trim - 0.1) : x - trim + gap;
}

export function logicalColumn(x: number, split: number, trim: number) {
  return x < split - trim ? x : Math.max(split, x + trim - gap);
}

// Wheel, pinch and drag change one transform. No React updates or SVG layout
// passes while the pointer moves. All station actions stay on the original buttons.
export function useBoardView(width: number, height: number, stationKey: string, shared = false) {
  const viewport = useRef<HTMLDivElement>(null);
  const surface = useRef<HTMLDivElement>(null);
  const fitButton = useRef<HTMLButtonElement>(null);
  const commands = useRef<{
    fit: () => void;
    zoom: (factor: number) => void;
    focus: (panel: Rect) => void;
    bounds: (bounds: Rect, refit: boolean) => void;
  }>({ fit: () => {}, zoom: () => {}, focus: () => {}, bounds: () => {} });

  useLayoutEffect(() => {
    // Embedded panels share the desk's transform and have no camera of their own.
    if (!viewport.current || !surface.current) return;
    const view = viewport.current;
    const window = view.ownerDocument.defaultView!;
    const board = surface.current;
    let bounds: Rect = { x: 0, y: 0, width, height };
    const margin = 15;
    const contacts = new Map<number, { x: number; y: number }>();
    let w = 0,
      h = 0,
      size = 1,
      x = 0,
      y = 0,
      frame = 0,
      fitting = true;
    const fitSize = (target: Rect = bounds) =>
      Math.max(
        0.1,
        Math.min(
          (w - 2 * margin) / target.width,
          shared ? (h - 2 * margin) / target.height : Infinity,
          shared ? 120 : Infinity,
        ),
      );
    function limit(pos: number, available: number, length: number) {
      return length + 2 * margin <= available
        ? (available - length) / 2
        : Math.min(margin, Math.max(available - length - margin, pos));
    }
    function draw() {
      frame = 0;
      board.style.transform =
        'translate3d(' + x + 'px,' + y + 'px,0) scale(' + size / tileSize + ')';
      fitButton.current?.setAttribute('aria-pressed', String(fitting));
    }
    function request() {
      if (shared) {
        // Allow negative panel positions and room to rearrange at every zoom.
        x = Math.min(
          w - margin - bounds.x * size,
          Math.max(margin - (bounds.x + bounds.width) * size, x),
        );
        y = Math.min(
          h - margin - bounds.y * size,
          Math.max(margin - (bounds.y + bounds.height) * size, y),
        );
      } else {
        x = limit(x, w, width * size);
        y = limit(y, h, height * size);
      }
      if (!frame) frame = window.requestAnimationFrame(draw);
    }
    function focus(target: Rect) {
      fitting = target === bounds;
      size = fitSize(target);
      x = (w - target.width * size) / 2 - target.x * size;
      y = shared ? (h - target.height * size) / 2 - target.y * size : margin;
      request();
    }
    function fit() {
      focus(bounds);
    }
    function resize() {
      if (!view.clientWidth || !view.clientHeight) return;
      const oldW = w,
        oldH = h;
      w = view.clientWidth;
      h = view.clientHeight;
      if (fitting) fit();
      else {
        x += (w - oldW) / 2;
        y += (h - oldH) / 2;
        request();
      }
    }
    function zoom(factor: number, px = w / 2, py = h / 2) {
      const next = Math.max(
        Math.min(fitSize(), 8),
        Math.min(Math.max(180, fitSize()), size * factor),
      );
      if (next === size) return;
      fitting = false;
      x = px - ((px - x) * next) / size;
      y = py - ((py - y) * next) / size;
      size = next;
      request();
    }
    function wheel(event: WheelEvent) {
      if (event.target instanceof Element && event.target.closest('.reminder-tools')) return;
      event.preventDefault();
      if (view.querySelector('.relay-panel.moving')) return;
      if (event.shiftKey || Math.abs(event.deltaX) > Math.abs(event.deltaY)) {
        if (shared) fitting = false;
        x -= event.deltaX || event.deltaY;
        request();
        return;
      }
      const rect = view.getBoundingClientRect();
      const delta = event.deltaY * (event.deltaMode === 1 ? 18 : event.deltaMode === 2 ? h : 1);
      zoom(
        Math.exp(-Math.max(-180, Math.min(180, delta)) * (event.ctrlKey ? 0.008 : 0.0016)),
        event.clientX - rect.left,
        event.clientY - rect.top,
      );
    }
    function down(e: PointerEvent) {
      if (e.button !== 0 && e.button !== 1) return;
      if (
        !(e.target instanceof Element) ||
        e.target.closest('button,input,textarea,select,details,a,[role=button]')
      )
        return;
      if (contacts.size >= 2) return;
      e.preventDefault();
      view.focus({ preventScroll: true });
      view.setPointerCapture(e.pointerId);
      contacts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      view.style.cursor = 'grabbing';
    }
    function move(e: PointerEvent) {
      const prev = contacts.get(e.pointerId);
      if (!prev) return;
      if (shared) fitting = false;
      const other = [...contacts.values()].find((c) => c !== prev);
      if (other) {
        const rect = view.getBoundingClientRect();
        const dist = Math.hypot(prev.x - other.x, prev.y - other.y);
        if (dist > 2)
          zoom(
            Math.hypot(e.clientX - other.x, e.clientY - other.y) / dist,
            (prev.x + other.x) / 2 - rect.left,
            (prev.y + other.y) / 2 - rect.top,
          );
      }
      x += (e.clientX - prev.x) / contacts.size;
      y += (e.clientY - prev.y) / contacts.size;
      prev.x = e.clientX;
      prev.y = e.clientY;
      request();
    }
    function end(e: PointerEvent) {
      contacts.delete(e.pointerId);
      if (!contacts.size) view.style.cursor = '';
    }
    function key(e: KeyboardEvent) {
      if (e.target !== view || e.metaKey || e.ctrlKey || e.altKey) return;
      switch (e.key) {
        case 'ArrowUp':
          y += 60;
          break;
        case 'ArrowDown':
          y -= 60;
          break;
        case 'ArrowLeft':
          x += 60;
          break;
        case 'ArrowRight':
          x -= 60;
          break;
        case '+':
        case '=':
          zoom(1.2);
          break;
        case '-':
          zoom(1 / 1.2);
          break;
        case 'Home':
        case '0':
          fit();
          break;
        default:
          return;
      }
      e.preventDefault();
      if (shared && e.key.startsWith('Arrow')) fitting = false;
      request();
    }
    commands.current = {
      fit,
      zoom,
      focus,
      bounds(next, refit) {
        bounds = next;
        if (refit) fit();
        else {
          fitting = false;
          request();
        }
      },
    };
    resize();
    window.cancelAnimationFrame(frame);
    draw();
    const observer = new ResizeObserver(resize);
    observer.observe(view);
    const events = new AbortController();
    const options = { signal: events.signal };
    view.addEventListener('wheel', wheel, { ...options, passive: false });
    view.addEventListener('pointerdown', down, options);
    view.addEventListener('pointermove', move, options);
    view.addEventListener('lostpointercapture', end, options);
    view.addEventListener('pointercancel', end, options);
    view.addEventListener('keydown', key, options);
    return () => {
      events.abort();
      observer.disconnect();
      window.cancelAnimationFrame(frame);
      view.style.cursor = '';
    };
  }, [width, height, stationKey, shared]);
  return { viewport, surface, fitButton, commands };
}
