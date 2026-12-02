import type { EddEntry } from '@/lib/dis/edd';
import { operatesOn } from '@/lib/dis/gvd-planning';
import { stationKey, type Timetable } from '@/lib/dis/timetable';
import { trainCategoryGroups } from '@/lib/dis/train-categories';
import { trainCancellation, trainProgress } from '@/lib/dis/train-progress';
import { getStationDisplayName } from '@/lib/station/display-name';

export type PassengerBoardRow = {
  id: string;
  number: string;
  category: string;
  time: string;
  expectedMinute: number;
  destination: string;
  via: string[];
  track: string;
  delay: number;
  atStation: boolean;
  cancelled: boolean;
};
export type PassengerBoardStation = {
  stationId: string;
  name: string;
  arrivals: PassengerBoardRow[];
  departures: PassengerBoardRow[];
  displayGroups?: Record<string, PassengerBoardRow[]>;
};
export type PassengerTrainLocation = {
  trainNumber: string;
  stationId: string | null;
  trackLabel: string | null;
};
const passengerCategories = new Set<string>(
  trainCategoryGroups[0].categories.map(([code]) => code),
);

/** Retain ordered timetable stops, including midnight and repeated station visits. */
export function passengerBoardProjection(
  timetables: Timetable[],
  records: EddEntry[],
  stationIds: string[],
  locations: PassengerTrainLocation[],
  date: string,
  nowMinute: number,
) {
  let nextChangeMinute = 1440;
  const stations = stationIds.map((stationId) => ({
    stationId,
    name: getStationDisplayName(stationId),
    arrivals: [] as PassengerBoardRow[],
    departures: [] as PassengerBoardRow[],
  }));
  const byName = new Map(
    stations.flatMap((station) =>
      [station.stationId, station.name].map((name) => [stationKey(name), station] as const),
    ),
  );
  if (
    records.some(
      (record) =>
        (record.dwell || (record.actualArrival && record.movement !== 'terminus')) &&
        !record.actualDeparture,
    )
  )
    nextChangeMinute = Math.min(nextChangeMinute, Math.floor(nowMinute) + 1);
  for (const train of timetables) {
    if (!passengerCategories.has(train.trainType)) continue;
    const progress = trainProgress(
      {
        ...train,
        stops: train.stops.map((stop) => ({
          ...stop,
          station: getStationDisplayName(stop.station),
        })),
      },
      records.map((record) => ({ ...record, stationId: getStationDisplayName(record.stationId) })),
      nowMinute,
    );
    const cancellation = trainCancellation(train, records);
    const cancelledFrom = cancellation
      ? train.stops.findIndex(
          (stop) =>
            stationKey(getStationDisplayName(stop.station)) ===
            stationKey(getStationDisplayName(cancellation.fromStation)),
        )
      : -1;
    train.stops.forEach((stop, index) => {
      const station = byName.get(stationKey(stop.station));
      if (!station || stop.kind === 'pass' || stop.kind === 'operational') return;
      const cancelled = !!cancellation && (cancelledFrom < 0 || index >= cancelledFrom);
      const current = progress[index];
      const locationMatches = locations.filter(
        (location) => location.trainNumber === train.trainNumber,
      );
      // Conflicting vehicle reports must never pick an arbitrary platform.
      const location = locationMatches.length === 1 ? locationMatches[0] : undefined;
      const atStation = location?.stationId === station.stationId;
      const track = atStation ? location.trackLabel || '' : current.record?.track || stop.track;
      const via = train.stops
        .slice(index + 1)
        .filter((point) => point.kind !== 'pass' && point.kind !== 'operational')
        .map((point) => getStationDisplayName(point.station));
      for (const mode of ['arrivals', 'departures'] as const) {
        if (
          (mode === 'arrivals' && (index === 0 || current.arrivalRecorded)) ||
          (mode === 'departures' && (index === train.stops.length - 1 || current.departureRecorded))
        )
          continue;
        // A later actual establishes that an earlier visit is already complete.
        if (
          progress
            .slice(index + 1)
            .some((point) => point.arrivalRecorded || point.departureRecorded)
        )
          continue;
        const expected = mode === 'arrivals' ? current.arrival : current.departure;
        const planned = mode === 'arrivals' ? current.plannedArrival : current.plannedDeparture;
        let alignedNow = nowMinute + Math.round((expected - nowMinute) / 1440) * 1440;
        // A same-day uncompleted service must not become tomorrow's candidate
        // merely because its scheduled event is more than twelve hours behind.
        if (expected >= 0 && expected < 1440 && nowMinute - expected > 720) alignedNow = nowMinute;
        const expectedToday = expected - Math.floor(alignedNow / 1440) * 1440;
        // Schedule the next entry/exit of the window, including a service currently
        // more than twelve hours away (whose nearest occurrence is yesterday).
        for (const dayShift of [-1440, 0, 1440]) {
          for (const boundary of [
            Math.ceil(expectedToday + dayShift - 120),
            Math.floor(expectedToday + dayShift + 120) + 1,
          ]) {
            if (boundary > nowMinute) nextChangeMinute = Math.min(nextChangeMinute, boundary);
          }
        }
        const serviceDate = new Date(`${date}T12:00:00Z`);
        serviceDate.setUTCDate(serviceDate.getUTCDate() - Math.floor(alignedNow / 1440));
        if (!operatesOn(train.planning, serviceDate.toISOString().slice(0, 10))) continue;
        // Today's uncompleted services stay visible even when severely overdue.
        // Older service days require movement/vehicle evidence, avoiding a new
        // day filled with yesterday's unoperated timetable.
        const serviceDay = serviceDate.toISOString().slice(0, 10);
        const liveEvidence =
          !!location || progress.some((point) => point.arrivalRecorded || point.departureRecorded);
        if (
          expected - alignedNow > 120 ||
          (expected - alignedNow < -120 && serviceDay !== date && !liveEvidence)
        )
          continue;
        station[mode].push({
          id: `${train.$id}:${index}:${mode}`,
          number: train.trainNumber,
          category: train.trainType,
          time: mode === 'arrivals' ? stop.arrival : stop.departure,
          expectedMinute: expected - Math.floor(alignedNow / 1440) * 1440,
          destination: getStationDisplayName(
            mode === 'arrivals' ? train.stops[0].station : train.stops.at(-1)!.station,
          ),
          via: mode === 'arrivals' ? [] : via,
          track,
          delay: Math.max(0, Math.round(expected - planned)),
          atStation,
          cancelled,
        });
      }
    });
  }
  for (const station of stations) {
    for (const mode of ['arrivals', 'departures'] as const) {
      station[mode].sort((a, b) => a.expectedMinute - b.expectedMinute || a.id.localeCompare(b.id));
      station[mode] = station[mode].slice(0, 100);
    }
  }
  return { stations, nextChangeMinute };
}

export function passengerBoardStations(
  ...args: Parameters<typeof passengerBoardProjection>
): PassengerBoardStation[] {
  return passengerBoardProjection(...args).stations;
}
