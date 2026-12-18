import { getStationDisplayName } from '../station/display-name';
import type { EddEntry } from './edd';
import { isJournalPassage } from './edd-journal';
import { networkPath, pointKind, type RailwayNetwork } from './railway-network';
import {
  alignClockMinute,
  formatMinute,
  stationKey,
  unfoldStops,
  type Timetable,
} from './timetable';

export type TrainStopProgress = {
  station: string;
  index: number;
  plannedArrival: number;
  plannedDeparture: number;
  arrival: number;
  departure: number;
  arrivalRecorded: boolean;
  departureRecorded: boolean;
  arrivalAcknowledged: boolean;
  departureAcknowledged: boolean;
  dwell: boolean;
  reconstructed?: boolean;
  inconsistent?: boolean;
  record?: EddEntry;
};
/** Forecasts never overwrite actuals. Early stopping trains wait until their planned departure. */
export function trainProgress(
  train: Timetable,
  records: EddEntry[],
  nowMinute?: number,
): TrainStopProgress[] {
  const trainRecords = records.filter(
    (r) => r.trainNumber === train.trainNumber && (!r.timetableId || r.timetableId === train.$id),
  );
  const unfolded = unfoldStops(train.stops);
  const matchedRecords = unfolded.map((stop) => {
    const candidates = trainRecords.filter(
      (r) => stationKey(r.stationId) === stationKey(stop.station),
    );
    const exact = candidates.find(
      (r) => r.schedArrival === stop.arrival && r.schedDeparture === stop.departure,
    );
    const singleVisit =
      unfolded.filter((s) => stationKey(s.station) === stationKey(stop.station)).length === 1;
    return exact || (singleVisit && candidates.length === 1 ? candidates[0] : undefined);
  });
  const latestReportedIndex = matchedRecords.reduce(
    (last, record, index) => (record?.actualArrival || record?.actualDeparture ? index : last),
    -1,
  );
  let delay = 0;
  let previousDeparture = -Infinity;
  const result: TrainStopProgress[] = unfolded.map((stop, index) => {
    const record = matchedRecords[index];
    const actualDeparture = record?.actualDeparture;
    const through =
      index > 0 && index < train.stops.length - 1 && record && isJournalPassage(record);
    const actualArrival = through ? actualDeparture : record?.actualArrival;
    let arrival = Math.max(stop.arrivalMinute + delay, previousDeparture);
    if (actualArrival) {
      arrival = alignClockMinute(actualArrival, stop.arrivalMinute);
      delay = arrival - stop.arrivalMinute;
    }
    if (index === 0 && actualDeparture)
      arrival = alignClockMinute(actualDeparture, stop.departureMinute);
    let departure = Math.max(arrival, stop.departureMinute + delay);
    if ((index === 0 || stop.kind !== 'pass') && !isFreightTrain(train.trainType))
      departure = Math.max(departure, stop.departureMinute);
    const dwell =
      index >= latestReportedIndex &&
      index < train.stops.length - 1 &&
      !actualDeparture &&
      (!!actualArrival || !!record?.dwell || (index === 0 && !!record?.dwellStartedTime));
    const announced = record?.journal?.departure?.expectedDeparture;
    if (announced && !actualDeparture)
      departure = Math.max(arrival, alignClockMinute(announced.value, stop.departureMinute));
    if (
      (dwell || (index === 0 && !!record && !actualDeparture && index >= latestReportedIndex)) &&
      nowMinute !== undefined
    ) {
      const now = nowMinute + Math.round((arrival - nowMinute) / 1440) * 1440;
      departure = Math.max(departure, now);
    }
    if (actualDeparture) departure = alignClockMinute(actualDeparture, stop.departureMinute);
    // Departure is authoritative for all later estimates, including recovery of early running.
    delay = departure - stop.departureMinute;
    // Endpoint clocks are normalized for storage, but are not two separate events.
    if (index === train.stops.length - 1) departure = arrival;
    if (index === 0)
      arrival = record?.dwellStartedTime
        ? Math.min(departure, alignClockMinute(record.dwellStartedTime, stop.departureMinute))
        : record?.dwell
          ? Math.min(departure, stop.departureMinute)
          : departure;
    previousDeparture = departure;
    return {
      station: stop.station,
      index,
      plannedArrival: stop.arrivalMinute,
      plannedDeparture: stop.departureMinute,
      arrival,
      departure,
      arrivalRecorded: !!actualArrival,
      departureRecorded: !!actualDeparture,
      arrivalAcknowledged: !!record?.lockedEvents?.arrival,
      departureAcknowledged: !!record?.lockedEvents?.departure,
      dwell,
      record,
    };
  });
  // Actual movements are fixed anchors. Reconcile all unreported intermediate points,
  // not just the final station, so a newly reported early arrival cannot bend time backwards.
  const events = result.flatMap((stop, index) =>
    (['arrival', 'departure'] as const)
      .filter(
        (field) =>
          !(index === 0 && field === 'arrival') &&
          !(index === result.length - 1 && field === 'departure'),
      )
      .map((field) => ({
        stop,
        field,
        planned: field === 'arrival' ? stop.plannedArrival : stop.plannedDeparture,
        actual: field === 'arrival' ? stop.arrivalRecorded : stop.departureRecorded,
      })),
  );
  let previousAnchor = -1;
  events.forEach((event, end) => {
    if (!event.actual) return;
    if (previousAnchor < 0) {
      const shift = event.stop[event.field] - event.planned;
      for (let i = 0; i < end; i++) {
        const e = events[i];
        e.stop[e.field] = e.planned + shift;
        e.stop.reconstructed = true;
      }
    } else {
      const start = previousAnchor,
        a = events[start],
        budget = event.stop[event.field] - a.stop[a.field];
      if (budget < 0) {
        event.stop.inconsistent = true;
      } else {
        const gaps = events.slice(start + 1, end + 1).map((e, i) => ({
          duration: Math.max(0, e.planned - events[start + i].planned),
          dwell: e.stop === events[start + i].stop,
        }));
        const dwell = gaps.reduce((sum, g) => sum + (g.dwell ? g.duration : 0), 0),
          running = gaps.reduce((sum, g) => sum + (!g.dwell ? g.duration : 0), 0);
        const total = dwell + running;
        let at = a.stop[a.field];
        for (let i = start + 1; i < end; i++) {
          const g = gaps[i - start - 1];
          at +=
            budget >= dwell && running > 0
              ? g.dwell
                ? g.duration
                : (g.duration * (budget - dwell)) / running
              : total > 0
                ? (g.duration * budget) / total
                : budget / (end - start);
          events[i].stop[events[i].field] = at;
          events[i].stop.reconstructed = true;
        }
      }
    }
    previousAnchor = end;
  });
  if (result.length) {
    result[0].arrival = Math.min(result[0].arrival, result[0].departure);
    result[result.length - 1].departure = result[result.length - 1].arrival;
  }
  return result;
}
export function lastReportedStop(progress: TrainStopProgress[]) {
  return [...progress].reverse().find((stop) => stop.arrivalRecorded || stop.departureRecorded);
}
export function forecastTimetable(
  train: Timetable,
  records: EddEntry[],
  nowMinute?: number,
): Timetable {
  const progress = trainProgress(train, records, nowMinute);
  return {
    ...train,
    stops: train.stops.map((stop, index) => ({
      ...stop,
      arrival: formatMinute(progress[index].arrival),
      departure: formatMinute(progress[index].departure),
    })),
  };
}
export function trainDelay(minute: number, planned: number) {
  return Math.round(minute - planned);
}
export function isFreightTrain(category: string) {
  return ['Nex', 'Rn', 'Zn', 'Pn', 'Vn', 'Mn', 'Pv', 'Vleč', 'P', 'Pos'].includes(category);
}

export type RecordedGraphPoint = {
  station: string;
  minute: number;
  toward?: string;
  fraction?: number;
};
/** Reports establish completed legs between controlled points. Minor halts require no report. */
export function recordedTrainSegments(
  train: Timetable,
  records: EddEntry[],
  nowMinute?: number,
): RecordedGraphPoint[][] {
  const progress = trainProgress(train, records, nowMinute);
  const segments: RecordedGraphPoint[][] = [];
  const cancellation = trainCancellation(train, records);
  const cutoff = cancellation
    ? progress.findIndex(
        (stop) => stationKey(stop.station) === stationKey(cancellation.fromStation),
      )
    : -1;
  progress.forEach((stop, index) => {
    if (
      stop.departureRecorded &&
      (stop.arrivalRecorded || (index === 0 && !!stop.record?.dwellStartedTime))
    )
      segments.push([
        { station: stop.station, minute: stop.arrival },
        { station: stop.station, minute: stop.departure },
      ]);
    else if (stop.dwell && (stop.arrivalRecorded || index === 0) && nowMinute !== undefined) {
      const now = nowMinute + Math.round((stop.arrival - nowMinute) / 1440) * 1440;
      segments.push([
        { station: stop.station, minute: stop.arrival },
        { station: stop.station, minute: Math.max(stop.arrival, now) },
      ]);
    }
    if (!stop.departureRecorded || (cutoff >= 0 && index >= cutoff)) return;
    // EDD entries identify dispatchable points even when no event has been recorded there yet.
    let nextIndex = progress.findIndex(
      (item, i) =>
        i > index &&
        (!!item.record ||
          i === progress.length - 1 ||
          ['Stanica', 'Odbočka', 'Výhybňa'].includes(
            pointKind(getStationDisplayName(item.station)),
          )),
    );
    if (cutoff > index && nextIndex > cutoff) nextIndex = cutoff;
    if (nextIndex < 0) return;
    const path: RecordedGraphPoint[] = [
      { station: stop.station, minute: stop.departure },
      ...progress
        .slice(index + 1, nextIndex + 1)
        .flatMap((item) => [
          { station: item.station, minute: item.arrival },
          ...(item.index < nextIndex ? [{ station: item.station, minute: item.departure }] : []),
        ]),
    ];
    if (progress[nextIndex].arrivalRecorded) {
      segments.push(path);
      return;
    }
    // A departure confirms only the first half of the controlled section. Advancing
    // the clock must never substitute for the next dispatcher's arrival report.
    const middle = (index + nextIndex) / 2;
    const beforeMiddle = Math.floor(middle);
    const completed: RecordedGraphPoint[] = [{ station: stop.station, minute: stop.departure }];
    for (let i = index + 1; i <= beforeMiddle; i++) {
      completed.push({ station: progress[i].station, minute: progress[i].arrival });
      if (i < middle)
        completed.push({ station: progress[i].station, minute: progress[i].departure });
    }
    if (middle > beforeMiddle) {
      const from = progress[beforeMiddle],
        to = progress[beforeMiddle + 1];
      completed.push({
        station: from.station,
        toward: to.station,
        minute: (from.departure + to.arrival) / 2,
        fraction: 0.5,
      });
    }
    if (completed.length > 1) segments.push(completed);
  });
  progress.forEach((stop, index) => {
    if (!stop.arrivalRecorded || index === 0) return;
    let previous = index - 1;
    while (
      previous > 0 &&
      !progress[previous].record &&
      !['Stanica', 'Odbočka', 'Výhybňa'].includes(
        pointKind(getStationDisplayName(progress[previous].station)),
      )
    )
      previous--;
    if (progress[previous].departureRecorded) return;
    const middle = (previous + index) / 2,
      before = Math.floor(middle),
      from = progress[before],
      to = progress[Math.min(before + 1, index)];
    const points: RecordedGraphPoint[] = [
      middle === before
        ? { station: from.station, minute: from.departure }
        : {
            station: from.station,
            toward: to.station,
            fraction: 0.5,
            minute: (from.departure + to.arrival) / 2,
          },
    ];
    for (let i = before + 1; i <= index; i++) {
      points.push({ station: progress[i].station, minute: progress[i].arrival });
      if (i < index) points.push({ station: progress[i].station, minute: progress[i].departure });
    }
    if (points.length > 1) segments.push(points);
  });
  return segments.filter((segment) =>
    segment.every((point, i) => !i || point.minute >= segment[i - 1].minute),
  );
}

/** Keep service-day coordinates numerical: an early event is not a midnight rollover. */
export function graphTrainStops(train: Timetable, records: EddEntry[], nowMinute?: number) {
  const progress = trainProgress(train, records, nowMinute);
  return unfoldStops(train.stops).map((stop, index) => ({
    ...stop,
    arrival: formatMinute(progress[index].arrival),
    departure: formatMinute(progress[index].departure),
    timeInconsistent: progress[index].inconsistent,
    arrivalMinute: progress[index].arrival,
    departureMinute: progress[index].departure,
  }));
}

export function trainCancellation(train: Timetable, records: EddEntry[]) {
  const matches = records.filter(
    (record) =>
      record.trainNumber === train.trainNumber &&
      (!record.timetableId || record.timetableId === train.$id),
  );
  return (
    matches.find((record) => record.cancellation)?.cancellation ||
    matches
      .filter((record) => record.status === 'cancelled')
      .map((record) => ({ fromStation: record.stationId, reason: record.notes || '' }))[0]
  );
}

/** Insert topology-only points without inventing arrival/departure times. */
export function trainOverviewPoints(train: Timetable, network?: RailwayNetwork) {
  const points: { station: string; index?: number }[] = [];
  train.stops.forEach((stop, index) => {
    if (network && index > 0) {
      const path = networkPath(network, train.stops[index - 1].station, stop.station);
      points.push(...path.slice(1, -1).map((station) => ({ station })));
    }
    points.push({ station: stop.station, index });
  });
  return points;
}
