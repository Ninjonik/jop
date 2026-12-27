import { newPlanning } from './gvd-planning';
import { applyRunningTimes, calculateRunningTimes } from './gvd-running-times';
import type { RailwayLine } from './lines';
import { isSplineLine, splinePass, splineSections } from './spline-line';
import { consistSchema, splineStock, type Consist } from './spline-stock';
import {
  clockMinutes,
  clockSchema,
  completeEndpointTimes,
  formatMinute,
  normalizeTimetable,
  unfoldStops,
  type TimetableInput,
} from './timetable';

export function withConsist(
  train: TimetableInput,
  consist: Consist,
  maxSpeed: number,
): TimetableInput {
  if (!consistSchema.safeParse(consist).success)
    throw new Error('Skontrolujte zostavu a dĺžku vlaku (najviac 1 000 m).');
  if (!Number.isInteger(maxSpeed) || maxSpeed < 1 || maxSpeed > 100)
    throw new Error('Zadajte rýchlosť od 1 do 100 km/h.');
  const stock = splineStock(consist);
  return {
    ...train,
    trainLength: stock.lengthM,
    maxSpeed,
    planning: {
      ...(train.planning || { ...newPlanning(), daily: true }),
      consist,
      stock: undefined,
      mode: 'manual',
      calculationFingerprint: undefined,
    },
  };
}

export function splinePattern(
  line: RailwayLine,
  reverse: boolean,
  start: string,
  dwell: number,
  passes: readonly string[] = [],
) {
  if (!clockSchema.safeParse(start).success) throw new Error('Skontrolujte čas prvého odchodu.');
  if (!Number.isInteger(dwell * 2) || dwell < 0 || dwell > 60)
    throw new Error('Zadajte pobyt od 0 do 60 minút po polminútach.');
  const route = reverse ? [...line.stations].reverse() : line.stations;
  let minute = clockMinutes(start);
  return route.map((station, i) => {
    const pass = i > 0 && i < route.length - 1 && (splinePass(station) || passes.includes(station));
    const arrival = formatMinute(minute);
    if (!pass && i > 0 && i < route.length - 1) minute += dwell;
    return {
      station,
      arrival,
      departure: formatMinute(minute),
      track: '',
      kind: pass ? ('pass' as const) : ('stop' as const),
    };
  });
}

export function sectionsForTrain(train: TimetableInput, line?: RailwayLine) {
  if (line && isSplineLine(line.id) && train.planning?.consist)
    return splineSections(
      train.stops.map((s) => s.station),
      train.planning.consist.connection,
      line.id,
    );
  if (!line?.sections?.length)
    throw new Error('Vyberte trať so smerovým profilom alebo uložte iba súpravu.');
  return line.sections;
}

/** Calculate a new draft. Saving remains a separate, authenticated operation. */
export function estimateJourney(
  draft: TimetableInput,
  line: RailwayLine | undefined,
  margin: number,
) {
  if (!Number.isFinite(margin) || margin < 0 || margin > 50)
    throw new Error('Zadajte prirážku od 0 do 50 %.');
  if (!draft.planning?.consist || !line) throw new Error('Vyberte súpravu a trať.');
  const completed = completeEndpointTimes(draft.stops);
  if (
    completed.length < 2 ||
    completed.some(
      (s) =>
        !s.station ||
        !clockSchema.safeParse(s.arrival).success ||
        !clockSchema.safeParse(s.departure).success,
    )
  )
    throw new Error('Skontrolujte dopravné body a časy v návrhu.');
  const train: TimetableInput = {
    ...draft,
    stops: completed,
    planning: { ...draft.planning, lineId: line.id, mode: 'estimated', allowancePercent: margin },
  };
  const sections = sectionsForTrain(train, line);
  const result = calculateRunningTimes(train, sections);
  const timed = applyRunningTimes(train, result);
  // A new draft may not have a number yet. Do not assign one by previewing it.
  const preview = normalizeTimetable({
    ...timed,
    trainNumber: train.trainNumber.trim() || 'preview',
  });
  preview.trainNumber = train.trainNumber;
  const stops = unfoldStops(preview.stops);
  return {
    preview,
    result,
    minutes: stops.at(-1)!.arrivalMinute - stops[0].departureMinute,
    technicalSeconds: result.legs.reduce((s, l) => s + l.technicalSeconds, 0),
  };
}
