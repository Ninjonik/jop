import type { PlanningSection } from './gvd-planning';
import type { RailwayLine } from './lines';
import {
  kolarovoPoints,
  kolarovoStart,
  kolarovoSurvey,
  toKolarovo,
  toNadezdovo,
} from './spline-kolarovo';

export const splinePlace = '113144512557419';
export const splineLineId = 'c91d3b5f-3e73-46c9-b919-40b321358eb2';

// Runtime station IDs are used for EDD. Halts, the junction and AHs are timetable points.
const northPoints = [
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

// Keep the original ID and order stable for already saved trains and TPV layouts.
export const kolarovoLineId = '0cdc479a-c4e6-40c3-8db6-28f77b6c8abf';
export const throughLineId = '9c947b0f-1f93-49d2-b9d0-81d16c62b76c';
const points = [...northPoints, ...kolarovoPoints.slice(1)];
const profiles = [
  {
    id: splineLineId,
    name: 'Nadeždovo – Teriakovce · Spline',
    stations: [...northPoints].reverse(),
  },
  { id: kolarovoLineId, name: 'Nadeždovo – Kolárovo · Spline', stations: kolarovoPoints },
  { id: throughLineId, name: 'Teriakovce – Kolárovo · Spline', stations: points },
];
export function isSplineLine(id?: string) {
  return profiles.some((p) => p.id === id);
}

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

// TrackSpeedSign boards projected onto the two selected Spline paths (metres
// from the start of TC_platform_1). The visible face determines direction.
// The 40 at SO_KL is for Klenov. It is not on either of these paths.
// In travel order. On the bridge line (91) the 80/100 boards are paired.
// On 92 the 80 starts at the end of SO1 (survey 11957.71, joined to the
// turnout boundary to avoid a 1 cm gap) and ends at PV_21 on the way out.
function speedBoards(connection: 91 | 92, reverse: boolean): [number, number][] {
  return reverse
    ? [
        [connection === 91 ? 12492.25 : 11805.15, 100],
        [11099.53, 80],
        [10657.71, 100],
        [8410.19, 70],
        [7275.65, 100],
        [4060.38, 80],
        [3551.87, 100],
      ]
    : [
        [751.24, 100],
        [3551.78, 80],
        [4057.46, 100],
        [7275.57, 70],
        [8410.08, 100],
        [10657.63, 80],
        [11099.34, 100],
        [connection === 91 ? 12492.24 : 11957.7, 80],
      ];
}

// Keep the tighter of the posted speed and the JOP route through the points.
// Split in both directions at actual board locations, even within a grade.
function speedProfile(
  slices: Slice[],
  start: number,
  signs: [number, number][],
  initialLimit: number,
  reverse: boolean,
) {
  const segments: PlanningSection['segments'] = [];
  let position = start;
  for (const [length, gradient, routeLimit] of slices) {
    const end = Math.round((position + length) * 100) / 100;
    const cuts = signs
      .map(([x]) => x)
      .filter((x) => x > position && x < end)
      .sort((a, b) => a - b);
    for (const to of [...cuts, end]) {
      const mid = (position + to) / 2;
      let limit = initialLimit;
      for (const [at, speed] of signs) {
        if (reverse ? mid < at : mid > at) limit = speed;
        else break;
      }
      segments.push({
        lengthM: Math.round((to - position) * 100) / 100,
        gradientPermille: reverse ? -gradient : gradient,
        speedKmh: Math.min(routeLimit, limit),
      });
      position = to;
    }
  }
  return reverse ? segments.reverse() : segments;
}

function northSections(connection: 91 | 92) {
  const sections: PlanningSection[] = [];
  let start = 264.1;
  for (const [i, leg] of via91.entries()) {
    const connector = i === via91.length - 1;
    const slices = connector && connection === 92 ? lastVia92 : leg;
    const section: PlanningSection = {
      from: northPoints[i],
      to: northPoints[i + 1],
      version: 2,
      source:
        'Kameňansko · Spline V2 · 2911 · TrackSpeedSign / JOP' +
        (connector ? ' · ' + connection : ''),
      tracks: connector ? 2 : 1,
      headwaySeconds: 0,
      segments: speedProfile(slices, start, speedBoards(connection, false), 100, false),
    };
    sections.push(section, {
      ...section,
      from: section.to,
      to: section.from,
      segments: speedProfile(slices, start, speedBoards(connection, true), 80, true),
    });
    start = Math.round((start + slices.reduce((sum, [length]) => sum + length, 0)) * 100) / 100;
  }
  return sections;
}

function kolarovoSections() {
  const sections: PlanningSection[] = [];
  let start = kolarovoStart;
  for (const [i, slices] of kolarovoSurvey.entries()) {
    const section: PlanningSection = {
      from: kolarovoPoints[i],
      to: kolarovoPoints[i + 1],
      version: 1,
      source: 'Kameňansko · Spline V2 · 2911 · ND1 – CY1 – VE1 – KO1 · TrackSpeedSign / JOP',
      tracks: i === 0 ? 2 : 1,
      headwaySeconds: 0,
      segments: speedProfile(slices, start, toKolarovo, 80, false),
    };
    sections.push(section, {
      ...section,
      from: section.to,
      to: section.from,
      segments: speedProfile(slices, start, toNadezdovo, 80, true),
    });
    start = Math.round((start + slices.reduce((sum, [length]) => sum + length, 0)) * 100) / 100;
  }
  return sections;
}

export function splineLine(connection: 91 | 92 = 91, id = splineLineId): RailwayLine {
  const profile = profiles.find((p) => p.id === id);
  if (!profile) throw new Error('Neznáma trať Spline.');
  const sections = [
    ...(id === kolarovoLineId ? [] : northSections(connection)),
    ...(id === splineLineId ? [] : kolarovoSections()),
  ];
  return {
    id,
    placeId: splinePlace,
    name: profile.name,
    stations: [...profile.stations],
    sections,
  };
}

export function withSplineLine(placeId: string, lines: RailwayLine[]): RailwayLine[] {
  if (placeId !== splinePlace) return lines;
  const missing = profiles.filter((p) => !lines.some((l) => l.id === p.id));
  return missing.length ? [...lines, ...missing.map((p) => splineLine(91, p.id))] : lines;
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
pointIds.set('odbchym', 'Chym');
for (const halt of ['vadan', 'mytna', 'stefanovo']) pointIds.set(halt + 'z', halt);
export function splinePoint(id: string) {
  return pointIds.get(key(id));
}
export function splinePass(id: string) {
  const point = splinePoint(id);
  return (
    point === 'solinky' || point === 'Chym' || point === 'ah-brekov' || point === 'ah-prilesie'
  );
}

export function splineSpan(from: string, to: string) {
  const a = points.indexOf(splinePoint(from) || ''),
    b = points.indexOf(splinePoint(to) || '');
  if (a < 0 || b < 0 || a === b) return [];
  const path = points.slice(Math.min(a, b), Math.max(a, b) + 1);
  return a > b ? path.reverse() : path;
}
export function splineProfileFor(stations: string[]) {
  const ids = stations.map((id) => splinePoint(id));
  return stations.length >= 2
    ? profiles.find((p) => ids.every((id) => id && p.stations.includes(id)))?.id
    : undefined;
}
export function usesConnector(stations: string[]) {
  const ids = stations.map((id) => points.indexOf(splinePoint(id) || ''));
  const split = points.indexOf('Nadezdovo');
  return ids.some((i) => i >= 0 && i < split) && ids.some((i) => i >= split);
}

/** Concatenate all intervening spans when an express omits a timetable point. */
export function splineSections(
  stations: string[],
  connection: 91 | 92,
  lineId = throughLineId,
): PlanningSection[] {
  const line = splineLine(connection, lineId);
  const indexes = stations.map((id) => line.stations.indexOf(splinePoint(id) || ''));
  if (indexes.some((i) => i < 0)) throw new Error('Trasa nie je na vybranej trati Spline.');
  return indexes.slice(1).map((b, leg) => {
    const a = indexes[leg],
      step = Math.sign(b - a);
    if (!step) throw new Error('Dva susedné body trasy sú rovnaké.');
    const spans: PlanningSection[] = [];
    for (let i = a; i !== b; i += step) {
      spans.push(
        line.sections!.find(
          (s) => s.from === line.stations[i] && s.to === line.stations[i + step],
        )!,
      );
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
