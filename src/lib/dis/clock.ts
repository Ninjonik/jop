const bratislava = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/Bratislava',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
});
/** Offset civil timetable time, including date rollover, without changing real deadlines. */
export function operatingClockParts(offsetMinutes = 0, now = Date.now()) {
  const parts = Object.fromEntries(
    bratislava.formatToParts(new Date(now)).map((part) => [part.type, part.value]),
  );
  const civil = new Date(
    Date.UTC(
      Number(parts.year),
      Number(parts.month) - 1,
      Number(parts.day),
      Number(parts.hour),
      Number(parts.minute),
      Number(parts.second),
    ) +
      offsetMinutes * 60000,
  );
  const time = civil.toISOString().slice(11, 19);
  return {
    date: civil.toISOString().slice(0, 10),
    time,
    minuteTime: time.slice(0, 5),
    secondOfDay: civil.getUTCHours() * 3600 + civil.getUTCMinutes() * 60 + civil.getUTCSeconds(),
  };
}
export function currentBratislavaTime(offsetMinutes = 0, now = Date.now()) {
  return operatingClockParts(offsetMinutes, now).minuteTime;
}
export type SessionClockSnapshot = {
  sessionId: string;
  offsetMinutes: number;
  configured: boolean;
  gameClock?: GameClockSettings;
  gameSecondOfDay?: number;
  serverUnixMs: number;
  date: string;
  time: string;
  secondOfDay: number;
};

export function parseCompactClock(value: string): string {
  const text = value.trim();
  // Half-minute booklet notation, six digit entry and a one-digit hour.
  const half = text.match(/^(\d{3,4}|\d{1,2}[:.]\d{2})(?:⁵|[.,]5)$/);
  if (half) return parseCompactClock(half[1]) + ':30';
  const seconds = text.match(/^(\d{1,2}):?(\d{2}):?(00|30)$/);
  if (seconds)
    return seconds[1].padStart(2, '0') + ':' + seconds[2] + (seconds[3] === '30' ? ':30' : '');
  const compact = text.replace('.', ':');
  if (/^\d{3,4}$/.test(compact)) {
    const p = compact.padStart(4, '0');
    return `${p.slice(0, 2)}:${p.slice(2)}`;
  }
  if (/^\d{1,2}:\d{2}$/.test(compact)) return compact.padStart(5, '0');
  return value;
}

export type GameClockSettings = {
  mode: 'operating' | 'independent' | 'fixed' | 'unchanged';
  offsetMinutes: number;
  secondOfDay: number;
};
export const defaultGameClock: GameClockSettings = {
  mode: 'operating',
  offsetMinutes: 0,
  secondOfDay: 21600,
};
export function gameClockSecond(
  settings: GameClockSettings,
  operatingOffset: number,
  now = Date.now(),
) {
  if (settings.mode === 'unchanged') return undefined;
  if (settings.mode === 'fixed') return settings.secondOfDay;
  return operatingClockParts(
    settings.mode === 'independent' ? settings.offsetMinutes : operatingOffset,
    now,
  ).secondOfDay;
}
/** Set a desired civil HH:mm for today, without changing any GVD timestamps. */
export function offsetForTarget(target: string, now = Date.now(), day = 0) {
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(target)) throw new Error('Čas musí mať formát HH:mm.');
  const real = operatingClockParts(0, now).minuteTime;
  const minutes = (value: string) => Number(value.slice(0, 2)) * 60 + Number(value.slice(3));
  return minutes(target) - minutes(real) + day * 1440;
}
