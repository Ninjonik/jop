import { z } from 'zod';
import type { PassengerBoardRow, PassengerBoardStation } from '../roblox/passenger-boards';
import { stationClaimSchema } from './claims';
import type { SessionClockSnapshot } from './clock';

export const boardGroupSchema = z.object({
  key: z.string().min(1).max(100),
  mode: z.enum(['arrivals', 'departures', 'platform']),
  track: z.string().max(20).default(''),
  capacity: z.number().int().min(1).max(100),
});
export type BoardGroup = z.infer<typeof boardGroupSchema>;
export const boardControlSchema = z.object({
  groupKey: z.string().min(1).max(100),
  mode: z.enum(['automatic', 'adjusted', 'manual']),
  selected: z.array(z.string().max(200)).max(100),
  hidden: z.array(z.string().max(200)).max(100),
});
export type BoardControl = z.infer<typeof boardControlSchema> & {
  revision: number;
  operatingDate?: string;
  updatedBy?: string;
  updatedAt?: string;
};
export const boardCommandSchema = stationClaimSchema.extend({
  operatingDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  revision: z.number().int().nonnegative(),
  control: boardControlSchema,
});
export type BoardControlView = {
  groups: BoardGroup[];
  controls: BoardControl[];
  automatic: PassengerBoardStation | null;
  clock?: SessionClockSnapshot;
  overrides?: BoardOverrides;
};
export const boardFieldCommandSchema = stationClaimSchema.extend({
  operatingDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  revision: z.number().int().nonnegative(),
  rowId: z.string().min(1).max(200),
  action: z.enum(['fields', 'hide', 'restore']).default('fields'),
  track: z.string().trim().max(20).nullable(),
  delay: z.number().int().min(0).max(1440).nullable(),
});
export type BoardFieldOverride = {
  rowId: string;
  track: string | null;
  delay: number | null;
  hidden?: boolean;
};
export type BoardOverrides = {
  revision: number;
  operatingDate: string;
  entries: BoardFieldOverride[];
  updatedAt?: string;
  updatedBy?: string;
};
export function dailyBoardControl(control: BoardControl, date: string): BoardControl {
  return control.operatingDate === date
    ? control
    : { ...control, mode: 'automatic', selected: [], hidden: [] };
}
/** These locks affect passenger information only, never EDD or physical railway state. */
export function boardVisitId(rowId: string) {
  return rowId.replace(/:(arrivals|departures)$/, '');
}
export function applyBoardOverrides(
  station: PassengerBoardStation,
  overrides?: BoardOverrides,
  date?: string,
  includeHidden = false,
): PassengerBoardStation {
  if (!overrides || overrides.operatingDate !== date) return station;
  const project = (rows: PassengerBoardRow[]) =>
    rows
      .filter(
        (row) =>
          includeHidden ||
          !overrides.entries.some(
            (entry) => entry.hidden && boardVisitId(entry.rowId) === boardVisitId(row.id),
          ),
      )
      .map((row) => {
        const override = overrides.entries.find((entry) => entry.rowId === row.id);
        if (!override) return row;
        const delay = override.delay ?? row.delay;
        return {
          ...row,
          track: override.track ?? row.track,
          delay,
          expectedMinute: row.expectedMinute + delay - row.delay,
        };
      })
      .sort((a, b) => a.expectedMinute - b.expectedMinute || a.id.localeCompare(b.id));
  return {
    ...station,
    arrivals: project(station.arrivals),
    departures: project(station.departures),
  };
}
export function boardRows(
  station: PassengerBoardStation,
  group: BoardGroup,
  control?: BoardControl,
): PassengerBoardRow[] {
  const source = group.mode === 'arrivals' ? station.arrivals : station.departures;
  const eligible = source.filter(
    (row) => group.mode !== 'platform' || (!row.cancelled && row.track === group.track),
  );
  // An actual train at this platform takes precedence over an earlier unconfirmed
  // timetable service. Otherwise show the next planned/forecast departure.
  if (group.mode === 'platform')
    eligible.sort(
      (a, b) => Number(b.atStation) - Number(a.atStation) || a.expectedMinute - b.expectedMinute,
    );
  if (!control || control.mode === 'automatic') return eligible.slice(0, group.capacity);
  const hidden = new Set(control.hidden);
  const available = eligible.filter((row) => !hidden.has(row.id));
  const chosen = control.selected.flatMap((id) => available.find((row) => row.id === id) || []);
  const rows =
    control.mode === 'manual'
      ? chosen
      : [...chosen, ...available.filter((row) => !control.selected.includes(row.id))];
  return rows.slice(0, group.capacity);
}
