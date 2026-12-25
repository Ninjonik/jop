import { z } from 'zod';
import { ahConfigurationSchema, ahRuntimeSchema } from './automatic-block';
import type { PhysicalTrainLabels, PhysicalVehicleContact } from './physical-trains';

import { stateGroups, tiles } from '@/app/data/tiles';

import type { GridCellRef, PieceRecord, StationLayout } from './layout';
import { getDefaultTextValues, getInitialGroupSelections } from './tile-state';

export type SessionStatus = 'active' | 'inactive' | 'closed';
export type PendingActionStatus = 'queued' | 'running' | 'completed' | 'failed' | 'cancelled';
export type ActionLogStatus = Extract<PendingActionStatus, 'completed' | 'failed' | 'cancelled'>;
export type RobloxSessionHeartbeat = {
  lastHeartbeatAt: string | null;
};
export type RuntimeInterpreter =
  | { kind: 'mock' }
  | {
      kind: 'roblox';
      universeId: string;
      placeId: string;
      serverId: string;
      heartbeat: RobloxSessionHeartbeat;
    };

export type SessionDocument = {
  _id: string;
  createdAt: string;
  updatedAt: string;
  status: SessionStatus;
  mockMode: boolean;
  interpreter: RuntimeInterpreter;
  topology: {
    workplaces?: string[][];
    lineblockLinks: Record<string, SessionLineblockLink>;
  };
  runtime: {
    trains: Record<string, MockTrain>;
    lineblocks: Record<string, SessionLineblockRuntimeState>;
    physicalOccupations: Record<string, PhysicalOccupation>;
    blockTrains?: Record<string, import('../dis/edd-block').BlockTrain>;
    blockClearances?: import('../dis/edd-block').BlockClearance[];
    levelCrossingDirectionLocks?: Record<string, LevelCrossingDirectionLock>;
  };
};

export type PhysicalOccupation = {
  vehicles?: PhysicalVehicleContact[];
  stationId: string;
  pieceId: string;
  traversalState: string | null;
  occupied: boolean;
  eventId: string;
  observedAt: string;
};

export type CrossingState = {
  direction: TrainDirection | null;
  islandSeen: boolean;
  exitDistance: number | null;
  warningSince: number | null;
  whiteAllowed: boolean;
};

export type LevelCrossingDirectionLock = {
  direction: TrainDirection | null;
  crossingOccupied: boolean;
  crossingSeen?: boolean;
  outgoingSeen?: boolean;
  updatedAt: string;
};

export type SessionLineblockEndpoint = {
  stationId: string;
  pieceId: string;
};

export type SessionLineblockLink = {
  id: string;
  sessionId: string;
  a: SessionLineblockEndpoint;
  b: SessionLineblockEndpoint;
  defaultFlow: 'neutral' | 'a-receiving' | 'b-receiving';
  createdAt: string;
};

export type SessionLineblockRuntimeState = {
  ah?: import('./automatic-block').AhRuntime;
  resetAt?: string;
  departureSection?: SessionLineblockEndpoint;
  arrivalAcknowledgementEligible: boolean;
  entryPassed: boolean;
  entryReleasePieceIds: string[];
  trainId: string | null;
  updatedAt: string;
};

export type TrainDirection = 'left-to-right' | 'right-to-left';
export type MockTrainStatus = 'idle' | 'moving';

export type TrainSensorPosition = {
  stationId: string;
  pieceId: string;
  occupationState: string;
  routeId: string | null;
};

export type TrainMovementStep = {
  stationId: string;
  routeId: string;
  routeStepIndex: number;
  pieceId: string;
  traversalState: string;
  occupationState: string | null;
  signalPieceId: string | null;
};

export type TrainMovement = {
  id: string;
  status: 'running';
  steps: TrainMovementStep[];
  nextStepIndex: number;
  dueAt: string;
  routeRefs: Array<{
    stationId: string;
    routeId: string;
  }>;
  lineblockTransit: {
    linkId: string;
    fromStationId: string;
    toStationId: string;
    receivingLineblockPieceId: string;
    receivingRouteId: string;
    platformPieceId?: string;
    entrySignalPieceId: string;
    protectedPieceIds: string[];
  } | null;
};

export type MockTrain = {
  id: string;
  category: string;
  number: string;
  length: number;
  direction: TrainDirection;
  status: MockTrainStatus;
  occupiedSensors: TrainSensorPosition[];
  location: {
    stationId: string;
    pieceId: string;
    routeId: string | null;
    routeStepIndex: number | null;
  };
  lineblockTransit: TrainMovement['lineblockTransit'];
  movement: TrainMovement | null;
  createdAt: string;
  updatedAt: string;
};

export type PendingAction = {
  id: string;
  type: string;
  status: PendingActionStatus;
  sessionId: string;
  stationId: string;
  issuedAt: string;
  startedAt: string | null;
  dueAt: string | null;
  finishedAt: string | null;
  payload: Record<string, unknown>;
  result?: Record<string, unknown>;
  error?: {
    code: string;
    message: string;
  };
};

export type LineblockPremainLink = {
  lineblockPieceId: string;
  premainSignalPieceId: string;
};

export type PremainRuntimeState = {
  linkedLineblockPieceId: string;
  canBuildPath: boolean;
  /** Derived from session topology; an unpaired panel does not control this station edge. */
  withoutTzz?: boolean;
};

export type RuntimeRouteDirection = 'left-to-right' | 'right-to-left';
export type RuntimeRouteMode = 'build' | 'cancel';
export type RuntimeRouteType = 'normal' | 'shunt';
export type RuntimeRouteClass =
  'premain-to-platform' | 'platform-to-premain' | 'signal-to-signal' | 'shunt';
export type RuntimeRouteEndpointType =
  | 'departureSignal'
  | 'departureSignalNoOcp'
  | 'premainSignal'
  | 'premainSignalNoOcp'
  | 'departureButton'
  | 'shuntButton'
  | 'shuntButtonNoOcp'
  | 'shuntSignalButtonBuffer';

export type RuntimeRouteSelection = {
  mode: RuntimeRouteMode;
  routeType: RuntimeRouteType;
  sourcePieceId: string;
  sourcePieceType: RuntimeRouteEndpointType;
  sourceControl: 'normal' | 'shunt';
  selectedAt: string;
  commandId?: string;
};

export type ActiveTrainRouteOccupation = {
  pieceId: string;
  state: string;
  variant: string;
};

export type RouteDebugStep = {
  pieceId: string;
  pieceType: string;
  anchor: string;
  cells: string[];
  rotation: 0 | 180;
  mirrored: boolean;
  entry: string;
  exit: string;
  traversableState: string;
  occupationState: string | null;
  occupationVariant: string | null;
  signalIncluded: boolean;
};

export type ActiveTrainRoute = {
  id: string;
  routeType: RuntimeRouteType;
  routeClass: RuntimeRouteClass;
  direction: RuntimeRouteDirection;
  sourcePieceId: string;
  targetPieceId: string;
  sourceControl?: 'normal' | 'shunt';
  targetControl?: 'normal' | 'shunt';
  cancelledSuffixFromPieceId?: string;
  reservedOccupations: ActiveTrainRouteOccupation[];
  signalPieceIds: string[];
  targetPlatformDepartureSignalPieceId: string | null;
  path: RoutePathStep[];
  passedSignalPieceIds: string[];
  createdAt: string;
};

export type RoutePathStep = {
  pieceId: string;
  traversalState: string;
  occupationState: string | null;
  signalPieceId: string | null;
};

export type PhysicalSwitchAlignment = {
  traversableState: string;
  motorPositions: Partial<Record<'main' | 'upper' | 'lower', 'left' | 'right'>>;
  updatedAt: string;
};

export type RobloxResolvedSignalFamily = 'entry' | 'departure' | 'premain' | 'shunt';

export type RobloxResolvedSignalAspect =
  | `proceed${40 | 60 | 80 | 100}${'Caution' | 'Proceed' | `Expect${40 | 60 | 80 | 100}`}`
  | `${'caution' | `expect${40 | 60 | 80 | 100}` | `proceed${40 | 60 | 80 | 100}${'Caution' | `Expect${40 | 60 | 80 | 100}`}`}Repeated`
  | 'danger'
  | 'caution'
  | 'proceed'
  | 'shunt'
  | 'callOn'
  | 'proceed40Caution'
  | 'proceed40Proceed'
  | 'proceed40Expect40'
  | 'proceed40Expect60'
  | 'proceed40Expect80'
  | 'proceed40Expect100'
  | 'proceed30'
  | 'proceed40'
  | 'proceed50'
  | 'proceed60'
  | 'proceed80'
  | 'proceed100'
  | 'expect30'
  | 'expect40'
  | 'expect50'
  | 'expect60'
  | 'expect80'
  | 'expect100';

export type StationDocument = {
  connectingTracks?: { peer: string; tracks: string[] }[];
  _id: string;
  sessionId: string;
  stationId: string;
  revision: number;
  layout: {
    width: number;
    height: number;
    map: GridCellRef[][];
    pieces: Record<string, PieceRecord>;
    connections: Record<string, string>;
  };
  runtime: {
    lastRouteBuildFailure?: { actionId: string; message: string };
    physicalTrainLabels?: PhysicalTrainLabels;
    crossingStates?: Record<string, CrossingState>;
    pendingActions: Record<string, PendingAction>;
    lineblockPremainLinks: Record<string, LineblockPremainLink>;
    premainSignalStates: Record<string, PremainRuntimeState>;
    privolavaciaSelection: PrivolavaciaSelection | null;
    activePrivolavaciaSignals: Record<string, ActivePrivolavaciaSignal>;
    routeSelection: RuntimeRouteSelection | null;
    activeTrainRoutes: Record<string, ActiveTrainRoute>;
    switchAlignments: Record<string, PhysicalSwitchAlignment>;
  };
  createdAt: string;
  updatedAt: string;
};

export type SessionSchemaDocument = {
  version: 1;
  stations: Array<{
    stationId: string;
    layout: StationDocument['layout'];
  }>;
  lineblockLinks: Array<{
    a: SessionLineblockEndpoint;
    b: SessionLineblockEndpoint;
    defaultFlow: SessionLineblockLink['defaultFlow'];
  }>;
};

export type PlaceTemplateDocument = {
  _id: string;
  universeId: string;
  placeId: string;
  schema: SessionSchemaDocument;
  revision: number;
  createdAt: string;
  updatedAt: string;
};

export type PlaceTemplateSummary = Pick<
  PlaceTemplateDocument,
  '_id' | 'universeId' | 'placeId' | 'revision' | 'updatedAt'
>;

export type RobloxPhysicalPieceState = {
  type: string;
  groups: PieceRecord['state']['groups'];
  texts: PieceRecord['state']['texts'];
  switchAlignment: PhysicalSwitchAlignment | null;
  resolvedSignalFamily: RobloxResolvedSignalFamily | null;
  resolvedSignalAspect: RobloxResolvedSignalAspect | null;
  levelCrossingActive: boolean;
  levelCrossingWhiteAllowed: boolean;
  levelCrossingTimings: PieceRecord['levelCrossingTimings'] | null;
};

export type RobloxPhysicalSnapshot = {
  protocolVersion: 1;
  sessionId: string;
  placeId: string;
  generatedAt: string;
  stations: Array<{
    stationId: string;
    revision: number;
    pieces: Record<string, RobloxPhysicalPieceState>;
  }>;
};

export type RobloxPhysicalUpdate = {
  sequence: number;
  stationId: string;
  pieceId: string;
  piece: RobloxPhysicalPieceState;
};

export type RobloxPhysicalInit = {
  snapshot: RobloxPhysicalSnapshot;
  cursor: number;
};

export type RobloxPhysicalUpdateBatch = {
  sessionId: string;
  cursor: number;
  generatedAt: string;
  updates: RobloxPhysicalUpdate[];
};

export type LiveRobloxSessionSummary = {
  sessionId: string;
  placeId: string;
  serverId: string;
  lastHeartbeatAt: string;
  isLive: boolean;
  stations: Array<{
    stationId: string;
  }>;
};

export type StationActionLogDocument = {
  _id: string;
  sessionId: string;
  stationId: string;
  actionId: string;
  type: string;
  status: ActionLogStatus;
  issuedAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  payload: Record<string, unknown>;
  result?: Record<string, unknown>;
  error?: {
    code: string;
    message: string;
  };
  debugLines?: string[];
};

export type StationCommand<TPayload> = {
  commandId: string;
  sessionId: string;
  stationId: string;
  type: string;
  issuedAt: string;
  actor: {
    type: 'user' | 'mock-roblox' | 'roblox';
    id: string;
  };
  payload: TPayload;
};

export type SwitchPosition = 'leftSet' | 'middleSet' | 'rightSet';

export type SwitchSetPositionPayload = {
  pieceId: string;
  position: SwitchPosition;
};

export type SwitchSetPositionCommand = StationCommand<SwitchSetPositionPayload> & {
  type: 'switch:set-position';
};

export type LineblockActionType =
  | 'lineblock:grant-consent'
  | 'lineblock:revoke-consent'
  | 'lineblock:mark-departed'
  | 'lineblock:mark-arrived'
  | 'lineblock:emergency-reset'
  | 'ah:backup-on'
  | 'ah:backup-off'
  | 'ah:request-consent'
  | 'ah:grant-consent'
  | 'ah:cancel-request'
  | 'ah:stop-signal'
  | 'ah:release-signal'
  | 'ah:call-on'
  | 'ah:cancel-call-on'
  | 'ah:introduce-block-condition'
  | 'ah:cancel-consent'
  | 'ah:reset-block-condition'
  | 'ah:cancel-block-reset';

export type LineblockActionPayload = {
  pieceId: string;
};

export type LineblockActionCommand = StationCommand<LineblockActionPayload> & {
  type: LineblockActionType;
};

export type RouteInteractPayload = {
  pieceId: string;
  button: 'left' | 'right';
  control: RuntimeRouteType;
  emergencyCancel?: boolean;
  expectedSelectionId?: string;
  partialCancelRouteId?: string;
};

export type RouteInteractCommand = StationCommand<RouteInteractPayload> & {
  type: 'route:interact';
};

export type PrivolavaciaSelection = {
  sealedCounterPieceId: string;
  selectedAt: string;
};

export type ActivePrivolavaciaSignal = {
  signalPieceId: string;
  sealedCounterPieceId: string;
  activatedAt: string;
};

export type PrivolavaciaInteractPayload = {
  pieceId: string;
  button: 'left' | 'middle' | 'right';
};

export type PrivolavaciaInteractCommand = StationCommand<PrivolavaciaInteractPayload> & {
  type: 'privolavacia:interact';
};

export type ResetReservationsCommand = StationCommand<Record<string, never>> & {
  type: 'route:reset-reservations';
};

export const sessionIdSchema = z
  .string()
  .trim()
  .min(1)
  .max(64)
  .regex(/^[a-zA-Z0-9:_-]+$/);

export const stationIdSchema = z
  .string()
  .trim()
  .min(1)
  .max(64)
  .regex(/^[a-zA-Z0-9:_-]+$/);

export const robloxPlaceIdSchema = z
  .string()
  .trim()
  .regex(/^\d{1,20}$/);

export const robloxUniverseIdSchema = robloxPlaceIdSchema;

export const pendingActionSchema = z.object({
  id: z.string(),
  type: z.string(),
  status: z.enum(['queued', 'running', 'completed', 'failed', 'cancelled']),
  sessionId: sessionIdSchema,
  stationId: stationIdSchema,
  issuedAt: z.string(),
  startedAt: z.string().nullable(),
  dueAt: z.string().nullable(),
  finishedAt: z.string().nullable(),
  payload: z.record(z.string(), z.unknown()),
  result: z.record(z.string(), z.unknown()).optional(),
  error: z
    .object({
      code: z.string(),
      message: z.string(),
    })
    .optional(),
});

export const stationLayoutSchema = z.object({
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  map: z.array(z.array(z.templateLiteral([z.string(), '.', z.number()]))),
  pieces: z.record(z.string(), z.any()),
  connections: z.record(z.string(), z.string()),
});

const physicalVehicleContactsSchema = z
  .array(
    z.object({
      sensorId: z.string().uuid(),
      distanceToFront: z.number().finite().nullable().default(null),
    }),
  )
  .max(100)
  .optional();

export const stationDocumentSchema = z.object({
  connectingTracks: z
    .array(z.object({ peer: stationIdSchema, tracks: z.array(z.string()) }))
    .optional(),
  _id: z.string(),
  sessionId: sessionIdSchema,
  stationId: stationIdSchema,
  revision: z.number().int().nonnegative(),
  layout: stationLayoutSchema,
  runtime: z.object({
    lastRouteBuildFailure: z.object({ actionId: z.string(), message: z.string() }).optional(),
    physicalTrainLabels: z.record(z.string(), z.object({ text: z.string() })).default({}),
    crossingStates: z.record(z.string(), z.object({
      direction: z.enum(['left-to-right', 'right-to-left']).nullable(),
      islandSeen: z.boolean(),
      exitDistance: z.number().nullable(),
      warningSince: z.number().nullable(),
      whiteAllowed: z.boolean(),
    })).optional(),
    pendingActions: z.record(z.string(), pendingActionSchema),
    lineblockPremainLinks: z.record(
      z.string(),
      z.object({
        lineblockPieceId: z.string().trim().min(1),
        premainSignalPieceId: z.string().trim().min(1),
      }),
    ),
    premainSignalStates: z.record(
      z.string(),
      z.object({
        linkedLineblockPieceId: z.string().trim().min(1),
        canBuildPath: z.boolean(),
        withoutTzz: z.boolean().optional(),
      }),
    ),
    privolavaciaSelection: z
      .object({
        sealedCounterPieceId: z.string().trim().min(1),
        selectedAt: z.string(),
      })
      .nullable()
      .default(null),
    activePrivolavaciaSignals: z
      .record(
        z.string(),
        z.object({
          signalPieceId: z.string().trim().min(1),
          sealedCounterPieceId: z.string().trim().min(1),
          activatedAt: z.string(),
        }),
      )
      .default({}),
    routeSelection: z
      .object({
        mode: z.enum(['build', 'cancel']),
        routeType: z.enum(['normal', 'shunt']),
        sourcePieceId: z.string().trim().min(1),
        sourcePieceType: z.enum([
          'departureSignal',
          'departureSignalNoOcp',
          'premainSignal',
          'premainSignalNoOcp',
          'departureButton',
          'shuntButton',
          'shuntButtonNoOcp',
          'shuntSignalButtonBuffer',
        ]),
        sourceControl: z.enum(['normal', 'shunt']),
        selectedAt: z.string(),
        commandId: z.string().trim().min(1).optional(),
      })
      .nullable(),
    activeTrainRoutes: z.record(
      z.string(),
      z.object({
        id: z.string().trim().min(1),
        routeType: z.enum(['normal', 'shunt']),
        routeClass: z.enum([
          'premain-to-platform',
          'platform-to-premain',
          'signal-to-signal',
          'shunt',
        ]),
        direction: z.enum(['left-to-right', 'right-to-left']),
        sourcePieceId: z.string().trim().min(1),
        targetPieceId: z.string().trim().min(1),
        sourceControl: z.enum(['normal', 'shunt']).optional(),
        targetControl: z.enum(['normal', 'shunt']).optional(),
        cancelledSuffixFromPieceId: z.string().trim().min(1).optional(),
        reservedOccupations: z.array(
          z.object({
            pieceId: z.string().trim().min(1),
            state: z.string().trim().min(1),
            variant: z.string().trim().min(1),
          }),
        ),
        signalPieceIds: z.array(z.string().trim().min(1)),
        targetPlatformDepartureSignalPieceId: z.string().trim().min(1).nullable(),
        path: z.array(
          z.object({
            pieceId: z.string().trim().min(1),
            traversalState: z.string().trim().min(1),
            occupationState: z.string().trim().min(1).nullable(),
            signalPieceId: z.string().trim().min(1).nullable(),
          }),
        ),
        passedSignalPieceIds: z.array(z.string().trim().min(1)),
        createdAt: z.string(),
      }),
    ),
    switchAlignments: z.record(
      z.string(),
      z.object({
        traversableState: z.string().trim().min(1),
        motorPositions: z
          .object({
            main: z.enum(['left', 'right']).optional(),
            upper: z.enum(['left', 'right']).optional(),
            lower: z.enum(['left', 'right']).optional(),
          })
          .default({}),
        updatedAt: z.string(),
      }),
    ),
  }),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export const sessionDocumentSchema = z.object({
  _id: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
  status: z.enum(['active', 'inactive', 'closed']),
  mockMode: z.boolean().default(true),
  interpreter: z
    .discriminatedUnion('kind', [
      z.object({ kind: z.literal('mock') }),
      z.object({
        kind: z.literal('roblox'),
        universeId: robloxUniverseIdSchema,
        placeId: robloxPlaceIdSchema,
        serverId: sessionIdSchema,
        heartbeat: z
          .object({
            lastHeartbeatAt: z.string().nullable().default(null),
          })
          .default({
            lastHeartbeatAt: null,
          }),
      }),
    ])
    .default({ kind: 'mock' }),
  topology: z.object({
    workplaces: z.array(z.array(stationIdSchema)).optional(),
    lineblockLinks: z.record(
      z.string(),
      z.object({
        id: z.string(),
        sessionId: sessionIdSchema,
        a: z.object({
          stationId: stationIdSchema,
          pieceId: z.string().trim().min(1),
        }),
        b: z.object({
          stationId: stationIdSchema,
          pieceId: z.string().trim().min(1),
        }),
        defaultFlow: z.enum(['neutral', 'a-receiving', 'b-receiving']).default('neutral'),
        createdAt: z.string(),
      }),
    ),
  }),
  runtime: z.object({
    trains: z.record(
      z.string(),
      z.object({
        id: z.string(),
        category: z.string(),
        number: z.string(),
        length: z.number().int().positive(),
        direction: z.enum(['left-to-right', 'right-to-left']),
        status: z.enum(['idle', 'moving']),
        occupiedSensors: z.array(
          z.object({
            stationId: stationIdSchema,
            pieceId: z.string(),
            occupationState: z.string(),
            routeId: z.string().nullable().default(null),
          }),
        ),
        location: z.object({
          stationId: stationIdSchema,
          pieceId: z.string(),
          routeId: z.string().nullable(),
          routeStepIndex: z.number().int().nonnegative().nullable(),
        }),
        lineblockTransit: z
          .object({
            linkId: z.string(),
            fromStationId: stationIdSchema,
            toStationId: stationIdSchema,
            receivingLineblockPieceId: z.string(),
            receivingRouteId: z.string(),
            platformPieceId: z.string().optional(),
            entrySignalPieceId: z.string(),
            protectedPieceIds: z.array(z.string()).default([]),
          })
          .nullable(),
        movement: z.any().nullable(),
        createdAt: z.string(),
        updatedAt: z.string(),
      }),
    ),
    lineblocks: z.record(
      z.string(),
      z.object({
        ah: ahRuntimeSchema.optional(),
        resetAt: z.string().optional(),
        departureSection: z.object({ stationId: stationIdSchema, pieceId: z.string() }).optional(),
        arrivalAcknowledgementEligible: z.boolean(),
        entryPassed: z.boolean().default(false),
        entryReleasePieceIds: z.array(z.string()).default([]),
        trainId: z.string().nullable(),
        updatedAt: z.string(),
      }),
    ),
    blockTrains: z
      .record(
        z.string(),
        z.object({
          trainNumber: z.string(),
          timetableId: z.string().nullable().optional(),
          fromStation: z.string(),
          toStation: z.string(),
          enteredAt: z.string(),
          releaseMethod: z.enum(['rpb', 'ah']).optional(),
        }),
      )
      .default({}),
    blockClearances: z
      .array(
        z.object({
          id: z.string(),
          linkId: z.string(),
          trainNumber: z.string().nullable(),
          timetableId: z.string().nullable().optional(),
          fromStation: z.string(),
          toStation: z.string(),
          enteredAt: z.string(),
          at: z.string(),
          date: z.string(),
          time: z.string(),
          method: z.enum(['rpb', 'ah']),
        }),
      )
      .default([]),
    physicalOccupations: z
      .record(
        z.string(),
        z.object({
          stationId: stationIdSchema,
          pieceId: z.string().trim().min(1),
          traversalState: z.string().trim().min(1).nullable(),
          occupied: z.boolean(),
          vehicles: physicalVehicleContactsSchema,
          eventId: z.string().trim().min(1),
          observedAt: z.string(),
        }),
      )
      .default({}),
    levelCrossingDirectionLocks: z
      .record(
        z.string(),
        z.object({
          direction: z.enum(['left-to-right', 'right-to-left']).nullable(),
          crossingOccupied: z.boolean(),
          crossingSeen: z.boolean().optional(),
          outgoingSeen: z.boolean().optional(),
          updatedAt: z.string(),
        }),
      )
      .default({}),
  }),
});

export const createMockTrainSchema = z.object({
  category: z.string().trim().min(1).max(12),
  number: z
    .string()
    .trim()
    .min(1)
    .max(12)
    .regex(/^[a-zA-Z0-9-]+$/),
  length: z.number().int().min(1).max(100),
  stationId: stationIdSchema,
  pieceId: z.string().trim().min(1),
  direction: z.enum(['left-to-right', 'right-to-left']),
});

export const createStationSchema = z.object({
  sessionId: sessionIdSchema,
  stationId: stationIdSchema,
  layout: stationLayoutSchema.optional(),
});

export const createLineblockLinkSchema = z.object({
  sessionId: sessionIdSchema,
  a: z.object({
    stationId: stationIdSchema,
    pieceId: z.string().trim().min(1),
  }),
  b: z.object({
    stationId: stationIdSchema,
    pieceId: z.string().trim().min(1),
  }),
  defaultFlow: z.enum(['neutral', 'a-receiving', 'b-receiving']).default('neutral'),
});

export const updateLineblockLinkSchema = z.object({
  defaultFlow: z.enum(['neutral', 'a-receiving', 'b-receiving']),
});

export const renameStationSchema = z.object({
  stationId: stationIdSchema,
});

export const updateStationLayoutSchema = z.object({
  expectedRevision: z.number().int().nonnegative().optional(),
  layout: stationLayoutSchema,
});

export const sessionSchemaDocumentSchema = z.object({
  version: z.literal(1),
  stations: z.array(
    z.object({
      stationId: stationIdSchema,
      layout: stationLayoutSchema,
    }),
  ),
  lineblockLinks: z.array(
    z.object({
      a: z.object({
        stationId: stationIdSchema,
        pieceId: z.string().trim().min(1),
      }),
      b: z.object({
        stationId: stationIdSchema,
        pieceId: z.string().trim().min(1),
      }),
      defaultFlow: z.enum(['neutral', 'a-receiving', 'b-receiving']).default('neutral'),
    }),
  ),
});

export const robloxSessionRegistrationSchema = z.object({
  sessionId: sessionIdSchema,
  universeId: robloxUniverseIdSchema,
  placeId: robloxPlaceIdSchema,
  serverId: sessionIdSchema,
});

export const robloxSessionHeartbeatSchema = z.object({
  serverId: sessionIdSchema,
});

export const robloxUpdateCursorSchema = z.object({
  afterSequence: z.coerce.number().int().min(0).default(0),
});

export const robloxOccupationEventSchema = z.object({
  ahSection: z.enum(['whole', 'near', 'far']).optional(),
  sourceId: z.string().trim().min(1).max(128).optional(),
  unknown: z.boolean().optional(),
  vehicles: physicalVehicleContactsSchema,
  eventId: z.string().trim().min(1).max(128),
  stationId: stationIdSchema,
  pieceId: z.string().trim().min(1).max(128),
  traversalState: z.string().trim().min(1).max(128).nullable().optional(),
  occupied: z.boolean(),
  observedAt: z.string(),
});

export const robloxOccupationBatchSchema = z.object({
  events: z.array(robloxOccupationEventSchema).min(1),
});

export const robloxSwitchFeedbackSchema = z.object({
  eventId: z.string().trim().min(1).max(128),
  stationId: stationIdSchema,
  pieceId: z.string().trim().min(1).max(128),
  controlSlot: z.enum(['main', 'upper', 'lower']),
  position: z.enum(['left', 'right']),
  observedAt: z.string(),
});

export const robloxSwitchFeedbackBatchSchema = z.object({
  events: z.array(robloxSwitchFeedbackSchema).min(1),
});

export const adminRecoveryActionSchema = z.object({
  action: z.enum(['clear-physical-occupations', 'clear-routes', 'reset-session-state']),
  stationId: stationIdSchema.optional(),
});

export const switchSetPositionCommandSchema = z.object({
  commandId: z.string().trim().min(1),
  sessionId: sessionIdSchema,
  stationId: stationIdSchema,
  type: z.literal('switch:set-position'),
  issuedAt: z.string(),
  actor: z.object({
    type: z.enum(['user', 'mock-roblox']),
    id: z.string().trim().min(1),
  }),
  payload: z.object({
    pieceId: z.string().trim().min(1),
    position: z.enum(['leftSet', 'middleSet', 'rightSet']),
  }),
});

export const mockInboundSwitchUpdateSchema = z.object({
  actorId: z.string().trim().min(1).default('mock-roblox'),
  pieceId: z.string().trim().min(1),
  position: z.enum(['leftSet', 'middleSet', 'rightSet']),
});

export const lineblockActionCommandSchema = z.object({
  commandId: z.string().trim().min(1),
  sessionId: sessionIdSchema,
  stationId: stationIdSchema,
  type: z.enum([
    'lineblock:grant-consent',
    'lineblock:revoke-consent',
    'lineblock:mark-departed',
    'lineblock:mark-arrived',
    'lineblock:emergency-reset',
    'ah:backup-on',
    'ah:backup-off',
    'ah:request-consent',
    'ah:grant-consent',
    'ah:cancel-request',
    'ah:stop-signal',
    'ah:release-signal',
    'ah:call-on',
    'ah:cancel-call-on',
    'ah:introduce-block-condition',
    'ah:cancel-consent',
    'ah:reset-block-condition',
    'ah:cancel-block-reset',
  ]),
  issuedAt: z.string(),
  actor: z.object({
    type: z.enum(['user', 'mock-roblox']),
    id: z.string().trim().min(1),
  }),
  payload: z.object({
    pieceId: z.string().trim().min(1),
  }),
});

export const routeInteractCommandSchema = z.object({
  commandId: z.string().trim().min(1),
  sessionId: sessionIdSchema,
  stationId: stationIdSchema,
  type: z.literal('route:interact'),
  issuedAt: z.string(),
  actor: z.object({
    type: z.enum(['user', 'mock-roblox']),
    id: z.string().trim().min(1),
  }),
  payload: z.object({
    pieceId: z.string().trim().min(1),
    button: z.enum(['left', 'right']),
    control: z.enum(['normal', 'shunt']),
    emergencyCancel: z.boolean().optional().default(false),
    expectedSelectionId: z.string().trim().min(1).optional(),
    partialCancelRouteId: z.string().trim().min(1).optional(),
  }),
});

export const privolavaciaInteractCommandSchema = z.object({
  commandId: z.string().trim().min(1),
  sessionId: sessionIdSchema,
  stationId: stationIdSchema,
  type: z.literal('privolavacia:interact'),
  issuedAt: z.string(),
  actor: z.object({
    type: z.enum(['user', 'mock-roblox']),
    id: z.string().trim().min(1),
  }),
  payload: z.object({
    pieceId: z.string().trim().min(1),
    button: z.enum(['left', 'middle', 'right']),
  }),
});

export const resetReservationsCommandSchema = z.object({
  commandId: z.string().trim().min(1),
  sessionId: sessionIdSchema,
  stationId: stationIdSchema,
  type: z.literal('route:reset-reservations'),
  issuedAt: z.string(),
  actor: z.object({
    type: z.enum(['user', 'mock-roblox']),
    id: z.string().trim().min(1),
  }),
  payload: z.object({}).strict(),
});

export function serializeStationLayout(layout: StationLayout): StationDocument['layout'] {
  return clonePlain(normalizeStationLayout(layout));
}

export function deserializeStationLayout(layout: StationDocument['layout']): StationLayout {
  return normalizeStationLayout(clonePlain(layout));
}

export function normalizeStationLayout(layout: StationLayout): StationLayout {
  return {
    ...layout,
    pieces: Object.fromEntries(
      Object.entries(layout.pieces).map(([pieceId, piece]) => [
        pieceId,
        normalizePieceRecord(pieceId, piece),
      ]),
    ),
  };
}

const crossingSeconds = z.number().finite().min(0).max(3600).optional();
const crossingTimingSchema = z.object({
  approachSeconds: crossingSeconds,
  warningSeconds: crossingSeconds,
  lowerSeconds: crossingSeconds,
  raiseSeconds: crossingSeconds,
  whiteDelaySeconds: crossingSeconds,
  bellContinuesAfterLowering: z.boolean().optional(),
});

function normalizePieceRecord(pieceId: string, piece: PieceRecord): PieceRecord {
  const tile = tiles[piece.type];

  if (!tile) {
    throw new Error(`Unknown tile type "${piece.type}" for piece "${pieceId}".`);
  }

  const defaultGroups = getInitialGroupSelections(tile, stateGroups);
  const defaultTexts = getDefaultTextValues(tile);
  const existingGroups = piece.state?.groups ?? {};
  const existingTexts = piece.state?.texts ?? {};

  return {
    ...piece,
    ...(piece.crossingMode !== undefined
      ? { crossingMode: z.enum(['station', 'line', 'disabled']).parse(piece.crossingMode) }
      : {}),
    ...(piece.levelCrossingTimings !== undefined
      ? { levelCrossingTimings: crossingTimingSchema.parse(piece.levelCrossingTimings) }
      : {}),
    ...(piece.signalRole !== undefined
      ? { signalRole: z.enum(['departure', 'route']).parse(piece.signalRole) }
      : {}),
    ...(piece.signalAnnouncesNext !== undefined
      ? { signalAnnouncesNext: z.boolean().parse(piece.signalAnnouncesNext) }
      : {}),
    ...(piece.signalBrakingDistance !== undefined
      ? {
          signalBrakingDistance: z
            .enum(['normal', 'short', 'repeated'])
            .parse(piece.signalBrakingDistance),
        }
      : {}),
    ...(piece.routeControlMode !== undefined
      ? { routeControlMode: z.enum(['shunt', 'train']).parse(piece.routeControlMode) }
      : {}),
    ...(piece.ah !== undefined
      ? {
          ah: ahConfigurationSchema.parse({
            ...piece.ah,
            // The panel defines the supported equipment, not an independent selector.
            variant: piece.type === 'lineblockAhSig' ? 'ah83' : 'ah82a',
            arrangement: piece.type === 'lineblockAhSig' ? 'split' : 'single',
          }),
        }
      : {}),
    ...(piece.lineblockDetection !== undefined
      ? {
          lineblockDetection: z
            .object({
              linePieceIds: z.array(z.string().min(1)).max(4096),
              arrivalPieceIds: z.array(z.string().min(1)).max(4096),
            })
            .parse(piece.lineblockDetection),
        }
      : {}),
    ...(piece.trackLabel !== undefined
      ? { trackLabel: z.string().trim().max(5).parse(piece.trackLabel) }
      : {}),
    state: {
      groups: Object.fromEntries(
        Object.entries(defaultGroups).map(([groupKey, defaultSelection]) => [
          groupKey,
          groupKey === 'signal' &&
          defaultSelection.state === 'danger' &&
          existingGroups[groupKey]?.state === 'default'
            ? { ...existingGroups[groupKey], state: 'danger' }
            : (existingGroups[groupKey] ?? { ...defaultSelection }),
        ]),
      ),
      texts: {
        ...defaultTexts,
        ...existingTexts,
      },
    },
  };
}

function clonePlain<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}
