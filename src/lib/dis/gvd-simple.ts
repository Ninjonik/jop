import { newPlanning } from './gvd-planning';
import type { RailwayLine } from './lines';
import { isSplineLine, splinePass } from './spline-line';
import {
  clockMinutes,
  clockSchema,
  normalizeTimetable,
  shiftTimetable,
  type TimetableInput,
} from './timetable';
import { isFreightTrain } from './train-progress';

/** Preserve explicit Spline estimates. Legacy daily trains remain manual. */
export function dailyTimetable(train: TimetableInput): TimetableInput {
  return {
    ...train,
    stops: train.stops.map((stop, index) => ({
      ...stop,
      ...(index === 0 ? { arrival: stop.departure } : {}),
      ...(index === train.stops.length - 1 ? { departure: stop.arrival } : {}),
    })),
    planning: {
      ...(train.planning || newPlanning()),
      daily: true,
      mode: train.planning?.consist ? train.planning.mode : 'manual',
      calculationFingerprint: train.planning?.consist
        ? train.planning.calculationFingerprint
        : undefined,
    },
  };
}

export function applyMeasuredRoute(
  train: TimetableInput,
  line: RailwayLine,
  start: string,
): TimetableInput {
  clockSchema.parse(start);
  const stops = line.measuredStops;
  if (!stops) {
    // No invented travel times: an unmeasured route starts with editable equal clocks.
    return dailyTimetable({
      ...train,
      planning: {
        ...(train.planning || newPlanning()),
        lineId: line.id,
        mode: 'manual',
        calculationFingerprint: undefined,
      },
      stops: line.stations.map((station, i) => ({
        station,
        ...(isSplineLine(line.id) &&
        i > 0 &&
        i < line.stations.length - 1 &&
        (splinePass(station) || isFreightTrain(train.trainType))
          ? { kind: 'pass' as const }
          : {}),
        arrival: start,
        departure: start,
        track: '',
      })),
    });
  }
  const template = normalizeTimetable({
    ...train,
    trainNumber: train.trainNumber || 'template',
    stops,
  });
  const shifted = shiftTimetable(template, clockMinutes(start) - clockMinutes(stops[0].departure));
  return dailyTimetable({
    ...train,
    planning: {
      ...(train.planning || newPlanning()),
      lineId: line.id,
      mode: 'manual',
      calculationFingerprint: undefined,
    },
    stops: shifted.stops.map((stop) => ({
      ...stop,
      lockArrival: undefined,
      lockDeparture: undefined,
    })),
  });
}
