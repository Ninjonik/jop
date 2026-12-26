export type Point = { x: number; y: number };
export type Size = { width: number; height: number };
export type Rect = Point & Size;
export type Panel = Rect & { id: string };
export type Positions = Record<string, Point>;

// One unit is one relay tile, independent of screen zoom. Keep the cabinet rims clear.
const gap = 1.5;

export function panelBounds(panels: Rect[]): Rect {
  if (!panels.length) return { x: 0, y: 0, width: 1, height: 1 };
  const x = Math.min(...panels.map((p) => p.x));
  const y = Math.min(...panels.map((p) => p.y));
  return {
    x,
    y,
    width: Math.max(...panels.map((p) => p.x + p.width)) - x,
    height: Math.max(...panels.map((p) => p.y + p.height)) - y,
  };
}

function overlaps(a: Rect, b: Rect) {
  return (
    a.x < b.x + b.width + gap &&
    b.x < a.x + a.width + gap &&
    a.y < b.y + b.height + gap &&
    b.y < a.y + a.height + gap
  );
}

// Prefer the pointer position. If the drop would cover another board, land on
// the nearest free edge instead. Only the dragged station moves.
export function landing(panel: Rect, others: Panel[]): Point {
  const free = (p: Point) => !others.some((o) => overlaps({ ...panel, ...p }, o));
  const { x, y } = panel;
  if (free(panel)) return { x, y };
  const candidates = others.flatMap((o) => [
    { x: o.x - panel.width - gap, y },
    { x: o.x + o.width + gap, y },
    { x, y: o.y - panel.height - gap },
    { x, y: o.y + o.height + gap },
  ]);
  const distance = (p: Point) => Math.hypot(p.x - x, p.y - y);
  return candidates.filter(free).sort((a, b) => distance(a) - distance(b))[0];
}

export function arrangePanels(ids: string[], sizes: Record<string, Size>, saved: Positions) {
  const placed: Panel[] = [];
  const pending: string[] = [];
  for (const id of ids) {
    const size = sizes[id];
    if (!size) continue;
    const pos = saved[id];
    if (
      pos &&
      Number.isFinite(pos.x) &&
      Number.isFinite(pos.y) &&
      Math.abs(pos.x) <= 10000 &&
      Math.abs(pos.y) <= 10000
    ) {
      const panel = { id, ...size, x: pos.x, y: pos.y };
      if (!placed.some((p) => overlaps(panel, p))) {
        placed.push(panel);
        continue;
      }
    }
    pending.push(id);
  }
  for (const id of pending) {
    const bounds = panelBounds(placed);
    const { width, height } = sizes[id];
    placed.push({
      id,
      width,
      height,
      x: placed.length ? bounds.x + bounds.width + gap : 0,
      y: placed.length ? bounds.y + (bounds.height - height) / 2 : -height / 2,
    });
  }
  return placed;
}
