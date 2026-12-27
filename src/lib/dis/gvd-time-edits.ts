import { parseCompactClock } from './clock';
import {
  alignClockMinute,
  changeStopTime,
  clockMinutes,
  clockSchema,
  dragTimetablePoint,
  formatMinute,
  sharedClock,
  timeLocked,
  type ClockField,
  type TimetableInput,
} from './timetable';

export type TimeColumn = ClockField | 'dwell';

export function validStep(value: number) {
  return Number.isInteger(value * 2) && Math.abs(value) <= 1440;
}
export function timeValue(train: TimetableInput, index: number, field: TimeColumn) {
  const stop = train.stops[index];
  if (field !== 'dwell') return stop[field];
  return (clockMinutes(stop.departure) - clockMinutes(stop.arrival) + 1440) % 1440;
}
export function toggleClock(train: TimetableInput, index: number, field: ClockField) {
  const locked = !timeLocked(train, index, field);
  const pair = sharedClock(train, index);
  return {
    ...train,
    stops: train.stops.map((s, i) =>
      i === index
        ? {
            ...s,
            ...(field === 'arrival' || pair ? { lockArrival: locked } : {}),
            ...(field === 'departure' || pair ? { lockDeparture: locked } : {}),
          }
        : s,
    ),
  };
}
function moveTime(
  train: TimetableInput,
  index: number,
  field: ClockField,
  minutes: number,
  onward: boolean,
) {
  if (
    !validStep(minutes) ||
    train.stops.some(
      (s) =>
        !clockSchema.safeParse(s.arrival).success || !clockSchema.safeParse(s.departure).success,
    )
  )
    throw new Error('Skontrolujte časy a posun po polminútach.');
  const result = dragTimetablePoint(train, index, field, minutes, onward);
  if (result.delta !== minutes)
    throw new Error('Posun by prekročil susedný alebo uzamknutý čas. Časy ostali nezmenené.');
  return result.updated;
}

export function shiftFromStop(train: TimetableInput, index: number, minutes: number) {
  return moveTime(train, index, 'arrival', minutes, true);
}

/** Commit one complete field as one undoable change. Keep free entry for
 * hand-built schedules where neighbouring cells may still be unfinished. */
export function editTime(
  train: TimetableInput,
  index: number,
  field: TimeColumn,
  input: string,
  onward: boolean,
) {
  const stop = train.stops[index];
  const clock = field === 'arrival' ? 'arrival' : 'departure';
  if (timeLocked(train, index, clock)) throw new Error('Najprv odomknite čas.');
  const constrained = onward || train.stops.some((s) => s.lockArrival || s.lockDeparture);
  if (field === 'dwell') {
    const minutes = Number(input.trim().replace(',', '.').replace('⁵', '.5'));
    if (
      !input.trim() ||
      !validStep(minutes) ||
      minutes < 0 ||
      minutes >= 1440 ||
      sharedClock(train, index) ||
      !clockSchema.safeParse(stop.arrival).success
    )
      throw new Error('Zadajte nezáporný pobyt po polminútach.');
    return constrained
      ? moveTime(
          train,
          index,
          'departure',
          minutes - Number(timeValue(train, index, 'dwell')),
          onward,
        )
      : changeStopTime(
          train,
          index,
          'departure',
          formatMinute(clockMinutes(stop.arrival) + minutes),
        );
  }
  const time = parseCompactClock(input);
  if (!clockSchema.safeParse(time).success)
    throw new Error('Čas zadajte napr. 0830 alebo 08:30:30.');
  if (!constrained || !clockSchema.safeParse(stop[field]).success)
    return changeStopTime(train, index, field, time);
  const previous = clockMinutes(stop[field]);
  return moveTime(train, index, field, alignClockMinute(time, previous) - previous, onward);
}

export function stepTime(
  train: TimetableInput,
  index: number,
  field: TimeColumn,
  minutes: number,
  onward: boolean,
) {
  if (
    field === 'dwell' &&
    (sharedClock(train, index) || Number(timeValue(train, index, field)) + minutes < 0)
  )
    throw new Error('Zadajte nezáporný pobyt po polminútach.');
  return moveTime(train, index, field === 'arrival' ? 'arrival' : 'departure', minutes, onward);
}

/** Apply as one transaction, using the shifted arrival for each following stop. */
export function setDwells(train: TimetableInput, start: number, minutes: number) {
  if (!validStep(minutes) || minutes < 0 || minutes >= 1440)
    throw new Error('Zadajte nezáporný pobyt po polminútach.');
  let next = train;
  for (let i = Math.max(start, 1); i < train.stops.length - 1; i++) {
    if (sharedClock(train, i) || timeLocked(train, i, 'departure')) continue;
    next = editTime(next, i, 'dwell', String(minutes), true);
  }
  return next;
}

/** Multi-cell paste is explicit, never rippled, and skips fixed events. */
export function pasteCells(
  train: TimetableInput,
  index: number,
  field: ClockField | 'track' | 'notes',
  text: string,
) {
  const keys = ['arrival', 'departure', 'track', 'notes'] as const;
  const start = keys.indexOf(field);
  const stops = train.stops.map((s) => ({ ...s }));
  const rows = text.replace(/\r?\n$/, '').split(/\r?\n/);
  if (index + rows.length > stops.length) throw new Error('Najprv pridajte chýbajúce riadky.');
  rows.forEach((line, r) => {
    const i = index + r;
    const stop = stops[i];
    line.split('\t').forEach((value, c) => {
      const key = keys[start + c];
      if (!key) return;
      if (key === 'track' || key === 'notes') {
        stop[key] = value;
        return;
      }
      if (
        timeLocked(train, i, key) ||
        (i === 0 && key === 'arrival') ||
        (i > 0 && key === 'departure' && sharedClock(train, i))
      )
        return;
      const time = parseCompactClock(value);
      if (!clockSchema.safeParse(time).success)
        throw new Error('Čas zadajte napr. 0830 alebo 08:30:30.');
      stop[key] = time;
      if (sharedClock(train, i)) stop.arrival = stop.departure = time;
    });
  });
  return { ...train, stops };
}
