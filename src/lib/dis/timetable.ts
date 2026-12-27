import { z } from 'zod';
import { parseCompactClock } from './clock';
import { calendarsOverlap, planningSchema } from './gvd-planning';
import { splineStock } from './spline-stock';
import { trainCategorySchema } from './train-categories';

export const clockSchema = z
  .string()
  .regex(/^([01]\d|2[0-3]):[0-5]\d(?::30)?$/, 'Čas musí mať formát HH:mm alebo HH:mm:30.');
export const stopSchema = z.object({
  station: z.string().trim().min(1).max(128),
  arrival: clockSchema,
  departure: clockSchema,
  track: z.string().trim().max(16).default(''),
  notes: z.string().trim().max(500).optional(),
  dwell: z.number().optional(),
  kilometer: z.number().min(0).max(100000).optional(),
  speedLimit: z.number().int().min(1).max(300).optional(),
  kind: z.enum(['stop', 'pass', 'operational']).optional(),
  lockArrival: z.boolean().optional(),
  lockDeparture: z.boolean().optional(),
});
/** Endpoint events are implicit; persisted stops still contain both clocks. */
export function completeEndpointTimes(stops: z.infer<typeof stopSchema>[]) {
  return stops.map((stop, index) => {
    const arrival =
      typeof stop.arrival === 'string' ? parseCompactClock(stop.arrival) : stop.arrival;
    const departure =
      typeof stop.departure === 'string' ? parseCompactClock(stop.departure) : stop.departure;
    return {
      ...stop,
      arrival: index === 0 && !arrival ? departure : arrival,
      departure: index === stops.length - 1 && !departure ? arrival : departure,
    };
  });
}
export const timetableSchema = z.object({
  trainNumber: z.string().trim().min(1).max(32),
  trainType: trainCategorySchema,
  maxSpeed: z.number().int().min(1).max(300),
  trainLength: z.number().int().min(1).max(1000),
  stops: z.preprocess(
    (value) =>
      Array.isArray(value) && value.every((stop) => stop && typeof stop === 'object')
        ? completeEndpointTimes(value as z.infer<typeof stopSchema>[])
        : value,
    z.array(stopSchema).min(2).max(100),
  ),
  nextTrainId: z.string().max(36).optional(),
  notes: z.string().trim().max(1000).optional(),
  planning: planningSchema.optional(),
});
export type TimetableInput = z.infer<typeof timetableSchema>;
export type Timetable = TimetableInput & { $id: string; $updatedAt?: string; sessionId?: string };
export type TimedStop = z.infer<typeof stopSchema> & {
  arrivalMinute: number;
  departureMinute: number;
};
export type Conflict = {
  kind: 'track' | 'section';
  trains: string[];
  location: string;
  message: string;
};
export type ConflictReport = { conflicts: Conflict[]; warnings: Conflict[] };

export const stationKey = (station: string) =>
  station.trim().normalize('NFC').toLocaleLowerCase('sk');
export const clockMinutes = (time: string) =>
  Number(time.slice(0, 2)) * 60 +
  Number(time.slice(3, 5)) +
  (time.length === 8 ? Number(time.slice(6, 8)) / 60 : 0);
export const formatDwell = (minutes: number) =>
  `${Math.floor(minutes)}${minutes % 1 >= 0.5 ? '⁵' : ''}`;

/** Railway booklet notation: repeat the hour only when it changes in this column. */
export function formatBookletClock(time: string, previous?: string) {
  const hour = time.slice(0, 2);
  return `${!previous || previous.slice(0, 2) !== hour ? `${Number(hour)} ` : ''}${time.slice(3, 5)}${time.length === 8 ? '⁵' : ''}`;
}
export function alignClockMinute(time: string, reference: number) {
  const minute = clockMinutes(time);
  return minute + Math.round((reference - minute) / 1440) * 1440;
}

export function formatMinute(minute: number) {
  const time = (((Math.round(minute * 2) / 2) % 1440) + 1440) % 1440;
  return `${String(Math.floor(time / 60)).padStart(2, '0')}:${String(Math.floor(time % 60)).padStart(2, '0')}${time % 1 ? ':30' : ''}`;
}

// Stops are ordered. A decreasing clock is the next day, never a reordering of stops.
export function unfoldStops(stops: TimetableInput['stops']): TimedStop[] {
  let previous = -1;
  let day = 0;
  return completeEndpointTimes(stops).map((stop) => {
    let arrival = clockMinutes(stop.arrival) + day;
    if (arrival < previous) {
      day += 1440;
      arrival += 1440;
    }
    let departure = clockMinutes(stop.departure) + day;
    if (departure < arrival) {
      day += 1440;
      departure += 1440;
    }
    previous = departure;
    return {
      ...stop,
      dwell: departure - arrival,
      arrivalMinute: arrival,
      departureMinute: departure,
    };
  });
}

export function normalizeTimetable(input: unknown): TimetableInput {
  const parsed = timetableSchema.parse(input);
  if (parsed.planning?.consist) {
    const stock = splineStock(parsed.planning.consist);
    parsed.trainLength = stock.lengthM;
    parsed.maxSpeed = Math.min(stock.profile.maxSpeedKmh, parsed.maxSpeed);
  }
  const stops = unfoldStops(parsed.stops);
  if (stops.at(-1)!.departureMinute - stops[0].arrivalMinute >= 1440) {
    throw new Error(
      'Grafikon musí trvať menej než 24 hodín. Skontrolujte poradie a časy zastavení.',
    );
  }
  return {
    ...parsed,
    stops: stops.map((stop, index) => ({
      ...parsed.stops[index],
      station: stop.station,
      arrival: stop.arrival,
      departure: stop.departure,
      track: stop.track,
      dwell: stop.dwell,
      ...(stop.kilometer !== undefined ? { kilometer: stop.kilometer } : {}),
      ...(stop.speedLimit !== undefined ? { speedLimit: stop.speedLimit } : {}),
      ...(stop.notes !== undefined ? { notes: stop.notes } : {}),
    })),
  };
}

export function timetableWindowsOverlap(
  aStart: number,
  aEnd: number,
  bStart: number,
  bEnd: number,
  a?: TimetableInput['planning'],
  b?: TimetableInput['planning'],
) {
  // Daily schedules also interact with yesterday's / tomorrow's service across midnight.
  return [-1440, 0, 1440].some(
    (offset) =>
      aStart < Math.max(bEnd, bStart + 1) + offset &&
      bStart + offset < Math.max(aEnd, aStart + 1) &&
      calendarsOverlap(a, b, offset / 1440),
  );
}

export function checkTimetableConflicts(
  candidate: TimetableInput,
  others: TimetableInput[],
): ConflictReport {
  const result: ConflictReport = { conflicts: [], warnings: [] };
  const stops = unfoldStops(candidate.stops);
  for (const other of others) {
    const otherStops = unfoldStops(other.stops);
    for (const stop of stops)
      for (const peer of otherStops) {
        if (
          stationKey(stop.station) === stationKey(peer.station) &&
          !!stop.track &&
          !!peer.track &&
          stationKey(stop.track) === stationKey(peer.track) &&
          timetableWindowsOverlap(
            stop.arrivalMinute,
            stop.departureMinute,
            peer.arrivalMinute,
            peer.departureMinute,
            candidate.planning,
            other.planning,
          )
        ) {
          result.conflicts.push({
            kind: 'track',
            trains: [candidate.trainNumber, other.trainNumber],
            location: stop.station,
            message: `${candidate.trainNumber} a ${other.trainNumber}: súbežné obsadenie koľaje ${stop.track} v stanici ${stop.station} (${stop.arrival}–${stop.departure} / ${peer.arrival}–${peer.departure}).`,
          });
        }
      }
    for (let index = 1; index < stops.length; index++)
      for (let peerIndex = 1; peerIndex < otherStops.length; peerIndex++) {
        const from = stops[index - 1],
          to = stops[index],
          peerFrom = otherStops[peerIndex - 1],
          peerTo = otherStops[peerIndex];
        const sameSection =
          [stationKey(from.station), stationKey(to.station)].sort().join('\0') ===
          [stationKey(peerFrom.station), stationKey(peerTo.station)].sort().join('\0');
        if (
          sameSection &&
          timetableWindowsOverlap(
            from.departureMinute,
            to.arrivalMinute,
            peerFrom.departureMinute,
            peerTo.arrivalMinute,
            candidate.planning,
            other.planning,
          )
        ) {
          result.warnings.push({
            kind: 'section',
            trains: [candidate.trainNumber, other.trainNumber],
            location: `${from.station} – ${to.station}`,
            message: `${candidate.trainNumber} a ${other.trainNumber}: súbežné jazdy v úseku ${from.station} – ${to.station}. Overte traťovú koľaj a medzidobie.`,
          });
        }
      }
  }
  return result;
}

/** Move every stop by the same minute delta, preserving midnight rollover. */
export function shiftTimetable(timetable: TimetableInput, minutes: number): TimetableInput {
  return {
    ...timetable,
    stops: completeEndpointTimes(timetable.stops).map((stop) => ({
      ...stop,
      arrival: formatMinute(clockMinutes(stop.arrival) + minutes),
      departure: formatMinute(clockMinutes(stop.departure) + minutes),
    })),
  };
}

/** An origin has only departure, a terminus only arrival; pass points share a clock. */
export function changeStopTime(
  train: TimetableInput,
  index: number,
  field: 'arrival' | 'departure',
  time: string,
): TimetableInput {
  if (timeLocked(train, index, field)) return train;
  return {
    ...train,
    stops: train.stops.map((stop, i) =>
      i === index
        ? {
            ...stop,
            [field]: time,
            ...(index === 0 && field === 'departure' ? { arrival: time } : {}),
            ...(index === train.stops.length - 1 && field === 'arrival' ? { departure: time } : {}),
            ...(stop.kind === 'pass' ? { arrival: time, departure: time } : {}),
          }
        : stop,
    ),
  };
}

export type ClockField = 'arrival' | 'departure';

export function sharedClock(train: TimetableInput, index: number) {
  return index === 0 || index === train.stops.length - 1 || train.stops[index].kind === 'pass';
}

export function timeLocked(train: TimetableInput, index: number, field: ClockField) {
  const stop = train.stops[index];
  return !!(sharedClock(train, index)
    ? stop.lockArrival || stop.lockDeparture
    : field === 'arrival'
      ? stop.lockArrival
      : stop.lockDeparture);
}

/** Preview and commit use the same event bounds, including overnight services.
 * A linked edit shifts a contiguous run of events up to the first fixed clock.
 * Arrival and departure are a single event at endpoints and pass points. */
export function dragTimetablePoint(
  train: TimetableInput,
  index: number,
  field: 'arrival' | 'departure',
  requested: number,
  onward: boolean,
) {
  const stops = unfoldStops(train.stops);
  const stop = stops[index];
  const paired = sharedClock(train, index);
  const minute = field === 'arrival' ? stop.arrivalMinute : stop.departureMinute;
  const times = stops.flatMap((s) => [s.arrivalMinute, s.departureMinute]);
  const start = index * 2 + (paired || field === 'arrival' ? 0 : 1);
  const end = onward ? times.length : start + (paired ? 2 : 1);
  let until = start;
  while (
    until < end &&
    !timeLocked(train, Math.floor(until / 2), until % 2 ? 'departure' : 'arrival')
  )
    until++;
  const duration = times.at(-1)! - times[0];
  const min = start
    ? times[start - 1] - times[start]
    : until < times.length
      ? duration - 1439.5
      : -1440;
  const max =
    until < times.length ? times[until] - times[until - 1] : start ? 1439.5 - duration : 1440;
  const delta =
    until === start || !Number.isFinite(duration) || duration >= 1440
      ? 0
      : Math.max(min, Math.min(max, Math.round(requested * 2) / 2));
  const offset = (i: number, event: ClockField) => {
    const position = 2 * i + (event === 'departure' ? 1 : 0);
    return position >= start && position < until ? delta : 0;
  };
  const updated = {
    ...train,
    stops: train.stops.map((item, i) => {
      if (i < index || 2 * i >= until || !delta) return item;
      return {
        ...item,
        ...(offset(i, 'arrival') ? { arrival: formatMinute(stops[i].arrivalMinute + delta) } : {}),
        ...(offset(i, 'departure')
          ? { departure: formatMinute(stops[i].departureMinute + delta) }
          : {}),
      };
    }),
  };
  return { updated, delta, offset, time: formatMinute(minute + delta) };
}
