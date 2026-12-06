import { z } from 'zod';
import type { SessionDocument, SessionLineblockLink, StationDocument } from './domain';
import type { PieceRecord } from './layout';

export const ahConfigurationSchema = z
  .object({
    variant: z.enum(['ah83', 'ah82a']),
    arrangement: z.enum(['single', 'split']),
    combinedDistant: z.boolean().default(false),
    entrySignalPieceId: z.string().min(1).optional(),
  })
  .refine(
    (config) =>
      config.variant === 'ah83'
        ? config.arrangement === 'split'
        : config.arrangement === 'single' && !config.combinedDistant,
    { message: 'Supported AH types: AH-83 with a signal; AH-82A without a signal.' },
  );
export type AhConfiguration = z.infer<typeof ahConfigurationSchema>;
export const ahSections = ['whole', 'near', 'far'] as const;
export type AhSection = (typeof ahSections)[number];
const sideSchema = z.enum(['a', 'b']);
export const ahRuntimeSchema = z.object({
  sender: sideSchema.nullable(),
  receivingLampHeld: z.boolean().default(false),
  backupEnabled: z.boolean().default(true),
  request: sideSchema.nullable().default(null),
  appliedCommands: z.array(z.string()).max(64).default([]),
  stop: z.object({ a: z.boolean(), b: z.boolean() }),
  callOn: z.object({ a: z.boolean(), b: z.boolean() }),
  locked: z.object({ a: z.boolean(), b: z.boolean() }),
  resetBy: z.array(sideSchema).default([]),
  occupiedCycle: z.object({ a: z.boolean(), b: z.boolean() }).default({ a: false, b: false }),
  resetCount: z
    .object({ a: z.number().int().min(0), b: z.number().int().min(0) })
    .default({ a: 0, b: 0 }),
  stopCount: z
    .object({ a: z.number().int().min(0), b: z.number().int().min(0) })
    .default({ a: 0, b: 0 }),
  pnCount: z
    .object({ a: z.number().int().min(0), b: z.number().int().min(0) })
    .default({ a: 0, b: 0 }),
  operations: z.object({ a: z.number().int().min(0), b: z.number().int().min(0) }),
  sources: z.record(
    z.string(),
    z.object({
      section: z.enum(['whole', 'a', 'b']),
      occupied: z.boolean(),
      unknown: z.boolean(),
      observedAt: z.string(),
    }),
  ),
});
export type AhRuntime = z.infer<typeof ahRuntimeSchema>;
export const ahCommands = [
  'ah:request-consent',
  'ah:grant-consent',
  'ah:cancel-request',
  'ah:cancel-consent',
  'ah:stop-signal',
  'ah:release-signal',
  'ah:call-on',
  'ah:cancel-call-on',
  'ah:introduce-block-condition',
  'ah:reset-block-condition',
  'ah:cancel-block-reset',
  'ah:acknowledge-bell',
  'ah:backup-on',
  'ah:backup-off',
] as const;
export type AhCommand = (typeof ahCommands)[number];

export function ahConfiguration(piece: PieceRecord | null | undefined): AhConfiguration | null {
  if (!piece) return null;
  if (!['lineblockAhSig', 'lineblockAhNoSig'].includes(piece.type)) return null;
  const config = ahConfigurationSchema.parse(
    piece.ah ?? {
      variant: piece.type === 'lineblockAhSig' ? 'ah83' : 'ah82a',
      arrangement: piece.type === 'lineblockAhSig' ? 'split' : 'single',
      combinedDistant: false,
    },
  );
  if ((piece.type === 'lineblockAhSig') !== (config.variant === 'ah83')) {
    throw new Error('AH configuration does not match the panel type.');
  }
  return config;
}
export function opposite(side: 'a' | 'b') {
  return side === 'a' ? 'b' : 'a';
}
export function ahState(session: SessionDocument, link: SessionLineblockLink): AhRuntime {
  const record = session.runtime.lineblocks[link.id];
  if (!record) throw new Error('AH connection has no runtime record.');
  return (record.ah ??= {
    sender:
      link.defaultFlow === 'a-receiving' ? 'b' : link.defaultFlow === 'b-receiving' ? 'a' : null,
    receivingLampHeld: false,
    backupEnabled: true,
    appliedCommands: [],
    request: null,
    stop: { a: false, b: false },
    callOn: { a: false, b: false },
    locked: { a: false, b: false },
    occupiedCycle: { a: false, b: false },
    resetCount: { a: 0, b: 0 },
    stopCount: { a: 0, b: 0 },
    pnCount: { a: 0, b: 0 },
    resetBy: [],
    operations: { a: 0, b: 0 },
    sources: {},
  });
}
export function ahSectionState(
  state: AhRuntime,
  section: 'a' | 'b' | 'whole',
): 'free' | 'occupied' | 'unknown' {
  const sources = Object.values(state.sources).filter((source) => source.section === section);
  if (!sources.length || sources.some((source) => source.unknown)) return 'unknown';
  return sources.some((source) => source.occupied) ? 'occupied' : 'free';
}
export function ahAllFree(state: AhRuntime, config: AhConfiguration) {
  return config.arrangement === 'single'
    ? ahSectionState(state, 'whole') === 'free'
    : ahSectionState(state, 'a') === 'free' && ahSectionState(state, 'b') === 'free';
}
export function observeAhSection(
  state: AhRuntime,
  side: 'a' | 'b',
  section: AhSection,
  sourceId: string,
  occupied: boolean,
  unknown: boolean,
  observedAt: string,
) {
  const timestamp = Date.parse(observedAt);
  if (!Number.isFinite(timestamp)) throw new Error('Invalid AH observation time.');
  const canonical = section === 'whole' ? 'whole' : section === 'near' ? side : opposite(side);
  const key = canonical + ':' + sourceId;
  const previous = state.sources[key];
  if (previous && Date.parse(previous.observedAt) >= timestamp) return false;
  if (!previous && Object.keys(state.sources).length >= 256)
    throw new Error('Too many AH detector sources.');
  state.sources[key] = { section: canonical, occupied, unknown, observedAt };
  if (occupied || unknown) state.resetBy = [];
  // Latch the cycle; an initial clear or a duplicate source cannot release a reservation.
  if (occupied && !unknown) {
    if (canonical === 'whole') {
      state.occupiedCycle.a = true;
      state.occupiedCycle.b = true;
      state.locked.a = true;
      state.locked.b = true;
    } else {
      state.occupiedCycle[canonical] = true;
      state.locked[canonical] = true;
    }
  }
  return true;
}
export function releaseAhSection(
  state: AhRuntime,
  config: AhConfiguration,
  side: 'a' | 'b',
  entryClosed: boolean,
) {
  const free = ahSectionState(state, config.arrangement === 'single' ? 'whole' : side) === 'free';
  if (!free || !state.occupiedCycle[side] || (state.sender !== side && !entryClosed)) return;
  // SŽ Z1 14.2.4.3: AH-83 cannot acknowledge while a call-on is held.
  if (config.variant === 'ah83' && (state.callOn.a || state.callOn.b)) return;
  state.locked[side] = false;
  state.occupiedCycle[side] = false;
  if (state.sender !== side) state.receivingLampHeld = false;
}
export function reserveAhDeparture(state: AhRuntime, side: 'a' | 'b') {
  state.locked[side] = true;
  // Table 89, step 2: both white lamps extinguish on departure locking.
  // The receiving lamp is released by its own arrival acknowledgement,
  // independently of a following train reserved in the first section.
  state.receivingLampHeld = true;
  state.request = null;
}

export function canAhDepart(state: AhRuntime, config: AhConfiguration, side: 'a' | 'b') {
  return (
    state.sender === side &&
    ahSectionState(state, config.arrangement === 'single' ? 'whole' : side) === 'free' &&
    !state.locked[side] &&
    (config.variant === 'ah83' || (ahAllFree(state, config) && !state.locked[opposite(side)])) &&
    !state.callOn.a &&
    !state.callOn.b &&
    !state.stop[opposite(side)]
  );
}
export function operateAh(
  state: AhRuntime,
  config: AhConfiguration,
  side: 'a' | 'b',
  command: AhCommand,
  routeLocked: boolean,
) {
  const clear =
    ahAllFree(state, config) &&
    !routeLocked &&
    !state.locked.a &&
    !state.locked.b &&
    (config.variant !== 'ah83' || !state.receivingLampHeld);
  const other = opposite(side);
  const signal = () => {
    if (config.arrangement !== 'split') throw new Error('This AH has no intermediate signal.');
  };
  switch (command) {
    case 'ah:request-consent':
      if (!clear || state.stop.a || state.stop.b || state.callOn.a || state.callOn.b)
        throw new Error('AH consent cannot change while the line is occupied, unknown or locked.');
      if (config.variant === 'ah83') {
        state.sender = null;
        state.request = null;
      } else {
        if (state.sender === side) throw new Error('This station already holds consent.');
        state.request = side;
      }
      break;
    case 'ah:grant-consent':
      if (!clear || state.stop.a || state.stop.b || state.callOn.a || state.callOn.b)
        throw new Error('AH consent cannot change while the line is occupied, unknown or locked.');
      if (
        config.variant === 'ah83'
          ? state.sender !== null
          : state.request !== other || state.sender !== side
      )
        throw new Error('There is no valid consent transfer to grant.');
      state.sender = other;
      state.request = null;
      break;
    case 'ah:cancel-request':
      if (state.request !== side) throw new Error('This station has no pending request.');
      state.request = null;
      break;
    case 'ah:cancel-consent':
      if (
        config.variant !== 'ah83' ||
        state.sender !== other ||
        !clear ||
        state.stop.a ||
        state.stop.b ||
        state.callOn.a ||
        state.callOn.b
      )
        throw new Error('Only the granting station can withdraw free AH-83 consent.');
      state.sender = null;
      break;
    case 'ah:stop-signal':
      signal();
      if (!state.stop[side]) {
        state.stopCount[side]++;
        state.operations[side]++;
      }
      state.stop[side] = true;
      state.callOn[side] = false;
      break;
    case 'ah:release-signal':
      signal();
      state.stop[side] = false;
      break;
    case 'ah:call-on':
      signal();
      if (state.stop[side]) throw new Error('Release the Stop control before call-on.');
      if (state.callOn[side]) throw new Error('AH call-on is already active.');
      state.callOn[side] = true;
      state.operations[side]++;
      state.pnCount[side]++;
      break;
    case 'ah:cancel-call-on':
      signal();
      state.callOn[side] = false;
      break;
    case 'ah:introduce-block-condition':
      if (config.variant !== 'ah82a' || state.sender !== side || !clear)
        throw new Error('AH-82A block condition requires free consent in the departure direction.');
      state.locked[side] = true;
      break;
    case 'ah:reset-block-condition':
      // Exceptional recovery never clears, deletes or invents detector evidence.
      if (!ahAllFree(state, config) || routeLocked || state.callOn.a || state.callOn.b)
        throw new Error(
          'AH recovery requires proven clear sections and no active route or call-on.',
        );
      state.operations[side]++;
      state.resetCount[side]++;
      // A cancelled, unused departure route needs local BP cancellation to build
      // another route in the same direction (§105); this does not withdraw TS.
      if (
        config.variant === 'ah83' &&
        state.sender === side &&
        state.locked[side] &&
        !state.locked[other] &&
        !state.resetBy.length
      ) {
        state.locked[side] = false;
        break;
      }
      if (!state.resetBy.includes(side)) state.resetBy.push(side);
      if (config.variant === 'ah82a' || state.resetBy.length === 2) {
        state.locked = { a: false, b: false };
        state.receivingLampHeld = false;
        state.resetBy = [];
        state.request = null;
        if (config.variant === 'ah83') state.sender = null;
      }
      break;
    case 'ah:backup-on':
      signal();
      state.backupEnabled = true;
      break;
    case 'ah:backup-off':
      signal();
      state.backupEnabled = false;
      break;
    case 'ah:acknowledge-bell':
      break;
    case 'ah:cancel-block-reset':
      state.resetBy = state.resetBy.filter((value) => value !== side);
      break;
  }
}

export function projectAh(station: StationDocument, session: SessionDocument) {
  for (const link of Object.values(session.topology.lineblockLinks)) {
    const side =
      link.a.stationId === station.stationId
        ? 'a'
        : link.b.stationId === station.stationId
          ? 'b'
          : null;
    if (!side) continue;
    const endpoint = link[side];
    const piece = station.layout.pieces[endpoint.pieceId];
    if (!piece) continue;
    const config = ahConfiguration(piece);
    if (!config) continue;
    const state = ahState(session, link);
    const other = opposite(side);
    const canDepart = canAhDepart(state, config, side);
    const near = ahSectionState(state, config.arrangement === 'single' ? 'whole' : side);
    const entry = config.entrySignalPieceId
      ? station.layout.pieces[config.entrySignalPieceId]
      : undefined;
    const entryPermits =
      (!!entry &&
        ['departure', 'proceed', 'caution', 'shunt'].includes(entry.state.groups.signal?.state)) ||
      (!!config.entrySignalPieceId &&
        !!station.runtime.activePrivolavaciaSignals[config.entrySignalPieceId]);
    const signalClear =
      state.sender === other && near === 'free' && !state.locked[side] && !state.stop[side];
    piece.state.groups.lineblock = {
      state:
        state.sender === null
          ? 'default'
          : state.sender === side
            ? canDepart
              ? 'sendingFree'
              : 'sending'
            : near === 'free' && !state.locked[side]
              ? 'receivingFree'
              : 'receiving',
      variant: 'normal',
    };
    piece.state.groups.ahStop = {
      state: state.stop[side] ? 'pressed' : 'released',
      variant: 'normal',
    };
    piece.state.groups.ahPower = {
      state: state.backupEnabled ? 'normal' : 'backup-off',
      variant: 'normal',
    };
    piece.state.groups.ahDistant = { state: entryPermits ? 'clear' : 'caution', variant: 'normal' };
    piece.state.groups.ahConsent = {
      state: state.sender === null ? 'neutral' : state.sender === side ? 'sending' : 'receiving',
      variant: 'normal',
    };
    const freeLamp =
      state.sender === side
        ? canDepart
        : config.variant === 'ah83'
          ? ahAllFree(state, config) &&
            !state.locked.a &&
            !state.locked.b &&
            !state.receivingLampHeld
          : ahAllFree(state, config) && !state.locked.a && !state.locked.b;
    piece.state.groups.ahFree = {
      state: state.request === side ? 'request' : freeLamp ? 'free' : 'held',
      variant: 'normal',
    };
    if (state.request === other)
      piece.state.groups.ahConsent = { state: 'requested', variant: 'normal' };
    if (
      config.variant === 'ah83' &&
      (state.stop.a || state.stop.b) &&
      !(state.sender === side && state.locked[side])
    )
      piece.state.groups.ahConsent = { state: 'neutral', variant: 'normal' };
    if (piece.type === 'lineblockAhSig')
      piece.state.groups.signal = {
        state: state.callOn[side] ? 'shunt' : signalClear ? 'departure' : 'default',
        variant: state.callOn[side] ? 'blinking' : 'normal',
      };
    piece.state.texts.ahStatus = `A: ${ahSectionState(state, config.arrangement === 'single' ? 'whole' : 'a')} · B: ${ahSectionState(state, config.arrangement === 'single' ? 'whole' : 'b')}`;
    if (piece.type === 'lineblockAhSig') {
      const name = piece.state.texts.blocksignaltext || 'So';
      piece.state.texts.signbuttontext = `Privolávacia návesť\n${name}`;
      piece.state.texts.bottomsealedbuttontext = `Stoj\nnávestidlo ${name}`;
      piece.state.texts.blockresetcounter = String(state.resetCount[side])
        .padStart(6, '0')
        .slice(-6);
      piece.state.texts.stopcounter = String(state.stopCount[side]).padStart(6, '0').slice(-6);
    }
    const digits = String(
      piece.type === 'lineblockAhSig' ? state.pnCount[side] : state.operations[side],
    )
      .padStart(6, '0')
      .slice(-6);
    for (let i = 0; i < 6; i++)
      piece.state.texts[
        (piece.type === 'lineblockAhSig' ? 'sealedcounterdigit' : 'sealeddigit') + (6 - i)
      ] = digits[i];
  }
}
