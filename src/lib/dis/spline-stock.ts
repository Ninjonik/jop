import { z } from 'zod';
import type { StockProfile } from './gvd-planning';

// SplineLab.ParkedStock, TrainPlan.cars and CabDrive (Kameňansko 2911).
// Coupler centres in metres, not bounding boxes or prototype body lengths.
// Tare + in-game passenger / cargo load, and brake weight for the selected mode.
const cars = {
  B: { length: 30.477, mass: 38 + 6, brake: 58 },
  Bmee: { length: 32.081, mass: 38 + 6, brake: 59 },
  Eas: { length: 16.04, mass: 22.7, brake: 27 },
  'Eas:57': { length: 16.04, mass: 22.7 + 57, brake: 57 },
};
export const wagonCodes = ['B', 'Bmee', 'Eas', 'Eas:57'] as const;
export type WagonCode = (typeof wagonCodes)[number];
export const engineCodes = ['750', '750.166', '750.183', '750.300', '750.032', '753.256'] as const;
export const consistSchema = z
  .object({
    locomotive: z.enum(engineCodes),
    wagons: z.array(z.enum(wagonCodes)).max(98),
    connection: z.union([z.literal(91), z.literal(92)]),
  })
  .strict()
  .refine((c) => splineStock(c).lengthM <= 1000, 'Súprava je dlhšia ako 1 000 m.');
export type Consist = z.infer<typeof consistSchema>;

export function consistName(c: Consist) {
  return [c.locomotive, ...c.wagons].join(' + ');
}

export function splineStock(c: { locomotive: (typeof engineCodes)[number]; wagons: WagonCode[] }) {
  const loco = 74;
  const massT = Math.round(c.wagons.reduce((m, w) => m + cars[w].mass, loco) * 10) / 10;
  // Spline samples slope at each car centre, including the coupling gaps.
  const gap = 3.75 * 0.28;
  let front = 0;
  const vehicles = [
    { mass: loco, length: c.locomotive === '753.256' ? 18.84371 : 18.84304 },
    ...c.wagons.map((w) => cars[w]),
  ].map((car) => {
    const offset = front + car.length / 2;
    front += car.length + gap;
    return { offset, share: car.mass / massT };
  });
  const lengthM = Math.ceil(front - gap);
  const kg = massT * 1000;
  const brake = c.wagons.reduce((b, w) => b + cars[w].brake, 50);
  // Full notch. Interpolate between T4783TractionCurve knots. Keep the
  // service application and build-up explicitly estimated rather than
  // reproducing the live pneumatic state or assuming emergency braking.
  const profile: StockProfile = {
    id: 'spline-' + c.locomotive,
    name: c.locomotive + ' · Spline',
    version: 1,
    source: 'Kameňansko 2911 · ParkedStock / CabDrive / T4783TractionCurve',
    quality: 'estimated',
    locomotiveMassT: loco,
    hauledMassT: massT - loco,
    maxSpeedKmh: 100,
    powerKW: 1150,
    maxEffortKN: 185,
    adhesion: 0.255,
    rotatingMassFactor: 1,
    tractionBuildUpSeconds: 185 / 55,
    brakeBuildUpSeconds: 3 + lengthM / 250,
    serviceBrakeMps2: Math.min(0.75, ((47.5 + (brake - 50) * 0.76) * 0.65) / massT),
    axles: 4 * (1 + c.wagons.length),
    brakedWeightT: brake,
    resistanceA: kg * 0.012,
    resistanceB: kg * 0.00065,
    resistanceC: kg * 0.000075,
    effortCurve: [185, 156, 135, 120, 93, 79, 66, 56, 49, 44, 40].map((effortKN, i) => ({
      speedKmh: 10 * i,
      effortKN,
    })),
  };
  return { massT, lengthM, profile, vehicles };
}
