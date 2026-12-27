import type { PlanningSection } from './gvd-planning';
import type { RailwayLine } from './lines';

export const splinePlace = '113144512557419';
export const splineLineId = 'c91d3b5f-3e73-46c9-b919-40b321358eb2';

// Runtime station IDs are used for EDD. Halts, the junction and AHs are timetable points.
const points = [
  'Teriakovce',
  'TeriakovskeKlacany',
  'brekov',
  'ah-brekov',
  'Ranciska',
  'ah-prilesie',
  'povina',
  'solinky',
  'Nadezdovo',
];

// Kameňansko v2911. Graph:next from TC_platform_1 to ND1_11, 0.28 m/stud.
// [metres, rise in ‰, km/h] in survey order. Projected station spawns, platform
// centres, AH midpoints and SO3/SO2 boundary. Keep grade breaks and turnout limits.
// 100 km/h is the planning ceiling where no permanent speed data was available.
type Slice = [number, number, number];
const via91: Slice[][] = [
  [[2737.2, 0, 100]],
  [[2191.9, 0, 100]],
  [[104.3, 0, 100]],
  [[2403.2, 0, 100]],
  [[2270.7, 0, 100]],
  [[231.3, 0, 100]],
  [
    [476.73, 0, 100],
    [84, 1.43, 100],
    [39.2, -0.69, 100],
    [49, -1.9, 100],
    [99.4, 0, 100],
    [47.59, 2.04, 100],
    [39.2, 0.59, 100],
    [39.2, -0.41, 100],
    [56, -1.84, 100],
    [722.08, 0, 100],
  ],
  [
    [253.27, 0.01, 100],
    [28.56, 7.46, 100],
    [29.4, 22.21, 100],
    [33.88, 29.6, 100],
    [166.74, 30.83, 100],
    [65.1, 30.2, 100],
    [27.72, 23.38, 100],
    [25.48, 9.93, 100],
    [85.4, 1.66, 100],
    [179.18, 0, 100],
    [85.4, -1.48, 100],
    [122.85, 0.02, 100],
    [74.54, 1.7, 100],
    [333.17, -0.06, 100],
    [79.8, -1.95, 100],
    [21.56, -12.11, 100],
    [21.84, -23.12, 100],
    [68.6, -29.88, 100],
    [167.3, -30.89, 100],
    [32.9, -29.73, 100],
    [27.72, -22.91, 100],
    [26.88, -8.97, 100],
    [88.19, 0.96, 100],
    [47.6, 0, 100],
    [195.12, -0.49, 100],
    [100.2, 0, 80],
    [473.2, 0, 100],
  ],
];
// SO2/1, ND25/24, ND20/21 in the diverging position instead of ND26/23.
const lastVia92: Slice[] = [
  [102.6, 0, 80],
  [96.27, 0.92, 100],
  [95.48, 0, 100],
  [89.32, -1, 100],
  [115.36, 0, 100],
  [90.72, 1.26, 100],
  [713.97, 0, 100],
  [81.2, -1.4, 100],
  [631.08, 0, 100],
  [151.8, 0, 40],
  [406, 0, 100],
];

export function splineLine(connection: 91 | 92 = 91): RailwayLine {
  const sections: PlanningSection[] = [];
  for (const [i, leg] of via91.entries()) {
    const connector = i === via91.length - 1;
    const slices = connector && connection === 92 ? lastVia92 : leg;
    const section: PlanningSection = {
      from: points[i],
      to: points[i + 1],
      version: 1,
      source: 'Kameňansko · Spline V2 · 2911' + (connector ? ' · ' + connection : ''),
      tracks: connector ? 2 : 1,
      headwaySeconds: 0,
      segments: slices.map(([lengthM, gradientPermille, speedKmh]) => ({
        lengthM,
        gradientPermille,
        speedKmh,
      })),
    };
    sections.push(section, {
      ...section,
      from: section.to,
      to: section.from,
      segments: [...section.segments]
        .reverse()
        .map((s) => ({ ...s, gradientPermille: -s.gradientPermille })),
    });
  }
  return {
    id: splineLineId,
    placeId: splinePlace,
    name: 'Nadeždovo – Teriakovce · Spline',
    stations: [...points].reverse(),
    sections,
  };
}

export function withSplineLine(placeId: string, lines: RailwayLine[]): RailwayLine[] {
  if (placeId !== splinePlace || lines.some((l) => l.id === splineLineId)) return lines;
  return [...lines, splineLine()];
}

// Resolve timetable-only spellings as well as dispatch station IDs, without
// changing the IDs already stored on a train or on the network diagram.
function key(id: string) {
  return id
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}
const pointIds = new Map(points.map((id) => [key(id), id]));
pointIds.set('odbsolinky', 'solinky');
pointIds.set('povinaz', 'povina');
pointIds.set('brekovz', 'brekov');
export function splinePoint(id: string) {
  return pointIds.get(key(id));
}
export function splinePass(id: string) {
  const point = splinePoint(id);
  return point === 'solinky' || point === 'ah-brekov' || point === 'ah-prilesie';
}

/** Concatenate all intervening spans when an express omits a timetable point. */
export function splineSections(stations: string[], connection: 91 | 92): PlanningSection[] {
  const line = splineLine(connection);
  const indexes = stations.map((id) => points.indexOf(splinePoint(id) || ''));
  if (indexes.some((i) => i < 0)) throw new Error('Trasa nie je na trati Nadeždovo – Teriakovce.');
  return indexes.slice(1).map((b, leg) => {
    const a = indexes[leg],
      step = Math.sign(b - a);
    if (!step) throw new Error('Dva susedné body trasy sú rovnaké.');
    const spans: PlanningSection[] = [];
    for (let i = a; i !== b; i += step) {
      spans.push(line.sections!.find((s) => s.from === points[i] && s.to === points[i + step])!);
    }
    return {
      ...spans[0],
      from: stations[leg],
      to: stations[leg + 1],
      tracks: Math.min(...spans.map((s) => s.tracks)),
      segments: spans.flatMap((s) => s.segments),
    };
  });
}
