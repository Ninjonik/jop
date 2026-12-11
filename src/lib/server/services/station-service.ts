import {
  ahAllFree,
  ahConfiguration,
  ahSectionState,
  ahState,
  canAhDepart,
  observeAhSection,
  operateAh,
  projectAh,
  releaseAhSection,
  reserveAhDeparture,
  type AhCommand,
  type AhSection,
} from '@/lib/station/automatic-block';
import { getLayoutWiring } from '@/lib/station/layout-wiring';
import {
  detectedLineClearance,
  lineblockDetectionSections,
} from '@/lib/station/lineblock-detection';
import { truncateReservedRoute } from '@/lib/station/partial-route-cancellation';
import type { PhysicalVehicleContact } from '@/lib/station/physical-trains';
import { registeredLineblockProgress } from '@/lib/station/registered-lineblock';
import { getButtonVisualState } from '@/lib/station/route-button-state';
import {
  getPieceCenter as getLayoutPieceCenter,
  getPieceAnchor,
  getPieceCells,
  indexRouteGeometry,
  staticRouteGeometry,
} from '@/lib/station/route-geometry';
import { getPremainEntrySignal, isInteriorShuntRouteTarget } from '@/lib/station/routes';
import { getPremainAspect } from '@/lib/station/signal-aspects';
import { randomUUID } from 'crypto';
import { sessionClockSnapshot } from '../dis/session-clock';
import { loadSessionStationIds } from '../dis/session-stations';
import { gsmRRepository } from '../repositories/gsm-r-repository';
import { refreshPhysicalTrainLabels } from '../roblox/physical-trains';
import { routePreparation, routePreparationFingerprint } from './route-preparation';

import { stateGroups, tiles } from '@/app/data/tiles';
import type {
  ActiveTrainRoute,
  LineblockActionCommand,
  LineblockActionType,
  MockTrain,
  PendingAction,
  PlaceTemplateDocument,
  PrivolavaciaInteractCommand,
  ResetReservationsCommand,
  RobloxPhysicalSnapshot,
  RobloxResolvedSignalAspect,
  RobloxResolvedSignalFamily,
  RouteInteractCommand,
  RuntimeRouteSelection,
  RuntimeRouteType,
  SessionDocument,
  SessionLineblockEndpoint,
  SessionLineblockLink,
  SessionSchemaDocument,
  StationActionLogDocument,
  StationDocument,
  SwitchSetPositionCommand,
  TrainDirection,
  TrainMovementStep,
} from '@/lib/station/domain';
import {
  deserializeStationLayout,
  normalizeStationLayout,
  serializeStationLayout,
} from '@/lib/station/domain';
import {
  createInitialStationLayout,
  getAhLineblockVariant,
  isAhLineblockPieceType,
  isBlockSignalPieceType,
  isLineblockPieceType,
  isPrivolavaciaCounterPieceType,
  isPrivolavaciaSignalPieceType,
  isTrainRouteButton,
  parseCellRef,
  placePieceAt,
  transformPoint,
} from '@/lib/station/layout';
import {
  applyActiveRouteVisualState,
  applyTrainOccupationVisualState,
  assertRouteReservationsAvailable,
  buildRouteFromSelection,
  buildSignalRoutePlans,
  crossoverTraversalStatesConflict,
  firstDepartureSection,
  getOutboundRoutePremainPieceId,
  getPremainEntryLinks,
} from '@/lib/station/routes';
import {
  getConnectedSwitchControl,
  getDefaultSwitchMotorPositions,
  getMotorPositionsForTraversableState,
  getRequiredSwitchMotorPositions,
  getTraversableStateForMotorPositions,
  isCrossoverSwitchType,
  isDivergingSwitchTraversal,
  isOccupationVisibleForSwitchAlignment,
  isPhysicalSwitchType,
  isSwitchTraversalAllowedByButtonLocks,
  type SwitchControlSlot,
  type SwitchMotorPosition,
} from '@/lib/station/switches';
import { getInitialGroupSelections, resolveComponentStyles } from '@/lib/station/tile-state';

import { buildActionDebugLines } from '@/lib/station/debug';
import { isRuntimeDebugEnabled, printDebugBlock } from '../debug-log';
import { placeTemplateRepository } from '../repositories/place-template-repository';
import { robloxRuntimeStateRepository } from '../repositories/roblox-runtime-state-repository';
import { robloxRuntimeUpdateRepository } from '../repositories/roblox-runtime-update-repository';
import { sessionRepository } from '../repositories/session-repository';
import { stationActionLogRepository } from '../repositories/station-action-log-repository';
import { stationRepository } from '../repositories/station-repository';
import {
  initializeRobloxRuntimeState,
  notifyRuntimeInterpreter,
} from '../roblox/runtime-interpreter';
import { ROBLOX_SESSION_HEARTBEAT_TIMEOUT_MS } from '../roblox/session-liveness';

function nowIso() {
  return new Date().toISOString();
}

function createSessionId(prefix: 'mock' | 'session' = 'mock') {
  return `${prefix}-${randomUUID().slice(0, 8)}`;
}

function logRouteBuildDebug(
  station: StationDocument,
  builtRoute: ReturnType<typeof buildRouteFromSelection>,
) {
  if (!isRuntimeDebugEnabled()) return;
  const projectedStation = structuredClone(station);
  projectedStation.runtime.activeTrainRoutes.__debug__ = {
    id: '__debug__',
    routeType: builtRoute.routeType,
    sourcePieceId: builtRoute.sourcePieceId,
    targetPieceId: builtRoute.targetPieceId,
    routeClass: builtRoute.routeClass,
    direction: builtRoute.direction,
    reservedOccupations: builtRoute.reservedOccupations,
    signalPieceIds: builtRoute.signalPieceIds,
    targetPlatformDepartureSignalPieceId: builtRoute.targetPlatformDepartureSignalPieceId,
    path: builtRoute.path,
    passedSignalPieceIds: [],
    createdAt: nowIso(),
  };
  applyActiveRouteVisualState(projectedStation, tiles);

  const lines = [
    `[route-debug] ${station.sessionId}/${station.stationId}`,
    `  routeType=${builtRoute.routeType} routeClass=${builtRoute.routeClass} direction=${builtRoute.direction}`,
    `  source=${builtRoute.sourcePieceId} target=${builtRoute.targetPieceId}`,
    `  movementPath=${builtRoute.path.map((step) => step.pieceId).join(' -> ') || 'none'}`,
    `  targetPlatformDepartureSignal=${builtRoute.targetPlatformDepartureSignalPieceId ?? 'none'}`,
    `  signalPieceIds=${builtRoute.signalPieceIds.join(', ') || 'none'}`,
    `  reservedOccupations=${
      builtRoute.reservedOccupations
        .map((entry) => `${entry.pieceId}:${entry.state}:${entry.variant}`)
        .join(', ') || 'none'
    }`,
    '  steps:',
    ...builtRoute.debugSteps.map(
      (step, index) =>
        `    ${index + 1}. ${step.pieceId} (${step.pieceType}) anchor=${step.anchor} cells=[${step.cells.join(' | ')}] rotation=${step.rotation} mirrored=${step.mirrored} entry=${step.entry} exit=${step.exit} traversable=${step.traversableState} occupation=${step.occupationState ?? '-'}:${step.occupationVariant ?? '-'} signal=${step.signalIncluded}`,
    ),
    '  applied-piece-states:',
    ...builtRoute.reservedOccupations.map((entry) => {
      const piece = station.layout.pieces[entry.pieceId];
      const projectedPiece = projectedStation.layout.pieces[entry.pieceId];
      const projectedStyles = piece
        ? Object.entries(
            resolveComponentStyles(
              tiles[piece.type],
              projectedPiece?.state.groups ?? {},
              stateGroups,
            ),
          )
            .filter(([styleKey]) => styleKey.startsWith('--occupation-'))
            .map(([styleKey, value]) => `${styleKey}=${value}`)
            .join(', ')
        : 'n/a';

      return `    ${entry.pieceId} (${piece?.type ?? 'unknown'}) currentOccupation=${piece?.state.groups.occupation?.state ?? '-'}:${piece?.state.groups.occupation?.variant ?? '-'} targetOccupation=${entry.state}:${entry.variant} projectedOccupation=${projectedPiece?.state.groups.occupation?.state ?? '-'}:${projectedPiece?.state.groups.occupation?.variant ?? '-'} projectedStyles=${projectedStyles || 'none'}`;
    }),
  ];

  console.log(lines.join('\n'));
}

function createStationDocument(
  sessionId: string,
  stationId: string,
  layoutOverride?: StationDocument['layout'],
): StationDocument {
  const createdAt = nowIso();
  const layout = layoutOverride ?? serializeStationLayout(createDemoStationLayout());

  return {
    _id: randomUUID(),
    sessionId,
    stationId,
    revision: 0,
    layout,
    runtime: {
      pendingActions: {},
      lineblockPremainLinks: {},
      premainSignalStates: {},
      privolavaciaSelection: null,
      activePrivolavaciaSignals: {},
      routeSelection: null,
      activeTrainRoutes: {},
      switchAlignments: {},
    },
    createdAt,
    updatedAt: createdAt,
  };
}

function createDemoStationLayout() {
  const layout = createInitialStationLayout(8, 5, tiles, stateGroups);

  placePieceAt(layout, 'track', 0, 2, tiles, stateGroups);
  placePieceAt(layout, 'track', 1, 2, tiles, stateGroups);
  placePieceAt(layout, 'switchButton', 2, 1, tiles, stateGroups);
  const switchId = placePieceAt(layout, 'singleSwitch', 4, 1, tiles, stateGroups);
  placePieceAt(layout, 'track', 6, 2, tiles, stateGroups);
  placePieceAt(layout, 'entrySignal', 7, 2, tiles, stateGroups);

  const switchButtonId = Object.entries(layout.pieces).find(
    ([, piece]) => piece.type === 'switchButton',
  )?.[0];

  if (switchButtonId) {
    layout.connections[switchButtonId] = `${switchId}:main`;
    layout.connections[`${switchId}:main`] = switchButtonId;
  }

  return layout;
}

function bumpRevision(station: StationDocument) {
  station.revision += 1;
  station.updatedAt = nowIso();
}

// Station documents are replaced as whole documents. Serializing mutations for
// one session prevents a delayed route/switch completion from saving an older
// snapshot over a just-completed inter-station lineblock action.
declare global {
  var __jopSessionMutationTails: Map<string, Promise<void>> | undefined;
  var __jopRouteActionTasks: Map<string, ReturnType<typeof setTimeout>> | undefined;
}

// The custom server and Next route bundles must use the same in-process locks.
const sessionMutationTails = (globalThis.__jopSessionMutationTails ??= new Map<
  string,
  Promise<void>
>());

export async function serializeSessionMutation<T>(sessionId: string, mutation: () => Promise<T>) {
  const previous = sessionMutationTails.get(sessionId) ?? Promise.resolve();
  let release!: () => void;
  const current = new Promise<void>((resolve) => {
    release = resolve;
  });
  const tail = previous.then(
    () => current,
    () => current,
  );
  sessionMutationTails.set(sessionId, tail);

  await previous.catch(() => undefined);
  try {
    return await mutation();
  } finally {
    release();
    if (sessionMutationTails.get(sessionId) === tail) {
      sessionMutationTails.delete(sessionId);
    }
  }
}

async function buildRobloxPhysicalSnapshot(sessionId: string): Promise<RobloxPhysicalSnapshot> {
  const [rawSession, rawStations] = await Promise.all([
    sessionRepository.findById(sessionId),
    stationRepository.listBySessionId(sessionId),
  ]);
  if (!rawSession) {
    throw new Error('Session not found.');
  }
  const session = ensureSessionRuntimeState(rawSession);
  if (session.interpreter.kind !== 'roblox') {
    throw new Error('The requested session is not a Roblox session.');
  }

  const stations = rawStations.map((station) => {
    ensureStationRuntimeState(station);
    applyRuntimeStateWithTrainOccupations(station, session);
    const resolvedSignalAspects = buildResolvedRobloxSignalAspects(station);
    const levelCrossingStates = getActiveLevelCrossingPieceIds(station, session);
    return {
      stationId: station.stationId,
      revision: station.revision,
      pieces: Object.fromEntries(
        Object.entries(station.layout.pieces).map(([pieceId, piece]) => [
          pieceId,
          {
            type: piece.type,
            groups: piece.state.groups,
            texts: piece.state.texts,
            switchAlignment: station.runtime.switchAlignments[pieceId] ?? null,
            resolvedSignalFamily: resolvedSignalAspects.get(pieceId)?.family ?? null,
            resolvedSignalAspect: resolvedSignalAspects.get(pieceId)?.aspect ?? null,
            levelCrossingActive: levelCrossingStates.activePieceIds.has(pieceId),
            levelCrossingWhiteAllowed: levelCrossingStates.whiteAllowedPieceIds.has(pieceId),
            levelCrossingTimings: piece.levelCrossingTimings ?? null,
          },
        ]),
      ),
    };
  });

  return {
    protocolVersion: 1,
    sessionId,
    placeId: session.interpreter.placeId,
    generatedAt: nowIso(),
    stations,
  };
}

function getActiveLevelCrossingPieceIds(station: StationDocument, session: SessionDocument) {
  const occupiedPieceIds = new Set<string>();
  Object.values(session.runtime.trains).forEach((train) => {
    train.occupiedSensors.forEach((sensor) => {
      if (sensor.stationId === station.stationId) occupiedPieceIds.add(sensor.pieceId);
    });
  });
  Object.values(session.runtime.physicalOccupations).forEach((occupation) => {
    if (occupation.occupied && occupation.stationId === station.stationId) {
      occupiedPieceIds.add(occupation.pieceId);
    }
  });
  const reservedPieceIds = new Set(
    Object.values(station.runtime.activeTrainRoutes).flatMap((route) =>
      route.reservedOccupations.map((occupation) => occupation.pieceId),
    ),
  );

  const activeColumns = new Set<number>();
  const whiteBlockedColumns = new Set<number>();
  const levelCrossingDirectionLocks = (session.runtime.levelCrossingDirectionLocks ??= {});
  const { crossingPieceIds, crossingsByColumn } = getLayoutWiring(station.layout);

  crossingPieceIds.forEach((pieceId) => {
    const piece = station.layout.pieces[pieceId];
    if (!piece) return;
    const crossingX = getPieceAnchor(station.layout, pieceId).x;
    const linkedTrackPieceIds = getLayoutWiring(station.layout).crossingTracks.get(pieceId) ?? [];

    // Explicit links are the authoritative modern crossing contract. Each
    // crossing tile is one physical track row; rows never borrow approach
    // history from another row merely because they share the same road.
    if (linkedTrackPieceIds.length > 0) {
      const linkedTracks = linkedTrackPieceIds
        .filter((trackPieceId) => station.layout.pieces[trackPieceId])
        .map((trackPieceId) => ({
          pieceId: trackPieceId,
          x: getPieceAnchor(station.layout, trackPieceId).x,
        }));
      const leftTracks = linkedTracks
        .filter((track) => track.x < crossingX)
        .sort((a, b) => a.x - b.x);
      const rightTracks = linkedTracks
        .filter((track) => track.x > crossingX)
        .sort((a, b) => b.x - a.x);
      const rowPieceIds = [pieceId, ...linkedTrackPieceIds];
      const rowReserved = rowPieceIds.some((candidatePieceId) =>
        reservedPieceIds.has(candidatePieceId),
      );
      const crossingOccupied = occupiedPieceIds.has(pieceId);
      const allCrossingsClear = (crossingsByColumn.get(crossingX) ?? []).every(
        (candidatePieceId) => !occupiedPieceIds.has(candidatePieceId),
      );
      const lockKey = `${station.stationId}:${pieceId}`;
      const existingLock = levelCrossingDirectionLocks[lockKey];
      const lock = {
        direction: existingLock?.direction ?? null,
        crossingOccupied,
        crossingSeen: existingLock?.crossingSeen ?? crossingOccupied,
        outgoingSeen: existingLock?.outgoingSeen ?? false,
        updatedAt: nowIso(),
      };
      const occupiedApproachTracks = linkedTracks.filter((track) =>
        occupiedPieceIds.has(track.pieceId),
      );

      // White positive indication is a column-wide all-clear indication. It
      // must remain off until every linked approach/outgoing sensor for every
      // track through this road crossing is clear, independent of event order.
      if (occupiedApproachTracks.length > 0) {
        whiteBlockedColumns.add(crossingX);
      }

      // A single linked approach sensor is enough to close the crossing. X is
      // used only to retain the travel direction for the later release rule;
      // it must not gate the initial activation.
      if (!lock.direction && occupiedApproachTracks.length > 0) {
        lock.direction =
          occupiedApproachTracks[0].x < crossingX ? 'left-to-right' : 'right-to-left';
      }

      if (crossingOccupied) {
        lock.crossingSeen = true;
      }

      const incomingApproachOccupied =
        lock.direction === 'left-to-right'
          ? leftTracks.some((track) => occupiedPieceIds.has(track.pieceId))
          : lock.direction === 'right-to-left'
            ? rightTracks.some((track) => occupiedPieceIds.has(track.pieceId))
            : false;
      const outgoingApproachOccupied =
        lock.direction === 'left-to-right'
          ? rightTracks.some((track) => occupiedPieceIds.has(track.pieceId))
          : lock.direction === 'right-to-left'
            ? leftTracks.some((track) => occupiedPieceIds.has(track.pieceId))
            : false;
      if (outgoingApproachOccupied) {
        lock.outgoingSeen = true;
      }

      const passageComplete =
        lock.crossingSeen &&
        lock.outgoingSeen &&
        !outgoingApproachOccupied &&
        allCrossingsClear &&
        !rowReserved;
      // `active` controls the bells, red lights and barriers. Those may start
      // their configured release sequence as soon as the crossing sensor is
      // clear. The direction lock remains below solely to hold back the white
      // positive indication until the next sensor has cleared.
      const isActive =
        crossingOccupied ||
        incomingApproachOccupied ||
        rowReserved ||
        (lock.direction !== null && !lock.crossingSeen);

      if (passageComplete) {
        delete levelCrossingDirectionLocks[lockKey];
      } else if (lock.direction || rowReserved) {
        levelCrossingDirectionLocks[lockKey] = lock;
      }

      // The linked approach sensor is an immediate safety trigger. A crossing
      // sensor and a route reservation are independent safety triggers too.
      if (isActive) {
        activeColumns.add(crossingX);
      }
      if (lock.direction && !passageComplete) {
        whiteBlockedColumns.add(crossingX);
      }
      return;
    }

    // Crossings without linked approach sensors still protect themselves when
    // their own sensor is reserved or occupied; range activation is retired.
    if (reservedPieceIds.has(pieceId) || occupiedPieceIds.has(pieceId)) {
      activeColumns.add(crossingX);
    }
  });

  return {
    activePieceIds: new Set(
      crossingPieceIds.filter((pieceId) =>
        activeColumns.has(getPieceAnchor(station.layout, pieceId).x),
      ),
    ),
    whiteAllowedPieceIds: new Set(
      crossingPieceIds.filter((pieceId) => {
        const x = getPieceAnchor(station.layout, pieceId).x;
        return !activeColumns.has(x) && !whiteBlockedColumns.has(x);
      }),
    ),
  };
}

async function saveStation(station: StationDocument, options?: { skipRuntimeNotify?: boolean }) {
  await stationRepository.save(station);
  if (!options?.skipRuntimeNotify) {
    void notifyRuntimeInterpreter(station.sessionId, () =>
      buildRobloxPhysicalSnapshot(station.sessionId),
    );
  }
}

async function saveSession(session: SessionDocument, options?: { skipRuntimeNotify?: boolean }) {
  await sessionRepository.save(session);
  if (!options?.skipRuntimeNotify) {
    void notifyRuntimeInterpreter(session._id, () => buildRobloxPhysicalSnapshot(session._id));
  }
}

function normalizeRouteSelection(
  selection: StationDocument['runtime']['routeSelection'],
): StationDocument['runtime']['routeSelection'] {
  if (!selection) {
    return null;
  }

  return {
    ...selection,
    sourceControl:
      selection.sourceControl ??
      (selection.sourcePieceType === 'departureButton' && selection.routeType === 'shunt'
        ? 'shunt'
        : 'normal'),
  };
}

function normalizeRouteControl(
  routeType: RuntimeRouteType,
  pieceType: string | undefined,
  control: 'normal' | 'shunt' | undefined,
) {
  if (control) {
    return control;
  }

  if (pieceType === 'departureButton') {
    return routeType === 'shunt' ? 'shunt' : 'normal';
  }

  return undefined;
}

function normalizeLineblockDefaultFlow(
  value: string | undefined,
): SessionLineblockLink['defaultFlow'] {
  if (value === 'a-receiving' || value === 'b-receiving') {
    return value;
  }
  return 'neutral';
}

function ensureStationRuntimeState(station: StationDocument) {
  station.layout = indexRouteGeometry(
    normalizeStationLayout(station.layout),
    JSON.stringify([station.sessionId, station.stationId]),
    tiles,
  );

  const existingRuntime = station.runtime ?? {
    pendingActions: {},
    lineblockPremainLinks: {},
    premainSignalStates: {},
  };

  station.runtime = {
    pendingActions: existingRuntime.pendingActions ?? {},
    lineblockPremainLinks: Object.fromEntries(
      Object.entries(getLayoutWiring(station.layout).lineblockPremainLinks).map(([id, link]) => [
        id,
        { ...link },
      ]),
    ),
    premainSignalStates: existingRuntime.premainSignalStates ?? {},
    privolavaciaSelection: existingRuntime.privolavaciaSelection ?? null,
    activePrivolavaciaSignals: existingRuntime.activePrivolavaciaSignals ?? {},
    routeSelection: normalizeRouteSelection(existingRuntime.routeSelection ?? null),
    activeTrainRoutes: existingRuntime.activeTrainRoutes ?? {},
    switchAlignments: existingRuntime.switchAlignments ?? {},
    physicalTrainLabels: existingRuntime.physicalTrainLabels ?? {},
    approachBellTokens: existingRuntime.approachBellTokens ?? {},
    ...(existingRuntime.lastRouteBuildFailure
      ? { lastRouteBuildFailure: existingRuntime.lastRouteBuildFailure }
      : {}),
  };

  Object.entries(station.runtime.switchAlignments).forEach(([pieceId, alignment]) => {
    const piece = station.layout.pieces[pieceId];
    alignment.motorPositions ??= piece
      ? getMotorPositionsForTraversableState(piece.type, alignment.traversableState)
      : {};
  });

  Object.values(station.runtime.activeTrainRoutes).forEach((route) => {
    route.path ??= [];
    route.passedSignalPieceIds ??= [];
    route.sourceControl = normalizeRouteControl(
      route.routeType,
      station.layout.pieces[route.sourcePieceId]?.type,
      route.sourceControl,
    );
    route.targetControl = normalizeRouteControl(
      route.routeType,
      station.layout.pieces[route.targetPieceId]?.type,
      route.targetControl,
    );
  });

  syncPremainAvailability(station);
  applyRuntimeState(station);

  return station;
}

function getLineblockVisualState(station: StationDocument, pieceId: string) {
  return station.layout.pieces[pieceId]?.state.groups.lineblock?.state ?? 'default';
}

function setLineblockVisualState(station: StationDocument, pieceId: string, state: string) {
  const piece = station.layout.pieces[pieceId];
  if (!piece) {
    throw new Error(`Lineblock piece "${pieceId}" was not found.`);
  }

  piece.state.groups.lineblock = {
    state,
    variant: 'normal',
  };
}

function applyLineblockDefaultFlowToStations(
  defaultFlow: SessionLineblockLink['defaultFlow'],
  stationA: StationDocument,
  pieceAId: string,
  stationB: StationDocument,
  pieceBId: string,
) {
  if (defaultFlow === 'a-receiving') {
    setLineblockVisualState(stationA, pieceAId, 'receivingFree');
    setLineblockVisualState(stationB, pieceBId, 'sendingFree');
    return;
  }

  if (defaultFlow === 'b-receiving') {
    setLineblockVisualState(stationA, pieceAId, 'sendingFree');
    setLineblockVisualState(stationB, pieceBId, 'receivingFree');
    return;
  }

  setLineblockVisualState(stationA, pieceAId, 'default');
  setLineblockVisualState(stationB, pieceBId, 'default');
}

function syncPremainAvailability(station: StationDocument, session?: SessionDocument) {
  if (!station.runtime) {
    station.runtime = {
      pendingActions: {},
      lineblockPremainLinks: Object.fromEntries(
        Object.entries(getLayoutWiring(station.layout).lineblockPremainLinks).map(([id, link]) => [
          id,
          { ...link },
        ]),
      ),
      premainSignalStates: {},
      privolavaciaSelection: null,
      activePrivolavaciaSignals: {},
      routeSelection: null,
      activeTrainRoutes: {},
      switchAlignments: {},
    };
  }

  const nextStates: StationDocument['runtime']['premainSignalStates'] = {};

  Object.values(station.runtime.lineblockPremainLinks).forEach((link) => {
    const withoutTzz = session
      ? !Object.values(session.topology.lineblockLinks).some((paired) =>
          [paired.a, paired.b].some(
            (end) => end.stationId === station.stationId && end.pieceId === link.lineblockPieceId,
          ),
        )
      : station.runtime.premainSignalStates[link.premainSignalPieceId]?.withoutTzz === true;
    nextStates[link.premainSignalPieceId] = {
      linkedLineblockPieceId: link.lineblockPieceId,
      withoutTzz,
      canBuildPath:
        withoutTzz || getLineblockVisualState(station, link.lineblockPieceId) === 'sendingFree',
    };
  });

  station.runtime.premainSignalStates = nextStates;
}

function applyRouteSelectionVisualState(
  station: StationDocument,
  selection: RuntimeRouteSelection,
) {
  const piece = station.layout.pieces[selection.sourcePieceId];
  if (!piece) {
    return;
  }

  if (piece.state.groups.button) {
    piece.state.groups.button = {
      state: getButtonVisualState(
        piece.type,
        selection.routeType,
        selection.sourcePieceType === 'departureButton' ? selection.sourceControl : null,
        piece.routeControlMode,
      ),
      variant: 'blinking',
    };
  }
}

function applyPendingRouteVisualState(station: StationDocument, action: PendingAction) {
  const sourcePieceId =
    typeof action.payload.sourcePieceId === 'string' ? action.payload.sourcePieceId : null;
  const targetPieceId =
    typeof action.payload.targetPieceId === 'string' ? action.payload.targetPieceId : null;

  if (!sourcePieceId || !targetPieceId) {
    return;
  }

  [sourcePieceId, targetPieceId].forEach((pieceId) => {
    const piece = station.layout.pieces[pieceId];
    if (!piece) {
      return;
    }

    if (piece.state.groups.button) {
      const controlKey = pieceId === sourcePieceId ? 'sourceControl' : 'targetControl';
      const explicitControl =
        action.payload[controlKey] === 'normal' || action.payload[controlKey] === 'shunt'
          ? action.payload[controlKey]
          : null;
      piece.state.groups.button = {
        state: getButtonVisualState(
          piece.type,
          action.payload.routeType === 'shunt' ? 'shunt' : 'normal',
          explicitControl,
          piece.routeControlMode,
        ),
        variant: 'blinking',
      };
    }
  });
}

function applyPendingSwitchVisualState(station: StationDocument, action: PendingAction) {
  const buttonPieceId = typeof action.payload.pieceId === 'string' ? action.payload.pieceId : null;
  const position = typeof action.payload.position === 'string' ? action.payload.position : null;
  if (!buttonPieceId || (position !== 'leftSet' && position !== 'rightSet')) {
    return;
  }

  const control = getConnectedSwitchControl(station.layout, buttonPieceId);
  const button = station.layout.pieces[buttonPieceId];
  const switchPiece = control ? station.layout.pieces[control.switchPieceId] : null;
  if (!control || !button || !switchPiece) {
    return;
  }

  button.state.groups.switch = {
    state: position === 'leftSet' ? 'leftSetting' : 'rightSetting',
    variant: 'normal',
  };

  if (switchPiece.state.groups.occupation) {
    switchPiece.state.groups.occupation = {
      state: 'setting',
      variant: 'blinking',
    };
  }
}

function applyNamedIndicatorVisualState(station: StationDocument) {
  const hasPendingRouteBuild = Object.values(station.runtime.pendingActions).some(
    (action) => action.type === 'route:build-normal' || action.type === 'route:build-shunt',
  );
  const pendingCancelDelayLabels = new Set(
    Object.values(station.runtime.pendingActions)
      .filter(
        (action) => action.type === 'route:cancel-normal' || action.type === 'route:cancel-shunt',
      )
      .map((action) => action.payload.cancelDelayLabel)
      .filter((label): label is string => typeof label === 'string'),
  );

  Object.values(station.layout.pieces).forEach((piece) => {
    if (piece.type !== 'signButtonLight') {
      return;
    }

    const label = piece.state.texts.text;
    if (!piece.state.groups.button) {
      return;
    }

    if (label === 'stavanie VC') {
      piece.state.groups.button = {
        state: hasPendingRouteBuild ? 'danger' : 'default',
        variant: 'normal',
      };
      return;
    }

    if (label === '5s' || label === '1min' || label === '3min') {
      piece.state.groups.button = {
        state: pendingCancelDelayLabels.has(label) ? 'shunt' : 'default',
        variant: 'normal',
      };
    }
  });
}

function getOccupiedPieceIdsForStation(session: SessionDocument, stationId: string) {
  const occupiedPieceIds = new Set<string>();

  Object.values(session.runtime.trains).forEach((train) => {
    train.occupiedSensors.forEach((sensor) => {
      if (sensor.stationId === stationId) {
        occupiedPieceIds.add(sensor.pieceId);
      }
    });
  });

  Object.values(session.runtime.physicalOccupations).forEach((occupation) => {
    if (occupation.occupied && occupation.stationId === stationId) {
      occupiedPieceIds.add(occupation.pieceId);
    }
  });

  return occupiedPieceIds;
}

function normalizeRobloxStationId(stationId: string) {
  return stationId.trim().toLowerCase();
}

function getSignalFacingDirection(
  pieceType: string,
  rotation: 0 | 180,
): 'left-to-right' | 'right-to-left' | null {
  const defaultDirection: 'left-to-right' | 'right-to-left' =
    pieceType === 'departureSignal' ||
    pieceType === 'departureSignalNoOcp' ||
    pieceType === 'premainSignal' ||
    pieceType === 'premainSignalNoOcp' ||
    pieceType === 'shuntSignalButtonBuffer'
      ? 'right-to-left'
      : 'left-to-right';

  if (
    pieceType !== 'blockSignal' &&
    pieceType !== 'entrySignal' &&
    pieceType !== 'entrySignalNoOcp' &&
    pieceType !== 'departureSignal' &&
    pieceType !== 'departureSignalNoOcp' &&
    pieceType !== 'premainSignal' &&
    pieceType !== 'premainSignalNoOcp' &&
    pieceType !== 'shuntSignal' &&
    pieceType !== 'shuntSignalNoOcp' &&
    pieceType !== 'shuntSignalButtonBuffer'
  ) {
    return null;
  }

  if (rotation === 180) {
    return defaultDirection === 'left-to-right' ? 'right-to-left' : 'left-to-right';
  }

  return defaultDirection;
}

function getPieceCenter(station: StationDocument, pieceId: string) {
  return getLayoutPieceCenter(station.layout, pieceId);
}

function getResolvedSignalFamily(pieceType: string): RobloxResolvedSignalFamily | null {
  // A block signal uses the same physical head/lamp contract as an entry
  // signal. Its aspect is nevertheless server-derived from AH section
  // occupancy, not from a station route.
  if (pieceType === 'blockSignal' || pieceType === 'lineblockAhSig') {
    return 'entry';
  }
  if (pieceType === 'entrySignal' || pieceType === 'entrySignalNoOcp') {
    return 'entry';
  }
  if (pieceType === 'departureSignal' || pieceType === 'departureSignalNoOcp') {
    return 'departure';
  }
  if (pieceType === 'premainSignal' || pieceType === 'premainSignalNoOcp') {
    return 'premain';
  }
  if (
    pieceType === 'shuntSignal' ||
    pieceType === 'shuntSignalNoOcp' ||
    pieceType === 'shuntSignalButtonBuffer'
  ) {
    return 'shunt';
  }

  return null;
}

function getOrderedFacingSignalsForRoute(station: StationDocument, route: ActiveTrainRoute) {
  const directionSign = route.direction === 'left-to-right' ? 1 : -1;
  return Array.from(new Set(route.signalPieceIds))
    .filter((pieceId) => {
      const piece = station.layout.pieces[pieceId];
      return (
        piece?.state.groups.signal &&
        piece.type !== 'shuntSignal' &&
        piece.type !== 'shuntSignalNoOcp' &&
        getSignalFacingDirection(piece.type, piece.rotation) === route.direction
      );
    })
    .sort((leftId, rightId) => {
      const leftX = getPieceCenter(station, leftId).x;
      const rightX = getPieceCenter(station, rightId).x;
      return (leftX - rightX) * directionSign;
    });
}

function getRouteSpeedRestriction(
  station: StationDocument,
  route: ActiveTrainRoute,
): 40 | 60 | 80 | 100 | null {
  const speeds = route.path.flatMap((step) => {
    const piece = station.layout.pieces[step.pieceId];
    if (!piece || !isDivergingSwitchTraversal(piece.type, step.traversalState)) return [];
    return [piece.switchSpeed ?? 40];
  });
  return speeds.length > 0 ? (Math.min(...speeds) as 40 | 60 | 80 | 100) : null;
}

function getBaseResolvedSignalAspect(
  family: RobloxResolvedSignalFamily,
  signalState: string,
): RobloxResolvedSignalAspect {
  if (signalState === 'default') {
    return family === 'premain' ? 'caution' : 'danger';
  }

  if (family === 'shunt') {
    return signalState === 'shunt' ? 'shunt' : 'danger';
  }

  if (family === 'premain') {
    return signalState === 'departure' ? 'proceed' : 'caution';
  }

  if (signalState === 'caution') {
    return 'caution';
  }
  if (signalState === 'departure') {
    return 'proceed';
  }
  if (signalState === 'shunt') {
    return 'shunt';
  }

  return 'danger';
}

function getRouteStartSignalId(station: StationDocument, route: ActiveTrainRoute) {
  if (route.routeType === 'shunt') {
    return (
      route.path.find(
        (step) => step.signalPieceId && route.signalPieceIds.includes(step.signalPieceId),
      )?.signalPieceId ?? null
    );
  }
  if (route.routeClass === 'platform-to-premain') {
    return route.targetPlatformDepartureSignalPieceId;
  }

  const orderedSignals = getOrderedFacingSignalsForRoute(station, route);
  if (route.routeClass === 'premain-to-platform') {
    // The entry signal governs the speed through the station switches. The
    // preceding premain signal announces that restriction after the entry has
    // been resolved, rather than receiving the entry's 40 km/h aspect itself.
    return (
      orderedSignals.find(
        (pieceId) =>
          getResolvedSignalFamily(station.layout.pieces[pieceId]?.type ?? '') === 'entry',
      ) ?? null
    );
  }

  return orderedSignals[0] ?? null;
}

function applySpeedRestrictionToResolvedAspect(
  family: RobloxResolvedSignalFamily,
  aspect: RobloxResolvedSignalAspect,
  speed: 40 | 60 | 80 | 100,
): RobloxResolvedSignalAspect {
  if (speed === 60 && aspect === 'proceed') return 'proceed60';
  if (speed === 80 && aspect === 'proceed') return 'proceed80';
  if (speed === 100 && aspect === 'proceed') return 'proceed100';
  if (family === 'departure' || family === 'entry') {
    if (aspect === 'proceed') {
      return 'proceed40Proceed';
    }
    if (aspect === 'caution') {
      return 'proceed40Caution';
    }
    return aspect;
  }

  if (family === 'premain') {
    if (aspect === 'proceed') {
      return 'proceed40Proceed';
    }
    if (aspect === 'caution') {
      return 'expect40';
    }
  }

  return aspect;
}

function hasLocalSpeedRestriction(aspect: RobloxResolvedSignalAspect | null | undefined) {
  return (
    aspect === 'proceed40' ||
    aspect === 'proceed40Caution' ||
    aspect === 'proceed40Proceed' ||
    aspect === 'proceed40Expect40' ||
    aspect === 'proceed40Expect60' ||
    aspect === 'proceed40Expect80' ||
    aspect === 'proceed40Expect100' ||
    aspect === 'proceed60' ||
    aspect === 'proceed100'
  );
}

function buildResolvedRobloxSignalAspects(station: StationDocument) {
  const projectedStation = structuredClone(station);
  projectedStation.layout = indexRouteGeometry(
    projectedStation.layout,
    JSON.stringify([station.sessionId, station.stationId]),
    tiles,
  );
  applyActiveRouteVisualState(projectedStation, tiles);

  const resolved = new Map<
    string,
    { family: RobloxResolvedSignalFamily; aspect: RobloxResolvedSignalAspect }
  >();

  Object.entries(projectedStation.layout.pieces).forEach(([pieceId, piece]) => {
    const family = getResolvedSignalFamily(piece.type);
    const signalState = (piece.type === 'lineblockAhSig' ? station.layout.pieces[pieceId] : piece)
      .state.groups.signal?.state;
    if (!family || !signalState) {
      return;
    }

    resolved.set(pieceId, {
      family,
      aspect:
        piece.type === 'lineblockAhSig' && signalState === 'shunt'
          ? 'callOn'
          : piece.type === 'lineblockAhSig' &&
              piece.ah?.combinedDistant &&
              signalState === 'departure' &&
              piece.state.groups.ahDistant?.state !== 'clear'
            ? 'caution'
            : getBaseResolvedSignalAspect(family, signalState),
    });
  });

  const normalRoutes = Object.values(station.runtime.activeTrainRoutes).filter(
    (route) => route.routeType === 'normal',
  );
  const locallyRestrictedSignals = new Map<string, 40 | 60 | 80 | 100>();

  normalRoutes.forEach((route) => {
    const speed = getRouteSpeedRestriction(station, route);
    if (!speed) {
      return;
    }

    const startSignalId = getRouteStartSignalId(station, route);
    if (!startSignalId || route.passedSignalPieceIds.includes(startSignalId)) {
      return;
    }

    const current = resolved.get(startSignalId);
    if (!current || (current.aspect !== 'proceed' && current.aspect !== 'caution')) {
      return;
    }

    const previousSpeed = locallyRestrictedSignals.get(startSignalId);
    const effectiveSpeed = previousSpeed
      ? (Math.min(previousSpeed, speed) as 40 | 60 | 80 | 100)
      : speed;
    resolved.set(startSignalId, {
      ...current,
      aspect: applySpeedRestrictionToResolvedAspect(current.family, current.aspect, effectiveSpeed),
    });
    locallyRestrictedSignals.set(startSignalId, effectiveSpeed);
  });

  const signalPlans = buildSignalRoutePlans(station, normalRoutes, tiles);
  signalPlans.forEach((plan, pieceId) => {
    // A retained route can outlive its cleared signal (train passage or
    // cancellation). Only announce speed when the next main actually permits
    // movement; a stop signal must continue to be announced as caution.
    const nextAspect = plan.nextSignalPieceId ? resolved.get(plan.nextSignalPieceId)?.aspect : null;
    if (!nextAspect || nextAspect === 'danger' || nextAspect === 'callOn') return;
    const nextSpeed = plan.nextSignalPieceId
      ? locallyRestrictedSignals.get(plan.nextSignalPieceId)
      : null;
    if (!nextSpeed) {
      return;
    }

    const current = resolved.get(pieceId);
    if (!current) {
      return;
    }

    const localSpeed = locallyRestrictedSignals.get(pieceId);
    const combinedSpeed = localSpeed
      ? (Math.min(localSpeed, nextSpeed) as 40 | 60 | 80 | 100)
      : nextSpeed;
    resolved.set(pieceId, {
      ...current,
      aspect:
        localSpeed && hasLocalSpeedRestriction(current.aspect)
          ? combinedSpeed === 40
            ? 'proceed40Expect40'
            : applySpeedRestrictionToResolvedAspect(current.family, current.aspect, combinedSpeed)
          : combinedSpeed === 40
            ? 'expect40'
            : combinedSpeed === 60
              ? 'expect60'
              : combinedSpeed === 80
                ? 'expect80'
                : 'expect100',
    });
  });

  // PN is a persisted signal override, not a normal route aspect. Apply it
  // last so route and speed resolution cannot replace the legacy `spn`
  // indication while the call-on remains active.
  Object.keys(station.runtime.activePrivolavaciaSignals).forEach((pieceId) => {
    const current = resolved.get(pieceId);
    if (current && (current.family === 'entry' || current.family === 'departure')) {
      resolved.set(pieceId, {
        ...current,
        aspect: 'callOn',
      });
    }
  });

  const entryLinks = getPremainEntryLinks(station, tiles);
  resolved.forEach((signal, pieceId) => {
    if (signal.family !== 'premain') return;
    const entryId = entryLinks.get(pieceId);
    const entry = entryId ? resolved.get(entryId)?.aspect : null;
    resolved.set(pieceId, { ...signal, aspect: getPremainAspect(entry) });
  });
  return resolved;
}

function getRoutePreStartPieceId(station: StationDocument, route: ActiveTrainRoute) {
  const sourcePiece = station.layout.pieces[route.sourcePieceId];
  if (!sourcePiece) {
    return null;
  }

  const directionSign = route.direction === 'left-to-right' ? 1 : -1;
  const anchor = getPieceAnchor(station.layout, route.sourcePieceId);
  const candidateX = anchor.x - directionSign;
  const candidateY = anchor.y;

  if (
    candidateX < 0 ||
    candidateY < 0 ||
    candidateY >= station.layout.height ||
    candidateX >= station.layout.width
  ) {
    return null;
  }

  const ref = parseCellRef(station.layout.map[candidateY][candidateX]);
  return ref.pieceId || null;
}

function getRouteCancelDelay(
  station: StationDocument,
  route: ActiveTrainRoute,
  occupiedPieceIds: Set<string>,
) {
  if (route.reservedOccupations.some((occupation) => occupiedPieceIds.has(occupation.pieceId))) {
    throw new Error('The route can no longer be cancelled because a train has already entered it.');
  }

  const preStartPieceId = getRoutePreStartPieceId(station, route);
  const firstReservedIndex = route.path.findIndex((step) =>
    route.reservedOccupations.some((reservation) => reservation.pieceId === step.pieceId),
  );
  const entranceApproachOccupied =
    route.routeClass === 'premain-to-platform' &&
    firstReservedIndex > 0 &&
    route.path.slice(0, firstReservedIndex).some((step) => occupiedPieceIds.has(step.pieceId));
  if (entranceApproachOccupied || (preStartPieceId && occupiedPieceIds.has(preStartPieceId))) {
    const label = route.routeType === 'shunt' ? '1min' : '3min';
    return {
      durationMs: route.routeType === 'shunt' ? 60_000 : 180_000,
      label,
    };
  }

  return {
    durationMs: 5_000,
    label: '5s',
  };
}

function formatPrivolavaciaCounterValue(value: number) {
  return String(Math.max(0, Math.trunc(value)))
    .padStart(6, '0')
    .slice(-6);
}

function getPrivolavaciaCounterValue(piece: StationDocument['layout']['pieces'][string]) {
  const digitKeys = ['digit6', 'digit5', 'digit4', 'digit3', 'digit2', 'digit1'] as const;
  const digits = digitKeys.map((key) => piece.state.texts[key] ?? '0').join('');
  const parsed = Number.parseInt(digits, 10);
  return Number.isFinite(parsed) ? parsed : 0;
}

function setPrivolavaciaCounterVisualState(
  station: StationDocument,
  sealedCounterPieceId: string,
  active: boolean,
  nextCounterValue?: number,
) {
  const piece = station.layout.pieces[sealedCounterPieceId];
  if (!piece || !isPrivolavaciaCounterPieceType(piece.type)) {
    return;
  }

  if (typeof nextCounterValue === 'number') {
    const formatted = formatPrivolavaciaCounterValue(nextCounterValue);
    ['digit6', 'digit5', 'digit4', 'digit3', 'digit2', 'digit1'].forEach((key, index) => {
      piece.state.texts[key] = formatted[index];
    });
  }

  if (piece.state.groups.seal) {
    piece.state.groups.seal = {
      state: active ? 'unsealed' : 'sealed',
      variant: 'normal',
    };
  }
}

function applyPrivolavaciaVisualState(station: StationDocument) {
  const selectedCounterId = station.runtime.privolavaciaSelection?.sealedCounterPieceId ?? null;
  const activeCounterIds = new Set(
    Object.values(station.runtime.activePrivolavaciaSignals).map(
      (entry) => entry.sealedCounterPieceId,
    ),
  );
  if (selectedCounterId) {
    activeCounterIds.add(selectedCounterId);
  }

  Object.entries(station.layout.pieces).forEach(([pieceId, piece]) => {
    if (!isPrivolavaciaCounterPieceType(piece.type)) {
      return;
    }
    setPrivolavaciaCounterVisualState(station, pieceId, activeCounterIds.has(pieceId));
  });

  Object.values(station.runtime.activePrivolavaciaSignals).forEach((entry) => {
    const signalPiece = station.layout.pieces[entry.signalPieceId];
    if (signalPiece?.state.groups.signal) {
      signalPiece.state.groups.signal = {
        state: 'shunt',
        variant: 'blinking',
      };
    }

    setPrivolavaciaCounterVisualState(station, entry.sealedCounterPieceId, true);
  });
}

function getPrivolavaciaLinkedSignals(station: StationDocument, sealedCounterPieceId: string) {
  return getLayoutWiring(station.layout).privolavaciaSignals[sealedCounterPieceId] ?? [];
}

function getDepartureSignalPieceIdForButton(
  station: StationDocument,
  departureButtonPieceId: string,
) {
  const anchor = getPieceAnchor(station.layout, departureButtonPieceId);

  for (const directionX of [-1, 1]) {
    const signalCell = {
      x: anchor.x + directionX,
      y: anchor.y,
    };

    if (
      signalCell.x < 0 ||
      signalCell.y < 0 ||
      signalCell.y >= station.layout.height ||
      signalCell.x >= station.layout.width
    ) {
      continue;
    }

    const ref = parseCellRef(station.layout.map[signalCell.y][signalCell.x]);
    const piece = station.layout.pieces[ref.pieceId];
    if (piece?.type === 'departureSignal' || piece?.type === 'departureSignalNoOcp') {
      return ref.pieceId;
    }
  }

  return null;
}

function getEntrySignalPieceIdForPremain(station: StationDocument, premainSignalPieceId: string) {
  return getPremainEntrySignal(station, premainSignalPieceId, tiles);
}

function getPrivolavaciaSignalPieceIdForControl(station: StationDocument, pieceId: string) {
  const piece = station.layout.pieces[pieceId];
  if (!piece) {
    return null;
  }

  if (piece.type === 'departureButton' || isTrainRouteButton(piece)) {
    return getDepartureSignalPieceIdForButton(station, pieceId);
  }

  if (piece.type === 'premainSignal' || piece.type === 'premainSignalNoOcp') {
    return getEntrySignalPieceIdForPremain(station, pieceId);
  }

  return isPrivolavaciaSignalPieceType(piece.type) ? pieceId : null;
}

function cancelPrivolavaciaSignal(station: StationDocument, signalPieceId: string) {
  delete station.runtime.activePrivolavaciaSignals[signalPieceId];
  if (
    station.runtime.privolavaciaSelection &&
    !station.layout.pieces[station.runtime.privolavaciaSelection.sealedCounterPieceId]
  ) {
    station.runtime.privolavaciaSelection = null;
  }
}

function activatePrivolavaciaSignal(
  station: StationDocument,
  sealedCounterPieceId: string,
  signalPieceId: string,
  activatedAt: string,
) {
  const sealedCounterPiece = station.layout.pieces[sealedCounterPieceId];
  const signalPiece = station.layout.pieces[signalPieceId];
  if (
    !sealedCounterPiece ||
    !signalPiece ||
    !isPrivolavaciaCounterPieceType(sealedCounterPiece.type) ||
    !isPrivolavaciaSignalPieceType(signalPiece.type)
  ) {
    throw new Error('The selected PN counter or signal was not found.');
  }

  const linkedSignalIds = getPrivolavaciaLinkedSignals(station, sealedCounterPieceId);
  if (!linkedSignalIds.includes(signalPieceId)) {
    throw new Error('The selected signal is not linked to this PN counter.');
  }

  const currentCounterValue = getPrivolavaciaCounterValue(sealedCounterPiece);
  setPrivolavaciaCounterVisualState(station, sealedCounterPieceId, true, currentCounterValue + 1);
  station.runtime.activePrivolavaciaSignals[signalPieceId] = {
    signalPieceId,
    sealedCounterPieceId,
    activatedAt,
  };
}

function applyRuntimeState(station: StationDocument) {
  applyActiveRouteVisualState(station, tiles);

  if (station.runtime.routeSelection) {
    applyRouteSelectionVisualState(station, station.runtime.routeSelection);
  }

  Object.values(station.runtime.pendingActions).forEach((action) => {
    if (
      action.type === 'route:build-normal' ||
      action.type === 'route:cancel-normal' ||
      action.type === 'route:build-shunt' ||
      action.type === 'route:cancel-shunt'
    ) {
      applyPendingRouteVisualState(station, action);
    }
    if (action.type === 'switch:set-position') {
      applyPendingSwitchVisualState(station, action);
    }
  });

  applyPrivolavaciaVisualState(station);
  applyNamedIndicatorVisualState(station);
}

function ensureSessionRuntimeState(session: SessionDocument) {
  session.mockMode ??= true;
  session.interpreter ??= { kind: 'mock' };
  if (session.interpreter.kind === 'roblox') {
    session.interpreter.heartbeat ??= {
      lastHeartbeatAt: null,
    };
  }
  session.runtime ??= {
    trains: {},
    lineblocks: {},
    physicalOccupations: {},
  };
  session.runtime.trains ??= {};
  session.runtime.lineblocks ??= {};
  session.runtime.physicalOccupations ??= {};
  session.runtime.levelCrossingDirectionLocks ??= {};

  Object.values(session.topology.lineblockLinks).forEach((link) => {
    link.defaultFlow = normalizeLineblockDefaultFlow(link.defaultFlow);
  });

  Object.values(session.runtime.trains).forEach((train) => {
    train.occupiedSensors.forEach((sensor) => {
      sensor.routeId ??= null;
    });
  });

  Object.keys(session.topology.lineblockLinks).forEach((linkId) => {
    session.runtime.lineblocks[linkId] ??= {
      arrivalAcknowledgementEligible: false,
      entryPassed: false,
      entryReleasePieceIds: [],
      trainId: null,
      updatedAt: session.updatedAt,
    };
    session.runtime.lineblocks[linkId].entryPassed ??= false;
    session.runtime.lineblocks[linkId].entryReleasePieceIds ??= [];
  });

  return session;
}

export function isRobloxSessionLive(
  session: {
    status: SessionDocument['status'];
    interpreter:
      | { kind: 'mock' }
      | Pick<Extract<SessionDocument['interpreter'], { kind: 'roblox' }>, 'kind' | 'heartbeat'>;
  },
  now = Date.now(),
) {
  if (session.interpreter.kind !== 'roblox' || session.status !== 'active') {
    return false;
  }

  const heartbeatAt = session.interpreter.heartbeat.lastHeartbeatAt;
  if (!heartbeatAt) {
    return false;
  }

  const heartbeatTime = Date.parse(heartbeatAt);
  if (Number.isNaN(heartbeatTime)) {
    return false;
  }

  return now - heartbeatTime <= ROBLOX_SESSION_HEARTBEAT_TIMEOUT_MS;
}

function applySessionTrainOccupations(station: StationDocument, session: SessionDocument) {
  syncPremainAvailability(station, session);
  const mockOccupiedSensors = Object.values(session.runtime.trains).flatMap((train) =>
    train.occupiedSensors
      .filter((sensor) => sensor.stationId === station.stationId)
      .map((sensor) => ({
        pieceId: sensor.pieceId,
        occupationState: sensor.occupationState,
      })),
  );
  const physicalOccupiedSensors = Object.values(session.runtime.physicalOccupations)
    .filter((occupation) => occupation.occupied && occupation.stationId === station.stationId)
    .filter((occupation) => {
      const piece = station.layout.pieces[occupation.pieceId];
      if (!piece || !isPhysicalSwitchType(piece.type) || occupation.traversalState === null) {
        return true;
      }

      return isOccupationVisibleForSwitchAlignment(
        piece.type,
        occupation.traversalState,
        station.runtime.switchAlignments[occupation.pieceId]?.traversableState,
      );
    })
    .map((occupation) => ({
      pieceId: occupation.pieceId,
      occupationState: occupation.traversalState ?? 'occupied',
    }));
  applyTrainOccupationVisualState(station, [...mockOccupiedSensors, ...physicalOccupiedSensors]);
  Object.values(station.runtime.pendingActions).forEach((action) => {
    if (action.type === 'switch:set-position') {
      applyPendingSwitchVisualState(station, action);
    }
  });
}

/**
 * Lineblocks use the already-authored boundary of a station: the side of the entry
 * signal opposite its direction of travel is the station-adjacent line
 * section. No separate sensor-to-section mapping is needed; every existing
 * occupation tile on that side belongs to that section.
 */
function isLineblockAdjacentSectionOccupied(
  station: StationDocument,
  session: SessionDocument,
  lineblockPieceId: string,
) {
  if (!isAhLineblockPieceType(station.layout.pieces[lineblockPieceId]?.type)) {
    const sections = lineblockDetectionSections(station, lineblockPieceId);
    if (!sections.lineAssignmentValid) return null;
    const reports = Object.values(session.runtime.physicalOccupations).filter(
      (report) =>
        report.stationId === station.stationId && sections.linePieceIds.includes(report.pieceId),
    );
    const occupied =
      reports.some((report) => report.occupied) ||
      Object.values(session.runtime.trains).some((train) =>
        train.occupiedSensors.some(
          (sensor) =>
            sensor.stationId === station.stationId &&
            sections.linePieceIds.includes(sensor.pieceId),
        ),
      );
    if (occupied) return true;
    if (
      session.interpreter.kind === 'roblox' &&
      sections.linePieceIds.some((id) => !reports.some((report) => report.pieceId === id))
    )
      return null;
    return false;
  }
  const premainLink = station.runtime.lineblockPremainLinks[lineblockPieceId];
  if (!premainLink) return null;
  const entrySignalPieceId = getPremainEntryLinks(station, tiles).get(
    premainLink.premainSignalPieceId,
  );
  const entrySignal = entrySignalPieceId ? station.layout.pieces[entrySignalPieceId] : null;
  if (!entrySignalPieceId || !entrySignal) return null;

  const entryX = getPieceCenter(station, entrySignalPieceId).x;
  const premainX = getPieceCenter(station, premainLink.premainSignalPieceId).x;
  if (entryX === premainX) return null;
  const isOutsideEntry = (pieceId: string) => {
    const candidate = station.layout.pieces[pieceId];
    if (!candidate || !candidate.state.groups.occupation) return false;
    const candidateX = getPieceCenter(station, pieceId).x;
    return premainX < entryX ? candidateX < entryX : candidateX > entryX;
  };

  const mockOccupied = Object.values(session.runtime.trains).some((train) =>
    train.occupiedSensors.some(
      (sensor) => sensor.stationId === station.stationId && isOutsideEntry(sensor.pieceId),
    ),
  );
  const physicalOccupied = Object.values(session.runtime.physicalOccupations).some(
    (occupation) =>
      occupation.occupied &&
      occupation.stationId === station.stationId &&
      isOutsideEntry(occupation.pieceId),
  );
  return mockOccupied || physicalOccupied;
}

function syncAhBlockSignalAspects(station: StationDocument, session: SessionDocument) {
  Object.values(station.layout.pieces).forEach((piece) => {
    if (piece.type === 'lineblockAhSig' && piece.state.groups.signal) {
      piece.state.groups.signal = { state: 'default', variant: 'normal' };
    }
  });

  getLayoutWiring(station.layout).ahBlockSignals.forEach(
    ({ lineblockPieceId, blockSignalPieceId }) => {
      const lineblock = station.layout.pieces[lineblockPieceId];
      const blockSignal = station.layout.pieces[blockSignalPieceId];
      if (!lineblock || !blockSignal || !isAhLineblockPieceType(lineblock.type)) return;
      if (!isBlockSignalPieceType(blockSignal.type) || !blockSignal.state.groups.signal) return;

      const occupied = isLineblockAdjacentSectionOccupied(station, session, lineblockPieceId);
      const callOnActive = Boolean(station.runtime.activePrivolavaciaSignals[blockSignalPieceId]);
      // Missing boundary wiring is fail-safe: a block signal may only clear
      // once the existing entry-signal boundary can be resolved.
      blockSignal.state.groups.signal = {
        state: callOnActive ? 'shunt' : occupied === false ? 'departure' : 'danger',
        variant: callOnActive ? 'blinking' : 'normal',
      };
      if (lineblock.type === 'lineblockAhSig' && lineblock.state.groups.signal) {
        lineblock.state.groups.signal = {
          state: callOnActive ? 'shunt' : occupied === false ? 'departure' : 'default',
          variant: callOnActive ? 'blinking' : 'normal',
        };
      }
    },
  );
}

function calculateDistantBlockSignalLinks(station: StationDocument) {
  const links: Array<{ distantSignalPieceId: string; mainSignalPieceId: string }> = [];
  const signalPieceIds = Object.keys(station.layout.pieces);
  const ahBlockSignalPieceIds = new Set(
    getLayoutWiring(station.layout).ahBlockSignals.map((link) => link.blockSignalPieceId),
  );
  const isMainSignal = (pieceType: string) =>
    pieceType === 'entrySignal' ||
    pieceType === 'entrySignalNoOcp' ||
    pieceType === 'departureSignal' ||
    pieceType === 'departureSignalNoOcp' ||
    isBlockSignalPieceType(pieceType);

  signalPieceIds.forEach((distantSignalPieceId) => {
    const distantSignal = station.layout.pieces[distantSignalPieceId];
    if (
      !distantSignal ||
      (distantSignal.type !== 'premainSignal' && distantSignal.type !== 'premainSignalNoOcp')
    ) {
      return;
    }

    const direction = getSignalFacingDirection(distantSignal.type, distantSignal.rotation);
    if (!direction) return;
    const distantCenter = getPieceCenter(station, distantSignalPieceId);
    const nextMainSignalId = signalPieceIds
      .filter((pieceId) => pieceId !== distantSignalPieceId)
      .filter((pieceId) => {
        const candidate = station.layout.pieces[pieceId];
        if (!candidate || !isMainSignal(candidate.type)) return false;
        const center = getPieceCenter(station, pieceId);
        if (center.y !== distantCenter.y) return false;
        return direction === 'left-to-right'
          ? center.x > distantCenter.x
          : center.x < distantCenter.x;
      })
      .sort((leftId, rightId) => {
        const leftDistance = Math.abs(getPieceCenter(station, leftId).x - distantCenter.x);
        const rightDistance = Math.abs(getPieceCenter(station, rightId).x - distantCenter.x);
        return leftDistance - rightDistance;
      })[0];

    if (
      !nextMainSignalId ||
      !isBlockSignalPieceType(station.layout.pieces[nextMainSignalId].type) ||
      !ahBlockSignalPieceIds.has(nextMainSignalId)
    ) {
      // The normal route resolver remains authoritative for a distant whose
      // next signal is an entry/departure signal (including its blink states).
      return;
    }

    links.push({ distantSignalPieceId, mainSignalPieceId: nextMainSignalId });
  });
  return links;
}

function syncDistantSignalsForBlockSignals(station: StationDocument) {
  const links = staticRouteGeometry(station.layout, 'distant-block-signals', () =>
    calculateDistantBlockSignalLinks(station),
  );
  for (const { distantSignalPieceId, mainSignalPieceId } of links) {
    const distant = station.layout.pieces[distantSignalPieceId];
    if (!distant.state.groups.signal) continue;
    const nextState = station.layout.pieces[mainSignalPieceId].state.groups.signal?.state;
    distant.state.groups.signal = {
      state: nextState === 'default' || nextState === 'danger' ? 'caution' : 'departure',
      variant: 'normal',
    };
  }
}

function releaseAhSections(station: StationDocument, session: SessionDocument) {
  for (const link of Object.values(session.topology.lineblockLinks)) {
    const side =
      link.a.stationId === station.stationId
        ? 'a'
        : link.b.stationId === station.stationId
          ? 'b'
          : null;
    if (!side) continue;
    const config = ahConfiguration(station.layout.pieces[link[side].pieceId]);
    if (!config) continue;
    const entryId =
      config.entrySignalPieceId ??
      getEntrySignalPieceIdForPremain(
        station,
        station.runtime.lineblockPremainLinks[link[side].pieceId]?.premainSignalPieceId ?? '',
      );
    const entry = entryId ? station.layout.pieces[entryId] : undefined;
    const state = ahState(session, link);
    // Departure-side release is sectional. Receiver release additionally requires a known entry on Stop.
    releaseAhSection(
      state,
      config,
      side,
      !!entry &&
        !station.runtime.activePrivolavaciaSignals[entryId!] &&
        ['default', 'danger'].includes(entry.state.groups.signal?.state),
    );
  }
}

function applyRuntimeStateWithTrainOccupations(station: StationDocument, session: SessionDocument) {
  applyRuntimeState(station);
  applySessionTrainOccupations(station, session);
  syncAhBlockSignalAspects(station, session);
  projectAh(station, session);
  syncPremainAvailability(station);
  syncDistantSignalsForBlockSignals(station);
}

function isPhysicalSwitchPieceType(pieceType: string) {
  return isPhysicalSwitchType(pieceType);
}

function normalizeRobloxOccupationTraversalState(pieceType: string, traversalState: string | null) {
  // The original bridge used `t` for every Diagonal part. That is the visual
  // occupation state for a single switch, but a single extended switch uses
  // `blTtr` for its diagonal route. Keep accepting the old value so a bridge
  // update cannot leave an existing physical occupation under a stale key.
  if (
    (pieceType === 'singleExtendedSwitch' || pieceType === 'singleMegaSwitch') &&
    traversalState === 't'
  ) {
    return 'blTtr';
  }

  return traversalState;
}

function getSpawnOccupationState(station: StationDocument, pieceId: string, row: number) {
  const piece = station.layout.pieces[pieceId];
  if (!piece?.state.groups.occupation) {
    return null;
  }

  const alignedState = station.runtime.switchAlignments[pieceId]?.traversableState;
  if (alignedState) {
    if (piece.type === 'singleSwitch' && alignedState === 'blTtr') {
      return 't';
    }
    return alignedState;
  }

  const anchor = getPieceAnchor(station.layout, pieceId);
  if (piece.type === 'crossoverSwitch') {
    return row === anchor.y ? 't' : 'b';
  }
  if (piece.type === 'singleSwitch') {
    return row === anchor.y ? 't' : 'blTbr';
  }
  if (piece.type === 'extendedSwitch') {
    return row === anchor.y ? 'blTtr' : row === anchor.y + 1 ? 'blTmr' : 'blTbr';
  }

  return 'occupied';
}

function getSpawnSensorPositions(
  station: StationDocument,
  frontPieceId: string,
  direction: TrainDirection,
  length: number,
) {
  const frontPiece = station.layout.pieces[frontPieceId];
  if (!frontPiece?.state.groups.occupation) {
    throw new Error('The selected starting segment does not have an occupation sensor.');
  }

  const anchor = getPieceAnchor(station.layout, frontPieceId);
  const rearDirection = direction === 'left-to-right' ? -1 : 1;
  const sensors: MockTrain['occupiedSensors'] = [];
  const seen = new Set<string>();

  for (
    let x = anchor.x;
    x >= 0 && x < station.layout.width && sensors.length < length;
    x += rearDirection
  ) {
    const cellRef = station.layout.map[anchor.y]?.[x];
    if (!cellRef) {
      break;
    }

    const { pieceId } = parseCellRef(cellRef);
    if (seen.has(pieceId)) {
      continue;
    }
    seen.add(pieceId);

    if (station.layout.pieces[pieceId]?.type === 'filler') {
      break;
    }

    const occupationState = getSpawnOccupationState(station, pieceId, anchor.y);
    if (occupationState) {
      sensors.push({
        stationId: station.stationId,
        pieceId,
        occupationState,
        routeId: null,
      });
    }
  }

  if (sensors.length !== length) {
    throw new Error(
      `Only ${sensors.length} connected occupation sensors fit behind the selected front segment.`,
    );
  }

  return sensors;
}

function hasOppositeSideStoppingSignal(station: StationDocument, route: ActiveTrainRoute) {
  const targetPiece = station.layout.pieces[route.targetPieceId];
  if (
    !targetPiece ||
    (targetPiece.type !== 'shuntButton' &&
      targetPiece.type !== 'shuntButtonNoOcp' &&
      targetPiece.type !== 'shuntSignalButtonBuffer')
  ) {
    return false;
  }

  const targetAnchor = getPieceAnchor(station.layout, route.targetPieceId);
  const directionSign = route.direction === 'left-to-right' ? 1 : -1;
  const signalCellX = targetAnchor.x - directionSign;
  if (signalCellX < 0 || signalCellX >= station.layout.width) {
    return false;
  }

  const ref = parseCellRef(station.layout.map[targetAnchor.y]?.[signalCellX] ?? '');
  const piece = station.layout.pieces[ref.pieceId];
  return (
    piece?.type === 'departureSignal' ||
    piece?.type === 'departureSignalNoOcp' ||
    piece?.type === 'shuntSignal' ||
    piece?.type === 'shuntSignalNoOcp'
  );
}

function appendShuntButtonTailClearanceSteps(
  station: StationDocument,
  route: ActiveTrainRoute,
  steps: TrainMovementStep[],
  trainLength: number,
) {
  if (
    route.cancelledSuffixFromPieceId ||
    !hasOppositeSideStoppingSignal(station, route) ||
    trainLength <= 1
  ) {
    return steps;
  }

  const lastStep = steps.at(-1);
  if (!lastStep) {
    return steps;
  }

  const directionSign = route.direction === 'left-to-right' ? 1 : -1;
  const anchor = getPieceAnchor(station.layout, lastStep.pieceId);
  const extraSteps: TrainMovementStep[] = [];
  const seen = new Set(steps.map((step) => step.pieceId));

  for (
    let x = anchor.x + directionSign;
    x >= 0 && x < station.layout.width && extraSteps.length < trainLength - 1;
    x += directionSign
  ) {
    const cellRef = station.layout.map[anchor.y]?.[x];
    if (!cellRef) {
      break;
    }

    const { pieceId } = parseCellRef(cellRef);
    if (seen.has(pieceId)) {
      continue;
    }
    seen.add(pieceId);

    const piece = station.layout.pieces[pieceId];
    if (!piece || piece.type === 'filler') {
      break;
    }
    if (!piece.state.groups.occupation) {
      continue;
    }

    extraSteps.push({
      stationId: station.stationId,
      routeId: route.id,
      routeStepIndex: route.path.length + extraSteps.length,
      pieceId,
      traversalState: route.path.at(-1)?.traversalState ?? '0',
      occupationState: getSpawnOccupationState(station, pieceId, anchor.y),
      signalPieceId: null,
    });
  }

  return [...steps, ...extraSteps];
}

function getRouteSteps(
  station: StationDocument,
  route: ActiveTrainRoute,
  trainLength = 1,
): TrainMovementStep[] {
  const steps = route.path.map((step, routeStepIndex) => ({
    stationId: station.stationId,
    routeId: route.id,
    routeStepIndex,
    pieceId: step.pieceId,
    traversalState: step.traversalState,
    occupationState: step.occupationState,
    signalPieceId: step.signalPieceId,
  }));

  const lastStep = steps.at(-1);
  const lastPieceType = lastStep ? station.layout.pieces[lastStep.pieceId]?.type : null;
  const retainTargetButtonStep = hasOppositeSideStoppingSignal(station, route);
  if (
    lastStep &&
    !retainTargetButtonStep &&
    (lastPieceType === 'departureButton' ||
      lastPieceType === 'shuntButton' ||
      lastPieceType === 'shuntButtonNoOcp' ||
      lastPieceType === 'shuntSignalButtonBuffer')
  ) {
    steps.pop();
  }

  return appendShuntButtonTailClearanceSteps(station, route, steps, trainLength);
}

type ExitPoint = {
  x: number;
  y: number;
};

const PN_TRAVERSAL_FALLBACK_TYPES: Record<string, string> = {
  singleMegaSwitchNoOcp: 'singleMegaSwitch',
  departureSignalNoOcp: 'departureSignal',
  entrySignalNoOcp: 'entrySignal',
  premainSignalNoOcp: 'premainSignal',
  shuntSignalNoOcp: 'shuntSignal',
  singleSwitchNoOcp: 'singleSwitch',
  crossoverSwitchNoOcp: 'crossoverSwitch',
  extendedSwitchNoOcp: 'extendedSwitch',
  trackNoOcp: 'track',
  trackSignNoOcp: 'trackSign',
};

function toOffsetKey(point: ExitPoint) {
  return `${point.x},${point.y}`;
}

function parseOffsetKey(key: string): ExitPoint {
  const [x, y] = key.split(',').map(Number);
  return { x, y };
}

function normalizeDirectionSign(direction: TrainDirection) {
  return direction === 'left-to-right' ? 1 : -1;
}

function isAnySignalPieceType(pieceType: string | undefined) {
  return (
    pieceType === 'entrySignal' ||
    pieceType === 'entrySignalNoOcp' ||
    pieceType === 'departureSignal' ||
    pieceType === 'departureSignalNoOcp' ||
    pieceType === 'premainSignal' ||
    pieceType === 'premainSignalNoOcp' ||
    pieceType === 'shuntSignal' ||
    pieceType === 'shuntSignalNoOcp' ||
    pieceType === 'shuntSignalButtonBuffer'
  );
}

function getPnTraversalTile(pieceType: string) {
  const tile = tiles[pieceType];
  if (tile?.traversable !== false) {
    return tile;
  }

  const fallbackType = PN_TRAVERSAL_FALLBACK_TYPES[pieceType];
  return fallbackType ? tiles[fallbackType] : tile;
}

function getPnTraversalEdgeStep(
  station: StationDocument,
  pieceId: string,
  edge: ExitPoint,
): ExitPoint | null {
  const anchor = getPieceAnchor(station.layout, pieceId);
  const localCells = getPieceCells(station.layout, pieceId).map(([x, y]) => ({
    x: x - anchor.x,
    y: y - anchor.y,
  }));
  const adjacentSourceCell = localCells
    .filter((cell) => Math.abs(edge.x - cell.x) + Math.abs(edge.y - cell.y) === 1)
    .sort((left, right) => Math.abs(edge.y - left.y) - Math.abs(edge.y - right.y))[0];

  if (!adjacentSourceCell) {
    return null;
  }

  return {
    x: edge.x - adjacentSourceCell.x,
    y: edge.y - adjacentSourceCell.y,
  };
}

function transformPnExternalPoint(
  point: ExitPoint,
  space: { x: number; y: number },
  rotation: 0 | 180,
  mirrored: boolean,
) {
  const [x, y] = transformPoint(point.x, point.y, space, { rotation, mirrored });
  return { x, y };
}

function getPnTraversalOptions(station: StationDocument, pieceId: string) {
  const piece = station.layout.pieces[pieceId];
  if (!piece) {
    return [];
  }

  const tile = getPnTraversalTile(piece.type);
  if (!tile || tile.traversable === false) {
    return [];
  }

  const alignedState = station.runtime.switchAlignments[pieceId]?.traversableState;

  return Object.entries(tile.traversable).flatMap(([stateKey, routes]) => {
    if (alignedState && stateKey !== alignedState) {
      return [];
    }

    return Object.entries(routes ?? {}).map(([entryKey, exitKey]) => ({
      state: stateKey,
      entry: transformPnExternalPoint(
        parseOffsetKey(entryKey),
        tile.space,
        piece.rotation,
        piece.mirrored,
      ),
      exit: transformPnExternalPoint(
        parseOffsetKey(exitKey),
        tile.space,
        piece.rotation,
        piece.mirrored,
      ),
      occupationState: piece.state.groups.occupation
        ? stateKey === '0'
          ? 'reserved'
          : stateKey
        : null,
    }));
  });
}

function getPnNeighborTraversal(station: StationDocument, sourcePieceId: string, exit: ExitPoint) {
  const sourceAnchor = getPieceAnchor(station.layout, sourcePieceId);
  const step = getPnTraversalEdgeStep(station, sourcePieceId, exit);
  if (!step) {
    return null;
  }

  const neighborCell = {
    x: sourceAnchor.x + exit.x,
    y: sourceAnchor.y + exit.y,
  };

  if (
    neighborCell.x < 0 ||
    neighborCell.y < 0 ||
    neighborCell.y >= station.layout.height ||
    neighborCell.x >= station.layout.width
  ) {
    return null;
  }

  const neighborRef = parseCellRef(station.layout.map[neighborCell.y][neighborCell.x]);
  const neighborAnchor = getPieceAnchor(station.layout, neighborRef.pieceId);
  return {
    pieceId: neighborRef.pieceId,
    entry: {
      x: neighborCell.x - neighborAnchor.x - step.x,
      y: neighborCell.y - neighborAnchor.y - step.y,
    },
  };
}

function buildPrivolavaciaSteps(station: StationDocument, train: MockTrain, signalPieceId: string) {
  const directionSign = normalizeDirectionSign(train.direction);
  const startEntry = directionSign > 0 ? { x: -1, y: 0 } : { x: 1, y: 0 };
  const visited = new Set<string>();
  const steps: TrainMovementStep[] = [];

  let currentPieceId: string | null = signalPieceId;
  let currentEntry: ExitPoint | null = startEntry;

  while (currentPieceId && currentEntry) {
    const pieceId = currentPieceId;
    const entryPoint = currentEntry;
    const visitedKey = `${pieceId}:${toOffsetKey(entryPoint)}`;
    if (visited.has(visitedKey)) {
      break;
    }
    visited.add(visitedKey);

    const piece = station.layout.pieces[pieceId];
    if (!piece) {
      break;
    }

    const option = getPnTraversalOptions(station, pieceId).find((candidate) => {
      return (
        toOffsetKey(candidate.entry) === toOffsetKey(entryPoint) &&
        Math.sign(getPnTraversalEdgeStep(station, pieceId, candidate.exit)?.x ?? 0) ===
          directionSign
      );
    });

    if (!option) {
      break;
    }

    steps.push({
      stationId: station.stationId,
      routeId: `pn:${signalPieceId}`,
      routeStepIndex: steps.length,
      pieceId,
      traversalState: option.state,
      occupationState: option.occupationState,
      signalPieceId: isAnySignalPieceType(piece.type) ? pieceId : null,
    });

    if (pieceId !== signalPieceId && isAnySignalPieceType(piece.type)) {
      break;
    }

    const neighbor = getPnNeighborTraversal(station, pieceId, option.exit);
    if (!neighbor) {
      break;
    }

    currentPieceId = neighbor.pieceId;
    currentEntry = neighbor.entry;
  }

  return steps;
}

function findPrivolavaciaMovement(station: StationDocument, train: MockTrain) {
  const directionSign = normalizeDirectionSign(train.direction);
  const frontAnchor = getPieceAnchor(station.layout, train.location.pieceId);

  const candidateSignalIds = Object.keys(station.runtime.activePrivolavaciaSignals)
    .filter((signalPieceId) => {
      const signalPiece = station.layout.pieces[signalPieceId];
      if (!signalPiece) {
        return false;
      }

      const signalAnchor = getPieceAnchor(station.layout, signalPieceId);
      return (
        signalAnchor.y === frontAnchor.y &&
        (signalAnchor.x - frontAnchor.x) * directionSign >= 0 &&
        (signalAnchor.x - frontAnchor.x) * directionSign <= 2
      );
    })
    .sort((leftId, rightId) => {
      const leftDistance =
        (getPieceAnchor(station.layout, leftId).x - frontAnchor.x) * directionSign;
      const rightDistance =
        (getPieceAnchor(station.layout, rightId).x - frontAnchor.x) * directionSign;
      return leftDistance - rightDistance;
    });

  const signalPieceId = candidateSignalIds[0];
  if (!signalPieceId) {
    return null;
  }

  const steps = buildPrivolavaciaSteps(station, train, signalPieceId);
  if (steps.length === 0) {
    return null;
  }

  const startIndex = steps.findIndex((step) => step.pieceId === train.location.pieceId);
  const remainingSteps = startIndex >= 0 ? steps.slice(startIndex + 1) : steps;
  if (remainingSteps.length === 0) {
    return null;
  }

  return {
    signalPieceId,
    steps: remainingSteps,
  };
}

function findNextLocalRoute(station: StationDocument, train: MockTrain) {
  const routes = Object.values(station.runtime.activeTrainRoutes).filter(
    (route) => route.direction === train.direction && route.path.length > 0,
  );

  if (train.location.routeId) {
    const currentRoute = station.runtime.activeTrainRoutes[train.location.routeId];
    if (currentRoute && train.location.routeStepIndex !== null) {
      const remainingSteps = getRouteSteps(station, currentRoute, train.length).slice(
        train.location.routeStepIndex + 1,
      );
      if (remainingSteps.length > 0) {
        return {
          route: currentRoute,
          steps: remainingSteps,
        };
      }
    }
  }

  for (const route of routes) {
    const currentStepIndex = route.path.findIndex(
      (step) => step.pieceId === train.location.pieceId,
    );
    if (currentStepIndex < 0) {
      continue;
    }

    const remainingSteps = getRouteSteps(station, route, train.length).filter(
      (step) => step.routeStepIndex > currentStepIndex,
    );
    if (remainingSteps.length > 0) {
      return {
        route,
        steps: remainingSteps,
      };
    }
  }

  const frontAnchor = getPieceAnchor(station.layout, train.location.pieceId);
  const directionSign = train.direction === 'left-to-right' ? 1 : -1;
  const candidates = routes
    .map((route) => {
      const firstStep = route.path[0];
      const firstAnchor = getPieceAnchor(station.layout, firstStep.pieceId);
      return {
        route,
        distance: (firstAnchor.x - frontAnchor.x) * directionSign,
        sameRow: firstAnchor.y === frontAnchor.y,
      };
    })
    .filter((candidate) => candidate.sameRow && candidate.distance > 0 && candidate.distance <= 2)
    .sort((a, b) => a.distance - b.distance);

  const candidate = candidates[0];
  return candidate
    ? { route: candidate.route, steps: getRouteSteps(station, candidate.route, train.length) }
    : null;
}

function mergeCrossoverAlignment(current: string | undefined, incoming: string) {
  if (!current || current === incoming) {
    return incoming;
  }

  if (current === 'blTtr' || incoming === 'blTtr') {
    throw new Error('The crossover is aligned incompatibly with another active route.');
  }

  const straightStates = new Set(['t', 'b', 'tlTtrAblTbr']);
  if (straightStates.has(current) && straightStates.has(incoming)) {
    return 'tlTtrAblTbr';
  }

  throw new Error('The crossover is aligned incompatibly with another active route.');
}

function crossoverAlignmentAllows(current: string, required: string) {
  if (
    current === required ||
    (current === 'tlTtrAblTbr' && (required === 't' || required === 'b'))
  ) {
    return true;
  }
  return false;
}

function applyRouteSwitchAlignments(
  station: StationDocument,
  session: SessionDocument,
  route: ActiveTrainRoute,
) {
  route.path.forEach((step) => {
    const piece = station.layout.pieces[step.pieceId];
    if (!piece || !isPhysicalSwitchPieceType(piece.type)) {
      return;
    }

    const current = station.runtime.switchAlignments[step.pieceId]?.traversableState;
    const occupied = Object.values(session.runtime.trains).some((train) =>
      train.occupiedSensors.some(
        (sensor) => sensor.stationId === station.stationId && sensor.pieceId === step.pieceId,
      ),
    );
    if (
      occupied &&
      current &&
      (isCrossoverSwitchType(piece.type)
        ? !crossoverAlignmentAllows(current, step.traversalState)
        : current !== step.traversalState)
    ) {
      throw new Error(`Switch "${step.pieceId}" cannot move while occupied.`);
    }

    const activeStates = Object.values(station.runtime.activeTrainRoutes).flatMap((activeRoute) =>
      activeRoute.reservedOccupations.some((occupation) => occupation.pieceId === step.pieceId)
        ? activeRoute.path
            .filter((activeStep) => activeStep.pieceId === step.pieceId)
            .map((activeStep) => activeStep.traversalState)
        : [],
    );
    const traversableState = isCrossoverSwitchType(piece.type)
      ? ([...activeStates, step.traversalState].reduce<string | undefined>(
          (merged, state) => mergeCrossoverAlignment(merged, state),
          undefined,
        ) ?? step.traversalState)
      : step.traversalState;

    if (
      !isCrossoverSwitchType(piece.type) &&
      activeStates.some((state) => state !== step.traversalState)
    ) {
      throw new Error(
        `Switch "${step.pieceId}" is required in another position by an active route.`,
      );
    }

    if (!isSwitchTraversalAllowedByButtonLocks(station, step.pieceId, step.traversalState)) {
      throw new Error(`Switch "${step.pieceId}" is fixed in another position.`);
    }

    const motorPositions = {
      ...(station.runtime.switchAlignments[step.pieceId]?.motorPositions ?? {}),
      ...getRequiredSwitchMotorPositions(piece.type, step.traversalState),
    };
    const physicalTraversableState =
      getTraversableStateForMotorPositions(piece.type, motorPositions) ?? traversableState;

    station.runtime.switchAlignments[step.pieceId] = {
      traversableState: physicalTraversableState,
      motorPositions,
      updatedAt: nowIso(),
    };
  });
}

function hydrateLegacyActiveRoutePaths(station: StationDocument, session: SessionDocument) {
  let changed = false;

  Object.values(station.runtime.activeTrainRoutes).forEach((route) => {
    if (route.path.length > 0) {
      return;
    }

    try {
      const rebuilt = buildRouteFromSelection(
        station,
        route.sourcePieceId,
        route.targetPieceId,
        tiles,
        route.routeType,
        false,
      );
      if (rebuilt.routeClass !== route.routeClass || rebuilt.direction !== route.direction) {
        return;
      }

      route.path = rebuilt.path;
      route.passedSignalPieceIds ??= [];
      applyRouteSwitchAlignments(station, session, route);
      changed = true;
    } catch (error) {
      console.warn(
        `[route-migration] Unable to rebuild ${station.sessionId}/${station.stationId}/${route.id}: ${error instanceof Error ? error.message : 'unknown error'}`,
      );
    }
  });

  return changed;
}

function getLinkedLineblock(station: StationDocument, session: SessionDocument, pieceId: string) {
  const link = Object.values(session.topology.lineblockLinks).find(
    (entry) =>
      (entry.a.stationId === station.stationId && entry.a.pieceId === pieceId) ||
      (entry.b.stationId === station.stationId && entry.b.pieceId === pieceId),
  );

  if (!link) {
    return null;
  }

  const remote =
    link.a.stationId === station.stationId && link.a.pieceId === pieceId ? link.b : link.a;

  return {
    link,
    remote,
  };
}

/** Persist the equipment's completed release, never an EDD arrival or direction consent. */
async function recordBlockClearance(
  session: SessionDocument,
  linkId: string,
  method: 'rpb' | 'ah',
  mockTrain?: MockTrain,
) {
  const transit = mockTrain?.lineblockTransit;
  const pending =
    session.runtime.blockTrains?.[linkId] ||
    (mockTrain && transit
      ? {
          trainNumber: mockTrain.number,
          fromStation: transit.fromStationId,
          toStation: transit.toStationId,
          enteredAt: mockTrain.updatedAt,
        }
      : undefined);
  if (!pending) return; // A block without train identity cannot safely populate a particular diary row.
  if (session.interpreter.kind === 'roblox') {
    pending.releaseMethod = method;
    const link = session.topology.lineblockLinks[linkId];
    if (!link) return;
    const boards = await Promise.all(
      [link.a, link.b].map((e) =>
        stationRepository.findBySessionAndStationId(session._id, e.stationId),
      ),
    );
    if (
      boards.some(
        (board, i) =>
          !board ||
          isLineblockAdjacentSectionOccupied(
            board,
            session,
            i === 0 ? link.a.pieceId : link.b.pieceId,
          ) !== false,
      )
    )
      return;
    const receiving = boards.find((b) => b?.stationId === pending.toStation);
    const endpoint = link.a.stationId === pending.toStation ? link.a : link.b;
    const premain =
      receiving?.runtime.lineblockPremainLinks[endpoint.pieceId]?.premainSignalPieceId;
    const entry = receiving && premain ? getEntrySignalPieceIdForPremain(receiving, premain) : null;
    const observed = Object.values(session.runtime.physicalOccupations).filter(
      (o) => o.stationId === pending.toStation && o.pieceId === entry,
    );
    if (!entry || !observed.length || observed.some((o) => o.occupied)) return;
  }
  const clock = await sessionClockSnapshot(session._id);
  const event = {
    ...pending,
    id: randomUUID(),
    linkId,
    method,
    at: nowIso(),
    date: clock.date,
    time: clock.time.slice(0, 5),
  };
  session.runtime.blockClearances = [...(session.runtime.blockClearances || []), event].slice(-512);
  if (session.runtime.blockTrains) delete session.runtime.blockTrains[linkId];
}

async function saveLinkedLineblockStations(
  session: SessionDocument,
  localStation: StationDocument,
  remoteStation: StationDocument,
) {
  for (const station of [localStation, remoteStation]) {
    syncPremainAvailability(station);
    applyRuntimeStateWithTrainOccupations(station, session);
    bumpRevision(station);
    await saveStation(station, { skipRuntimeNotify: true });
  }
  // Publish only after both writes; the command never waits for Roblox delivery.
  void notifyRuntimeInterpreter(session._id, () =>
    serializeSessionMutation(session._id, () => buildRobloxPhysicalSnapshot(session._id)),
  ).catch((error) => console.error('[lineblock] Runtime synchronization failed:', error));
  return { localStation, remoteStation };
}

function validateLineblockActionStates(
  actionType: LineblockActionType,
  localState: string,
  remoteState: string,
) {
  if (actionType === 'lineblock:grant-consent') {
    if (localState !== 'default' || remoteState !== 'default') {
      throw new Error('Lineblock consent can only be granted from default/default.');
    }

    return;
  }

  if (actionType === 'lineblock:revoke-consent') {
    if (localState !== 'receivingFree' || remoteState !== 'sendingFree') {
      throw new Error('Lineblock consent can only be revoked from receivingFree/sendingFree.');
    }

    return;
  }

  if (actionType === 'lineblock:mark-departed') {
    if (localState !== 'sendingFree' || remoteState !== 'receivingFree') {
      throw new Error('A departure can only be marked from sendingFree/receivingFree.');
    }

    return;
  }

  if (actionType === 'lineblock:mark-arrived') {
    if (localState !== 'receivingAwaitingConfirmation' || remoteState !== 'sending') {
      throw new Error(
        'Arrival acknowledgement can only be marked from receivingAwaitingConfirmation/sending.',
      );
    }
  }
}

function applyLineblockActionStates(
  actionType: LineblockActionType,
  localStation: StationDocument,
  localPieceId: string,
  remoteStation: StationDocument,
  remotePieceId: string,
) {
  if (actionType === 'lineblock:grant-consent') {
    setLineblockVisualState(localStation, localPieceId, 'receivingFree');
    setLineblockVisualState(remoteStation, remotePieceId, 'sendingFree');
    return;
  }

  if (actionType === 'lineblock:revoke-consent') {
    setLineblockVisualState(localStation, localPieceId, 'default');
    setLineblockVisualState(remoteStation, remotePieceId, 'default');
    return;
  }

  if (actionType === 'lineblock:mark-departed') {
    setLineblockVisualState(localStation, localPieceId, 'sending');
    setLineblockVisualState(remoteStation, remotePieceId, 'receiving');
    return;
  }

  setLineblockVisualState(localStation, localPieceId, 'receivingFree');
  setLineblockVisualState(remoteStation, remotePieceId, 'sendingFree');
}

async function setOutboundRouteLineblockStates(
  session: SessionDocument,
  station: StationDocument,
  sourcePieceId: string | null | undefined,
  signalPieceIds: string[] | null | undefined,
  routeClass: ActiveTrainRoute['routeClass'] | null | undefined,
  nextStates: {
    local: 'sending' | 'sendingFree';
    remote: 'receiving' | 'receivingFree' | 'receivingAwaitingConfirmation';
  },
) {
  if (!routeClass || !sourcePieceId || !signalPieceIds) return null;
  const localPremainId = getOutboundRoutePremainPieceId(station, {
    routeClass,
    sourcePieceId,
    signalPieceIds,
  });
  if (!localPremainId) {
    return null;
  }

  const localPremainLink = Object.values(station.runtime.lineblockPremainLinks).find(
    (link) => link.premainSignalPieceId === localPremainId,
  );
  if (!localPremainLink) {
    return null;
  }

  const linked = getLinkedLineblock(station, session, localPremainLink.lineblockPieceId);
  if (!linked) {
    return null;
  }

  const remoteStation = await stationRepository.findBySessionAndStationId(
    session._id,
    linked.remote.stationId,
  );
  if (!remoteStation) {
    return null;
  }

  ensureStationRuntimeState(remoteStation);
  const config = ahConfiguration(station.layout.pieces[localPremainLink.lineblockPieceId]);
  if (config) {
    const state = ahState(session, linked.link);
    const side = linked.link.a.stationId === station.stationId ? 'a' : 'b';
    if (nextStates.local === 'sending') {
      if (!canAhDepart(state, config, side))
        throw new Error('AH departure requires consent and an available departure section.');
      reserveAhDeparture(state, side);
    } else if (config.variant === 'ah82a') state.locked[side] = false;
    projectAh(station, session);
    projectAh(remoteStation, session);
    syncPremainAvailability(station);
    syncPremainAvailability(remoteStation);
    return remoteStation;
  }
  if (
    nextStates.local === 'sending' &&
    getLineblockVisualState(station, localPremainLink.lineblockPieceId) !== 'sendingFree'
  ) {
    throw new Error(
      'The linked lineblock does not currently allow an outbound route in this direction.',
    );
  }
  setLineblockVisualState(station, localPremainLink.lineblockPieceId, nextStates.local);
  setLineblockVisualState(remoteStation, linked.remote.pieceId, nextStates.remote);
  syncPremainAvailability(station);
  syncPremainAvailability(remoteStation);

  return remoteStation;
}

function createPendingAction(command: SwitchSetPositionCommand): PendingAction {
  return {
    id: command.commandId,
    type: command.type,
    status: 'queued',
    sessionId: command.sessionId,
    stationId: command.stationId,
    issuedAt: command.issuedAt,
    startedAt: null,
    dueAt: new Date(Date.now() + 3000).toISOString(),
    finishedAt: null,
    payload: command.payload,
  };
}

// Keep the queued route indication visible long enough for its flashing state
// to communicate that the route is being established.
const ROUTE_BUILD_DELAY_MS = 2_000;

function traversalUsesSwitchControl(
  pieceType: string,
  traversableState: string,
  slot: SwitchControlSlot,
) {
  if (!isCrossoverSwitchType(pieceType)) {
    return true;
  }

  return getRequiredSwitchMotorPositions(pieceType, traversableState)[slot] !== undefined;
}

function occupationUsesSwitchControl(
  pieceType: string,
  occupationState: string,
  slot: SwitchControlSlot,
) {
  return traversalUsesSwitchControl(pieceType, occupationState, slot);
}

function getActiveRouteFromSource(
  station: StationDocument,
  sourcePieceId: string,
  routeType: RuntimeRouteType,
  targetPieceId?: string,
) {
  const routes = Object.values(station.runtime.activeTrainRoutes).filter(
    (route) =>
      route.sourcePieceId === sourcePieceId &&
      route.routeType === routeType &&
      (targetPieceId === undefined || route.targetPieceId === targetPieceId),
  );
  // Routes retain reservations under trains after their source signal clears.
  // A later route from the same control owns its current cancellation action.
  return (
    routes.find((route) => {
      const signalId = getRouteStartSignalId(station, route);
      return signalId !== null && !route.passedSignalPieceIds.includes(signalId);
    }) ?? routes[0]
  );
}

function assertSwitchControlAvailable(
  station: StationDocument,
  session: SessionDocument,
  control: NonNullable<ReturnType<typeof getConnectedSwitchControl>>,
) {
  const switchPiece = station.layout.pieces[control.switchPieceId];
  if (!switchPiece) {
    throw new Error('The connected switch was not found.');
  }

  const activeRouteBlocks = Object.values(station.runtime.activeTrainRoutes).some((route) => {
    const reservedOccupation = route.reservedOccupations.find(
      (occupation) =>
        occupation.pieceId === control.switchPieceId &&
        occupationUsesSwitchControl(switchPiece.type, occupation.state, control.slot),
    );
    if (reservedOccupation) {
      return true;
    }

    const step = route.path.find((candidate) => candidate.pieceId === control.switchPieceId);
    return Boolean(
      step &&
      !switchPiece.state.groups.occupation &&
      traversalUsesSwitchControl(switchPiece.type, step.traversalState, control.slot),
    );
  });

  const pendingRouteBlocks = Object.values(station.runtime.pendingActions).some((action) => {
    if (action.type !== 'route:build-normal' && action.type !== 'route:build-shunt') {
      return false;
    }
    const path = Array.isArray(action.payload.path)
      ? (action.payload.path as ActiveTrainRoute['path'])
      : [];
    const step = path.find((candidate) => candidate.pieceId === control.switchPieceId);
    return Boolean(
      step && traversalUsesSwitchControl(switchPiece.type, step.traversalState, control.slot),
    );
  });

  const trainBlocks = Object.values(session.runtime.trains).some((train) =>
    train.occupiedSensors.some((sensor) => {
      if (sensor.stationId !== station.stationId || sensor.pieceId !== control.switchPieceId) {
        return false;
      }
      return traversalUsesSwitchControl(switchPiece.type, sensor.occupationState, control.slot);
    }),
  );

  const physicalOccupationBlocks = Object.values(session.runtime.physicalOccupations).some(
    (occupation) =>
      occupation.occupied &&
      occupation.stationId === station.stationId &&
      occupation.pieceId === control.switchPieceId &&
      (!occupation.traversalState ||
        traversalUsesSwitchControl(switchPiece.type, occupation.traversalState, control.slot)),
  );

  const switchActionBlocks = Object.values(station.runtime.pendingActions).some((action) => {
    if (action.type !== 'switch:set-position' || action.payload.pieceId === control.buttonPieceId) {
      return false;
    }
    const otherButtonId =
      typeof action.payload.pieceId === 'string' ? action.payload.pieceId : null;
    const otherControl = otherButtonId
      ? getConnectedSwitchControl(station.layout, otherButtonId)
      : null;
    return Boolean(
      otherControl?.switchPieceId === control.switchPieceId &&
      (!isCrossoverSwitchType(switchPiece.type) || otherControl.slot === control.slot),
    );
  });

  if (
    activeRouteBlocks ||
    pendingRouteBlocks ||
    trainBlocks ||
    physicalOccupationBlocks ||
    switchActionBlocks
  ) {
    throw new Error(
      'The switch cannot be operated while its controlled section is reserved or occupied.',
    );
  }
}

function toActionLog(station: StationDocument, action: PendingAction): StationActionLogDocument {
  return {
    _id: randomUUID(),
    sessionId: station.sessionId,
    stationId: station.stationId,
    actionId: action.id,
    type: action.type,
    status: action.status === 'queued' || action.status === 'running' ? 'cancelled' : action.status,
    issuedAt: action.issuedAt,
    startedAt: action.startedAt,
    finishedAt: action.finishedAt,
    payload: action.payload,
    result: action.result,
    error: action.error,
    debugLines: buildActionDebugLines(station, action),
  };
}

const switchActionTimers = new Map<string, ReturnType<typeof setTimeout>>();

async function completeSwitchAction(actionId: string, sessionId: string, stationId: string) {
  return serializeSessionMutation(sessionId, async () => {
    const [station, rawSession] = await Promise.all([
      stationRepository.findBySessionAndStationId(sessionId, stationId),
      sessionRepository.findById(sessionId),
    ]);
    if (!station || !rawSession) {
      return;
    }
    const session = ensureSessionRuntimeState(rawSession);
    ensureStationRuntimeState(station);

    const action = station.runtime.pendingActions[actionId];
    if (!action) {
      return;
    }

    const buttonPieceId =
      typeof action.payload.pieceId === 'string' ? action.payload.pieceId : null;
    const position = action.payload.position;

    const layout = deserializeStationLayout(station.layout);
    const button = buttonPieceId ? layout.pieces[buttonPieceId] : null;
    const control = buttonPieceId ? getConnectedSwitchControl(layout, buttonPieceId) : null;
    const switchPiece = control ? layout.pieces[control.switchPieceId] : null;

    if (
      !buttonPieceId ||
      (position !== 'leftSet' && position !== 'rightSet') ||
      !button ||
      button.type !== 'switchButton' ||
      !control ||
      !switchPiece
    ) {
      action.status = 'failed';
      action.finishedAt = nowIso();
      action.error = {
        code: 'SWITCH_NOT_FOUND',
        message: 'The pending switch action no longer references a connected switch button.',
      };
    } else {
      const motorPosition: SwitchMotorPosition = position === 'leftSet' ? 'left' : 'right';
      const currentAlignment = station.runtime.switchAlignments[control.switchPieceId];
      const motorPositions = {
        ...getDefaultSwitchMotorPositions(switchPiece.type),
        ...(currentAlignment?.motorPositions ?? {}),
        [control.slot]: motorPosition,
      };
      const traversableState =
        getTraversableStateForMotorPositions(switchPiece.type, motorPositions) ?? 'disconnected';

      button.state.groups.switch = {
        state: position,
        variant: 'normal',
      };
      station.runtime.switchAlignments[control.switchPieceId] = {
        traversableState,
        motorPositions,
        updatedAt: nowIso(),
      };

      action.status = 'completed';
      action.finishedAt = nowIso();
      action.result = {
        pieceId: buttonPieceId,
        switchPieceId: control.switchPieceId,
        controlSlot: control.slot,
        position,
        traversableState,
      };
      station.layout = serializeStationLayout(layout);
    }

    const finalAction = { ...action };
    delete station.runtime.pendingActions[actionId];
    applyRuntimeState(station);
    applyRuntimeStateWithTrainOccupations(station, session);
    bumpRevision(station);
    printDebugBlock(
      'web-debug',
      `${station.sessionId}/${station.stationId} applied ${finalAction.type}`,
      buildActionDebugLines(station, finalAction),
    );
    await stationActionLogRepository.create(toActionLog(station, finalAction));
    await saveStation(station);
  });
}

function scheduleSwitchAction(station: StationDocument, action: PendingAction) {
  if (action.type !== 'switch:set-position' || !action.dueAt) {
    return;
  }

  const key = `${station.sessionId}:${station.stationId}:${action.id}`;
  if (switchActionTimers.has(key)) {
    return;
  }

  const delay = Math.max(0, new Date(action.dueAt).getTime() - Date.now());
  const timer = setTimeout(() => {
    switchActionTimers.delete(key);
    void completeSwitchAction(action.id, station.sessionId, station.stationId);
  }, delay);
  switchActionTimers.set(key, timer);
}

function scheduleStationSwitchActions(station: StationDocument) {
  Object.values(station.runtime.pendingActions).forEach((action) => {
    scheduleSwitchAction(station, action);
    scheduleAhBlockReset(station, action);
    scheduleRouteAction(station, action);
  });
}

async function completeAhBlockReset(actionId: string, sessionId: string, stationId: string) {
  return serializeSessionMutation(sessionId, async () => {
    const [station, rawSession] = await Promise.all([
      stationRepository.findBySessionAndStationId(sessionId, stationId),
      sessionRepository.findById(sessionId),
    ]);
    if (!station || !rawSession) return;
    const session = ensureSessionRuntimeState(rawSession);
    ensureStationRuntimeState(station);
    const action = station.runtime.pendingActions[actionId];
    const pieceId = typeof action?.payload.pieceId === 'string' ? action.payload.pieceId : null;
    const piece = pieceId ? station.layout.pieces[pieceId] : null;
    const linked = pieceId ? getLinkedLineblock(station, session, pieceId) : null;
    const remoteStation = linked
      ? await stationRepository.findBySessionAndStationId(sessionId, linked.remote.stationId)
      : null;

    if (
      !action ||
      !pieceId ||
      !piece ||
      !isAhLineblockPieceType(piece.type) ||
      !linked ||
      !remoteStation
    ) {
      return;
    }
    ensureStationRuntimeState(remoteStation);
    if (session.runtime.lineblocks[linked.link.id]?.ah) return;
    const variant = getAhLineblockVariant(piece.type);
    if (variant === 'ah83') {
      setLineblockVisualState(station, pieceId, 'default');
      setLineblockVisualState(remoteStation, linked.remote.pieceId, 'default');
    } else if (variant === 'ah82a') {
      applyLineblockDefaultFlowToStations(
        linked.link.defaultFlow,
        station,
        pieceId,
        remoteStation,
        linked.remote.pieceId,
      );
    }
    action.status = 'completed';
    action.finishedAt = nowIso();
    action.result = { pieceId, recoveryHeldForMs: 5000 };
    const finalAction = { ...action };
    delete station.runtime.pendingActions[actionId];
    syncPremainAvailability(station);
    syncPremainAvailability(remoteStation);
    applyRuntimeState(station);
    applyRuntimeState(remoteStation);
    bumpRevision(station);
    bumpRevision(remoteStation);
    await stationActionLogRepository.create(toActionLog(station, finalAction));
    await saveStation(remoteStation, { skipRuntimeNotify: true });
    await saveStation(station);
  });
}

function scheduleAhBlockReset(station: StationDocument, action: PendingAction) {
  if (action.type !== 'ah:reset-block-condition' || !action.dueAt) return;
  const key = `${station.sessionId}:${station.stationId}:${action.id}`;
  if (switchActionTimers.has(key)) return;
  const delay = Math.max(0, new Date(action.dueAt).getTime() - Date.now());
  const timer = setTimeout(() => {
    switchActionTimers.delete(key);
    void completeAhBlockReset(action.id, station.sessionId, station.stationId);
  }, delay);
  switchActionTimers.set(key, timer);
}

const routeActionTasks = (globalThis.__jopRouteActionTasks ??= new Map<
  string,
  ReturnType<typeof setTimeout>
>());

function scheduleRouteAction(
  station: Pick<StationDocument, 'sessionId' | 'stationId'>,
  action: PendingAction,
) {
  if (!action.type.startsWith('route:') || !action.dueAt) return;
  const key = JSON.stringify([station.sessionId, station.stationId, action.id]);
  if (routeActionTasks.has(key)) return;
  const delay =
    action.payload.preparing === true ? 0 : Math.max(0, Date.parse(action.dueAt) - Date.now());
  const timer = setTimeout(() => {
    const task =
      action.payload.preparing === true
        ? preparePendingRoute(action.id, station.sessionId, station.stationId)
        : completeRouteAction(action.id, station.sessionId, station.stationId);
    void task
      .catch((error) => {
        console.error('[route-preparation] Delayed route action failed:', error);
      })
      .finally(() => routeActionTasks.delete(key));
  }, delay);
  routeActionTasks.set(key, timer);
}

/** Restore persisted route timers/preparation on server startup without a browser subscription. */
export async function resumePendingRouteActions(sessionId?: string) {
  const stations = await stationRepository.listWithPendingActions(sessionId);
  for (const station of stations) {
    for (const action of Object.values(station.runtime.pendingActions))
      scheduleRouteAction(station, action);
  }
}

async function preparePendingRoute(actionId: string, sessionId: string, stationId: string) {
  for (;;) {
    const [station, rawSession] = await Promise.all([
      stationRepository.findBySessionAndStationId(sessionId, stationId),
      sessionRepository.findById(sessionId),
    ]);
    if (!station || !rawSession || rawSession.status !== 'active') return;
    const session = ensureSessionRuntimeState(rawSession);
    ensureStationRuntimeState(station);
    applyRuntimeStateWithTrainOccupations(station, session);
    const action = station.runtime.pendingActions[actionId];
    if (!action || action.payload.preparing !== true) return;
    const prepared: PreparedRoute = { fingerprint: routePreparationFingerprint(station, session) };
    try {
      prepared.route = await routePreparation.search(station, action);
    } catch (error) {
      prepared.error = error instanceof Error ? error : new Error('Route action failed.');
    }
    // The persisted deadline is a minimum, never a timeout for a complicated search.
    const remaining = Math.max(0, Date.parse(action.dueAt!) - Date.now());
    if (remaining) await new Promise((resolve) => setTimeout(resolve, remaining));
    if ((await completeRouteAction(actionId, sessionId, stationId, prepared)) !== 'stale') return;
    // Search ran without the mutation lock. Changed inputs require fresh preparation,
    // while the same pending action continues blinking and other commands remain usable.
  }
}

type PreparedRoute = {
  fingerprint: string;
  route?: ReturnType<typeof buildRouteFromSelection>;
  error?: Error;
};

async function completeRouteAction(
  actionId: string,
  sessionId: string,
  stationId: string,
  prepared?: PreparedRoute,
) {
  return serializeSessionMutation(sessionId, async () => {
    const [station, rawSession] = await Promise.all([
      stationRepository.findBySessionAndStationId(sessionId, stationId),
      sessionRepository.findById(sessionId),
    ]);
    if (!station || !rawSession || (prepared && rawSession.status !== 'active')) {
      return;
    }
    const session = ensureSessionRuntimeState(rawSession);

    ensureStationRuntimeState(station);

    const action = station.runtime.pendingActions[actionId];
    if (!action) {
      return;
    }

    if (action.payload.preparing === true) {
      applyRuntimeStateWithTrainOccupations(station, session);
      if (!prepared || prepared.fingerprint !== routePreparationFingerprint(station, session))
        return 'stale';
    }

    action.status = 'running';
    action.startedAt = nowIso();
    applyRuntimeStateWithTrainOccupations(station, session);
    bumpRevision(station);
    await saveStation(station);

    let linkedLineblockStation: StationDocument | null = null;
    let sessionRuntimeChanged = false;

    try {
      if (action.type === 'route:build-normal' || action.type === 'route:build-shunt') {
        if (prepared?.error) throw prepared.error;
        if (prepared?.route) {
          const builtRoute = prepared.route;
          logRouteBuildDebug(station, builtRoute);
          Object.assign(action.payload, {
            routeClass: builtRoute.routeClass,
            direction: builtRoute.direction,
            reservedOccupations: builtRoute.reservedOccupations,
            signalPieceIds: builtRoute.signalPieceIds,
            targetPlatformDepartureSignalPieceId: builtRoute.targetPlatformDepartureSignalPieceId,
            path: builtRoute.path,
          });
          delete action.payload.preparing;
        }
        const route: ActiveTrainRoute = {
          id: action.id,
          routeType: action.payload.routeType as ActiveTrainRoute['routeType'],
          routeClass: action.payload.routeClass as ActiveTrainRoute['routeClass'],
          direction: action.payload.direction as ActiveTrainRoute['direction'],
          sourcePieceId: action.payload.sourcePieceId as string,
          targetPieceId: action.payload.targetPieceId as string,
          sourceControl:
            action.payload.sourceControl === 'normal' || action.payload.sourceControl === 'shunt'
              ? action.payload.sourceControl
              : undefined,
          targetControl:
            action.payload.targetControl === 'normal' || action.payload.targetControl === 'shunt'
              ? action.payload.targetControl
              : undefined,
          reservedOccupations: action.payload
            .reservedOccupations as ActiveTrainRoute['reservedOccupations'],
          signalPieceIds: action.payload.signalPieceIds as string[],
          targetPlatformDepartureSignalPieceId:
            (action.payload.targetPlatformDepartureSignalPieceId as string | null) ?? null,
          path: action.payload.path as ActiveTrainRoute['path'],
          passedSignalPieceIds: [],
          createdAt: nowIso(),
        };

        assertRouteReservationsAvailable(station, route.reservedOccupations);

        // Validate every motor before committing any alignment. A later occupied
        // switch must not leave the earlier switches changed on a failed build.
        const alignedStation = {
          ...station,
          runtime: {
            ...station.runtime,
            switchAlignments: structuredClone(station.runtime.switchAlignments),
          },
        };
        applyRouteSwitchAlignments(alignedStation, session, route);
        linkedLineblockStation = await setOutboundRouteLineblockStates(
          session,
          station,
          route.sourcePieceId,
          route.signalPieceIds,
          route.routeClass,
          {
            local: 'sending',
            remote: 'receiving',
          },
        );
        station.runtime.switchAlignments = alignedStation.runtime.switchAlignments;
        station.runtime.activeTrainRoutes[route.id] = route;
        sessionRuntimeChanged =
          recordPhysicalLineblockArrivalRoute(session, station, route) || !!linkedLineblockStation;
        action.result = { routeId: route.id };
        action.status = 'completed';
        action.finishedAt = nowIso();
      } else if (action.type === 'route:cancel-normal' || action.type === 'route:cancel-shunt') {
        const routeId = action.payload.routeId as string;
        const route = station.runtime.activeTrainRoutes[routeId];
        const occupiedPieceIds = getOccupiedPieceIdsForStation(session, station.stationId);
        if (
          route?.reservedOccupations.some((occupation) => occupiedPieceIds.has(occupation.pieceId))
        ) {
          throw new Error('A route cannot be cancelled while a train occupies it.');
        }
        delete station.runtime.activeTrainRoutes[routeId];
        linkedLineblockStation = await setOutboundRouteLineblockStates(
          session,
          station,
          route?.sourcePieceId ??
            (typeof action.payload.sourcePieceId === 'string'
              ? action.payload.sourcePieceId
              : null),
          route?.signalPieceIds ??
            (Array.isArray(action.payload.signalPieceIds)
              ? (action.payload.signalPieceIds as string[])
              : null),
          route?.routeClass ??
            (typeof action.payload.routeClass === 'string'
              ? (action.payload.routeClass as ActiveTrainRoute['routeClass'])
              : null),
          {
            local: 'sendingFree',
            remote: 'receivingFree',
          },
        );
        sessionRuntimeChanged ||= !!linkedLineblockStation;
        action.result = { routeId };
        action.status = 'completed';
        action.finishedAt = nowIso();
      }
    } catch (error) {
      linkedLineblockStation =
        prepared || action.payload.preparing === true
          ? null
          : await setOutboundRouteLineblockStates(
              session,
              station,
              typeof action.payload.sourcePieceId === 'string'
                ? action.payload.sourcePieceId
                : null,
              Array.isArray(action.payload.signalPieceIds)
                ? (action.payload.signalPieceIds as string[])
                : null,
              typeof action.payload.routeClass === 'string'
                ? (action.payload.routeClass as ActiveTrainRoute['routeClass'])
                : null,
              {
                local: 'sendingFree',
                remote: 'receivingFree',
              },
            );
      action.status = 'failed';
      action.finishedAt = nowIso();
      action.error = {
        code: 'ROUTE_ACTION_FAILED',
        message: error instanceof Error ? error.message : 'Route action failed.',
      };
      if (action.type.startsWith('route:build-')) {
        station.runtime.lastRouteBuildFailure = {
          actionId: action.id,
          message: action.error.message,
        };
      }
    }

    const finalAction = { ...action };
    delete station.runtime.pendingActions[action.id];
    applyRuntimeState(station);
    applySessionTrainOccupations(station, session);
    projectAh(station, session);
    syncPremainAvailability(station);
    bumpRevision(station);
    printDebugBlock(
      'web-debug',
      `${station.sessionId}/${station.stationId} applied ${finalAction.type}`,
      buildActionDebugLines(station, finalAction),
    );
    await stationActionLogRepository.create(toActionLog(station, finalAction));
    if (sessionRuntimeChanged) {
      await sessionRepository.save(session);
    }
    await saveStation(station);
    if (linkedLineblockStation) {
      applyRuntimeState(linkedLineblockStation);
      applySessionTrainOccupations(linkedLineblockStation, session);
      projectAh(linkedLineblockStation, session);
      syncPremainAvailability(linkedLineblockStation);
      bumpRevision(linkedLineblockStation);
      await saveStation(linkedLineblockStation);
    }
  });
}

const trainMovementTimers = new Map<string, ReturnType<typeof setTimeout>>();

function getTrainTimerKey(sessionId: string, trainId: string) {
  return `${sessionId}:${trainId}`;
}

function scheduleTrainMovement(sessionId: string, train: MockTrain) {
  if (!train.movement) {
    return;
  }

  const key = getTrainTimerKey(sessionId, train.id);
  const existing = trainMovementTimers.get(key);
  if (existing) {
    clearTimeout(existing);
  }

  const delay = Math.max(0, new Date(train.movement.dueAt).getTime() - Date.now());
  const timer = setTimeout(() => {
    trainMovementTimers.delete(key);
    void advanceTrainMovement(sessionId, train.id);
  }, delay);
  trainMovementTimers.set(key, timer);
}

function scheduleSessionTrainMovements(session: SessionDocument) {
  Object.values(session.runtime.trains).forEach((train) =>
    scheduleTrainMovement(session._id, train),
  );
}

function getOccupiedState(step: TrainMovementStep) {
  if (!step.occupationState) {
    return null;
  }
  return step.occupationState === 'reserved' ? 'occupied' : step.occupationState;
}

function assertMovementSensorsAvailable(
  session: SessionDocument,
  trainId: string,
  stations: Map<string, StationDocument>,
  steps: TrainMovementStep[],
) {
  const otherSensors = Object.values(session.runtime.trains)
    .filter((train) => train.id !== trainId)
    .flatMap((train) => train.occupiedSensors);

  steps.forEach((step) => {
    const occupiedState = getOccupiedState(step);
    if (!occupiedState) {
      return;
    }

    const collision = otherSensors.find(
      (sensor) => sensor.stationId === step.stationId && sensor.pieceId === step.pieceId,
    );
    if (!collision) {
      return;
    }

    const piece = stations.get(step.stationId)?.layout.pieces[step.pieceId];
    if (
      piece?.type !== 'crossoverSwitch' ||
      crossoverTraversalStatesConflict(collision.occupationState, occupiedState)
    ) {
      throw new Error(`Movement is blocked by another train on segment "${step.pieceId}".`);
    }
  });
}

function assertRouteSignalPermitsMovement(route: ActiveTrainRoute, steps: TrainMovementStep[]) {
  const nextSignal = steps.find((step) => step.signalPieceId)?.signalPieceId;
  if (nextSignal && route.passedSignalPieceIds.includes(nextSignal)) {
    throw new Error('The next signal is at danger; rebuild the route before moving this train.');
  }
}

function claimExistingTrainSensorsForRoute(
  train: MockTrain,
  route: ActiveTrainRoute,
  stationId: string,
) {
  const reservedPieceIds = new Set(
    route.reservedOccupations.map((occupation) => occupation.pieceId),
  );
  train.occupiedSensors.forEach((sensor) => {
    if (!sensor.routeId && sensor.stationId === stationId && reservedPieceIds.has(sensor.pieceId)) {
      sensor.routeId = route.id;
    }
  });
}

async function saveTrainStationSnapshots(
  session: SessionDocument,
  stations: Map<string, StationDocument>,
  stationIds: Set<string>,
) {
  for (const stationId of stationIds) {
    const station = stations.get(stationId);
    if (!station) {
      continue;
    }
    ensureStationRuntimeState(station);
    applySessionTrainOccupations(station, session);
    bumpRevision(station);
    await saveStation(station);
  }
}

function markPassedSignal(station: StationDocument, routeId: string, signalPieceId: string) {
  const route = station.runtime.activeTrainRoutes[routeId];
  if (route && !route.passedSignalPieceIds.includes(signalPieceId)) {
    route.passedSignalPieceIds.push(signalPieceId);
  }

  if (station.runtime.activePrivolavaciaSignals[signalPieceId]) {
    cancelPrivolavaciaSignal(station, signalPieceId);
  }
}

// Switch branch traversal states are specific directional identifiers such as
// `blTbr`, `blTtr`, `blTmr`, `t`, `b`, or `tlTtrAblTbr`. The generic value
// `occupied` is not a branch identifier â€” it is a fall-through from plain
// track sensors or from older bridge versions that did not resolve the branch.
// Treating it as a branch would prevent any reservation from ever matching and
// leave the switch showing as reserved after the train clears.
function isSwitchBranchTraversalState(traversalState: string) {
  return traversalState !== 'occupied' && traversalState !== 'reserved';
}

function isClearedTraversalOnRoute(
  station: StationDocument,
  route: ActiveTrainRoute,
  pieceId: string,
  traversalState: string | null,
) {
  const piece = station.layout.pieces[pieceId];
  const requiresBranchMatch = Boolean(
    piece &&
    isPhysicalSwitchType(piece.type) &&
    traversalState !== null &&
    isSwitchBranchTraversalState(traversalState),
  );

  if (!requiresBranchMatch) {
    return route.path.some((step) => step.pieceId === pieceId);
  }

  // Route reservations use the visual occupation state (`t`, `reserved`,
  // etc.), but Roblox reports the physical branch (`blTtr`, `blTbr`, ...).
  // Compare the clear event with the ordered route traversal, not the visual
  // reservation state, or the clear can leave the route stuck as reserved.
  return route.path.some(
    (step) => step.pieceId === pieceId && step.traversalState === traversalState,
  );
}

function releaseRouteReservationsForClearedOccupation(
  station: StationDocument,
  pieceId: string,
  traversalState: string | null,
) {
  Object.values(station.runtime.activeTrainRoutes).forEach((route) => {
    if (!isClearedTraversalOnRoute(station, route, pieceId, traversalState)) {
      return;
    }

    route.reservedOccupations = route.reservedOccupations.filter((occupation) => {
      return occupation.pieceId !== pieceId;
    });
  });
}

function releasePhysicalReservationsBehindClearedSensor(
  station: StationDocument,
  session: SessionDocument,
  clearedPieceId: string,
  traversalState: string | null,
) {
  const occupiedPieceIds = new Set(
    Object.values(session.runtime.physicalOccupations)
      .filter((occupation) => occupation.occupied && occupation.stationId === station.stationId)
      .map((occupation) => occupation.pieceId),
  );

  Object.values(station.runtime.activeTrainRoutes).forEach((route) => {
    if (!isClearedTraversalOnRoute(station, route, clearedPieceId, traversalState)) {
      return;
    }

    const clearedIndex = route.path.findIndex((step) => step.pieceId === clearedPieceId);
    if (clearedIndex < 0) {
      return;
    }

    route.reservedOccupations = route.reservedOccupations.filter((occupation) => {
      const occupationIndex = route.path.findIndex((step) => step.pieceId === occupation.pieceId);
      if (occupationIndex < 0 || occupationIndex > clearedIndex) {
        return true;
      }

      return occupiedPieceIds.has(occupation.pieceId);
    });
    clearCompletedRouteIfFullyReleased(station, route.id);
  });
}

function releaseReservationsBehindClearedSensor(
  stations: Map<string, StationDocument>,
  clearedSensors: MockTrain['occupiedSensors'],
  occupiedSensors: MockTrain['occupiedSensors'],
) {
  const occupiedByRoute = new Map<string, Set<string>>();
  occupiedSensors.forEach((sensor) => {
    if (!sensor.routeId) {
      return;
    }

    const key = `${sensor.stationId}\0${sensor.routeId}`;
    const occupiedPieceIds = occupiedByRoute.get(key) ?? new Set<string>();
    occupiedPieceIds.add(sensor.pieceId);
    occupiedByRoute.set(key, occupiedPieceIds);
  });

  clearedSensors.forEach((sensor) => {
    if (!sensor.routeId) {
      return;
    }

    const station = stations.get(sensor.stationId);
    if (!station) {
      return;
    }

    const route = station.runtime.activeTrainRoutes[sensor.routeId];
    if (!route) {
      return;
    }

    const clearedIndex = route.path.findIndex((step) => step.pieceId === sensor.pieceId);
    if (clearedIndex < 0) {
      return;
    }

    const occupiedPieceIds =
      occupiedByRoute.get(`${sensor.stationId}\0${sensor.routeId}`) ?? new Set();
    route.reservedOccupations = route.reservedOccupations.filter((occupation) => {
      const occupationIndex = route.path.findIndex((step) => step.pieceId === occupation.pieceId);
      if (occupationIndex < 0 || occupationIndex > clearedIndex) {
        return true;
      }

      return occupiedPieceIds.has(occupation.pieceId);
    });
  });
}

function clearCompletedRouteIfFullyReleased(station: StationDocument, routeId: string) {
  const route = station.runtime.activeTrainRoutes[routeId];
  if (!route) {
    return;
  }

  if (route.reservedOccupations.length > 0) {
    return;
  }

  delete station.runtime.activeTrainRoutes[routeId];
}

function finalizeReleasedRoutes(
  stations: Map<string, StationDocument>,
  clearedSensors: MockTrain['occupiedSensors'],
) {
  const releasedRouteKeys = new Set<string>();

  clearedSensors.forEach((sensor) => {
    if (!sensor.routeId) {
      return;
    }

    releasedRouteKeys.add(`${sensor.stationId}\0${sensor.routeId}`);
  });

  releasedRouteKeys.forEach((key) => {
    const [stationId, routeId] = key.split('\0', 2);
    const station = stations.get(stationId);
    if (!station) {
      return;
    }

    clearCompletedRouteIfFullyReleased(station, routeId);
  });
}

function markRouteSignalPassedByOccupiedPiece(
  station: StationDocument,
  pieceId: string,
  traversalState: string | null,
) {
  Object.values(station.runtime.activeTrainRoutes).forEach((route) => {
    const occupiedStepIndex = route.path.findIndex((step) => {
      if (step.pieceId !== pieceId) {
        return false;
      }

      if (traversalState === null || step.occupationState === null) {
        return true;
      }

      return step.occupationState === traversalState;
    });
    if (occupiedStepIndex < 0) {
      return;
    }

    const occupiedStep = route.path[occupiedStepIndex];
    if (occupiedStep.signalPieceId === pieceId) {
      const signalPieceType = station.layout.pieces[pieceId]?.type;
      if (signalPieceType === 'premainSignal' || signalPieceType === 'premainSignalNoOcp') {
        return;
      }
      markPassedSignal(station, route.id, pieceId);
      return;
    }

    // Shunt signals without occupation sensors must fall back to the first
    // occupied step after the signal on the same shunting route.
    if (route.routeType !== 'shunt' || !occupiedStep.occupationState) {
      return;
    }

    for (let index = occupiedStepIndex - 1; index >= 0; index -= 1) {
      const candidate = route.path[index];
      if (candidate.occupationState) {
        break;
      }

      const signalPieceId = candidate.signalPieceId;
      if (!signalPieceId) {
        continue;
      }

      const signalPieceType = station.layout.pieces[signalPieceId]?.type;
      if (signalPieceType === 'shuntSignalNoOcp' || signalPieceType === 'shuntSignalButtonBuffer') {
        markPassedSignal(station, route.id, signalPieceId);
      }
      break;
    }
  });
}

function applyRouteProgressFromOccupationEvent(
  station: StationDocument,
  pieceId: string,
  traversalState: string | null,
  occupied: boolean,
) {
  if (occupied) {
    markRouteSignalPassedByOccupiedPiece(station, pieceId, traversalState);
    return;
  }

  releaseRouteReservationsForClearedOccupation(station, pieceId, traversalState);
}

function applyRouteProgressFromMockSensors(
  stations: Map<string, StationDocument>,
  sensors: MockTrain['occupiedSensors'],
  occupied: boolean,
) {
  sensors.forEach((sensor) => {
    const station = stations.get(sensor.stationId);
    if (!station) {
      return;
    }

    applyRouteProgressFromOccupationEvent(
      station,
      sensor.pieceId,
      sensor.occupationState ?? null,
      occupied,
    );
  });
}

async function updateLineblockArrivalEligibility(
  session: SessionDocument,
  train: MockTrain,
  stations: Map<string, StationDocument>,
) {
  const transit = train.lineblockTransit;
  if (!transit) {
    return;
  }

  const receivingStation = stations.get(transit.toStationId);
  if (!receivingStation) {
    return;
  }

  const receivingPiece = receivingStation.layout.pieces[transit.receivingLineblockPieceId];
  const automatic = receivingPiece && isAhLineblockPieceType(receivingPiece.type);
  if (
    !automatic &&
    getLineblockVisualState(receivingStation, transit.receivingLineblockPieceId) !== 'receiving'
  ) {
    return;
  }

  const receivingStationSensors = train.occupiedSensors.filter(
    (sensor) => sensor.stationId === transit.toStationId,
  );
  const protectedPieceIds = new Set(transit.protectedPieceIds);
  const completelyPastEntry =
    receivingStationSensors.length > 0 &&
    receivingStationSensors.every((sensor) => !protectedPieceIds.has(sensor.pieceId));
  const trainIsInReceivingStation = train.location.stationId === transit.toStationId;
  const receivingRouteWasFullyReleased =
    trainIsInReceivingStation &&
    !receivingStation.runtime.activeTrainRoutes[transit.receivingRouteId];

  const platformReached =
    !!transit.platformPieceId &&
    trainIsInReceivingStation &&
    train.location.pieceId === transit.platformPieceId;
  if (automatic ? completelyPastEntry || receivingRouteWasFullyReleased : platformReached) {
    const receivingPiece = receivingStation.layout.pieces[transit.receivingLineblockPieceId];
    const linkedLineblock = session.topology.lineblockLinks[transit.linkId];
    const remoteEndpoint =
      linkedLineblock?.a.stationId === receivingStation.stationId &&
      linkedLineblock.a.pieceId === transit.receivingLineblockPieceId
        ? linkedLineblock.b
        : linkedLineblock?.b.stationId === receivingStation.stationId &&
            linkedLineblock.b.pieceId === transit.receivingLineblockPieceId
          ? linkedLineblock.a
          : null;
    const remoteStation = remoteEndpoint ? stations.get(remoteEndpoint.stationId) : null;

    if (
      receivingPiece &&
      isAhLineblockPieceType(receivingPiece.type) &&
      remoteEndpoint &&
      remoteStation
    ) {
      await recordBlockClearance(session, transit.linkId, 'ah', train);
      setLineblockVisualState(receivingStation, transit.receivingLineblockPieceId, 'receivingFree');
      setLineblockVisualState(remoteStation, remoteEndpoint.pieceId, 'sendingFree');
      train.lineblockTransit = null;
      train.updatedAt = nowIso();
      session.runtime.lineblocks[transit.linkId] = {
        arrivalAcknowledgementEligible: false,
        entryPassed: false,
        entryReleasePieceIds: [],
        trainId: null,
        updatedAt: nowIso(),
      };
      return;
    }

    setLineblockVisualState(
      receivingStation,
      transit.receivingLineblockPieceId,
      'receivingAwaitingConfirmation',
    );
    receivingStation.runtime.approachBellTokens = {
      ...receivingStation.runtime.approachBellTokens,
      [transit.receivingLineblockPieceId + ':odhlaska']: train.id + ':' + transit.receivingRouteId,
    };
    session.runtime.lineblocks[transit.linkId] = {
      arrivalAcknowledgementEligible: true,
      entryPassed: true,
      entryReleasePieceIds: [],
      trainId: train.id,
      updatedAt: nowIso(),
    };
  }
}

function recordPhysicalLineblockArrivalRoute(
  session: SessionDocument,
  receivingStation: StationDocument,
  route: ActiveTrainRoute,
) {
  if (route.routeType !== 'normal' || route.routeClass !== 'premain-to-platform') {
    return false;
  }

  const premainLink = Object.values(receivingStation.runtime.lineblockPremainLinks).find(
    (link) => link.premainSignalPieceId === route.sourcePieceId,
  );
  if (!premainLink) {
    return false;
  }

  if (!isAhLineblockPieceType(receivingStation.layout.pieces[premainLink.lineblockPieceId]?.type))
    return false;

  const linked = getLinkedLineblock(receivingStation, session, premainLink.lineblockPieceId);
  if (!linked) {
    return false;
  }

  const entrySignalIndex = route.path.findIndex((step) => {
    const type = receivingStation.layout.pieces[step.pieceId]?.type;
    return type === 'entrySignal' || type === 'entrySignalNoOcp';
  });
  if (entrySignalIndex < 0) {
    return false;
  }

  session.runtime.lineblocks[linked.link.id] = {
    ...session.runtime.lineblocks[linked.link.id],
    arrivalAcknowledgementEligible: false,
    entryPassed: false,
    // Keep the route's real post-entry circuits after the route naturally
    // releases. A physical train can still be on those circuits then.
    entryReleasePieceIds: route.path
      .slice(entrySignalIndex + 1)
      .filter((step) => step.occupationState !== null)
      .map((step) => step.pieceId),
    trainId: null,
    updatedAt: nowIso(),
  };
  return true;
}

function getPostEntryOccupationPieceIds(
  station: StationDocument,
  premainSignalPieceId: string,
  entrySignalPieceId: string,
) {
  const pieceIds = new Set<string>();
  const departureButtonPieceIds = Object.entries(station.layout.pieces)
    .filter(([, piece]) => piece.type === 'departureButton')
    .map(([pieceId]) => pieceId);

  for (const departureButtonPieceId of departureButtonPieceIds) {
    try {
      const route = buildRouteFromSelection(
        station,
        premainSignalPieceId,
        departureButtonPieceId,
        tiles,
        'normal',
        false,
      );
      const entrySignalIndex = route.path.findIndex((step) => step.pieceId === entrySignalPieceId);
      if (entrySignalIndex < 0) {
        continue;
      }
      route.path
        .slice(entrySignalIndex + 1)
        .filter((step) => step.occupationState !== null)
        .forEach((step) => pieceIds.add(step.pieceId));
    } catch {
      // A route can be unavailable for a different platform; another
      // platform route is enough to discover the fixed post-entry circuit.
    }
  }

  return [...pieceIds];
}

async function updateRegisteredLineblockArrivals(
  session: SessionDocument,
  station: StationDocument,
) {
  let changed = false;
  for (const premain of Object.values(station.runtime.lineblockPremainLinks)) {
    if (isAhLineblockPieceType(station.layout.pieces[premain.lineblockPieceId]?.type)) continue;
    if (
      !['receiving', 'receivingAwaitingConfirmation'].includes(
        getLineblockVisualState(station, premain.lineblockPieceId),
      )
    )
      continue;
    const linked = getLinkedLineblock(station, session, premain.lineblockPieceId);
    if (!linked) continue;
    const vehicles = await gsmRRepository.listLineblockTransits(session._id, linked.link.id);
    let nextArrival: string | null = null;
    const remote = vehicles.length
      ? await stationRepository.findBySessionAndStationId(session._id, linked.remote.stationId)
      : null;
    for (const vehicle of vehicles) {
      const transit = vehicle.lineblockTransit!;
      if (
        transit.toStation !== station.stationId ||
        transit.receivingPieceId !== premain.lineblockPieceId
      )
        continue;
      let updated = registeredLineblockProgress(transit, vehicle.sensorId, session, station);
      const lineClear =
        !!remote &&
        detectedLineClearance(station, session, premain.lineblockPieceId, transit.enteredAt) &&
        detectedLineClearance(remote, session, linked.remote.pieceId, transit.enteredAt);
      if (updated.arrived && lineClear && !updated.clearedAt)
        updated = { ...updated, clearedAt: nowIso() };
      if (updated !== transit) await gsmRRepository.setLineblockTransit(vehicle, updated);
      if (updated.arrived && updated.clearedAt && lineClear) nextArrival ??= updated.id;
    }
    const runtime = session.runtime.lineblocks[linked.link.id];
    if (!nextArrival) {
      if (runtime?.arrivalAcknowledgementEligible) {
        runtime.arrivalAcknowledgementEligible = false;
        // Revoked eligibility is not a dispatcher acknowledgement. Arrival
        // evidence remains on the individual registered crossing.
        runtime.entryPassed = false;
        runtime.updatedAt = nowIso();
        setLineblockVisualState(station, premain.lineblockPieceId, 'receiving');
        syncPremainAvailability(station);
        changed = true;
      }
      continue;
    }
    if (runtime?.arrivalAcknowledgementEligible) continue;
    setLineblockVisualState(station, premain.lineblockPieceId, 'receivingAwaitingConfirmation');
    session.runtime.lineblocks[linked.link.id] = {
      arrivalAcknowledgementEligible: true,
      entryPassed: true,
      entryReleasePieceIds: [],
      trainId: null,
      updatedAt: nowIso(),
      resetAt: runtime?.resetAt,
      departureSection: runtime?.departureSection,
    };
    changed = true;
    station.runtime.approachBellTokens = {
      ...station.runtime.approachBellTokens,
      [premain.lineblockPieceId + ':odhlaska']: nextArrival,
    };
    syncPremainAvailability(station);
  }
  return changed;
}

/** Legacy acknowledgements can precede clearance; retain their physical hold. */
async function releaseAcknowledgedRegisteredLineblocks(
  session: SessionDocument,
  station: StationDocument,
) {
  let changed = false;
  for (const premain of Object.values(station.runtime.lineblockPremainLinks)) {
    if (isAhLineblockPieceType(station.layout.pieces[premain.lineblockPieceId]?.type)) continue;
    const linked = getLinkedLineblock(station, session, premain.lineblockPieceId);
    if (!linked) continue;
    const runtime = session.runtime.lineblocks[linked.link.id];
    if (!runtime?.entryPassed || runtime.arrivalAcknowledgementEligible) continue;
    if (
      !['receiving', 'sending'].includes(getLineblockVisualState(station, premain.lineblockPieceId))
    )
      continue;
    if (isLineblockAdjacentSectionOccupied(station, session, premain.lineblockPieceId) !== false)
      continue;
    if ((await gsmRRepository.listLineblockTransits(session._id, linked.link.id)).length) continue;
    const remote = await stationRepository.findBySessionAndStationId(
      session._id,
      linked.remote.stationId,
    );
    if (!remote) continue;
    ensureStationRuntimeState(remote);
    if (isLineblockAdjacentSectionOccupied(remote, session, linked.remote.pieceId) !== false)
      continue;
    const receiving = getLineblockVisualState(station, premain.lineblockPieceId) === 'receiving';
    setLineblockVisualState(
      station,
      premain.lineblockPieceId,
      receiving ? 'receivingFree' : 'sendingFree',
    );
    setLineblockVisualState(
      remote,
      linked.remote.pieceId,
      receiving ? 'sendingFree' : 'receivingFree',
    );
    runtime.entryPassed = false;
    delete runtime.departureSection;
    runtime.updatedAt = nowIso();
    syncPremainAvailability(station);
    syncPremainAvailability(remote);
    applyRuntimeStateWithTrainOccupations(remote, session);
    bumpRevision(remote);
    await saveStation(remote, { skipRuntimeNotify: true });
    changed = true;
  }
  return changed;
}

function updatePhysicalLineblockArrivalEligibility(
  session: SessionDocument,
  receivingStation: StationDocument,
  occupiedPieceId: string,
  traversalState: string | null,
  occupied: boolean,
) {
  const eligibleLinks: Array<{
    link: SessionLineblockLink;
    localPieceId: string;
    remote: SessionLineblockEndpoint;
  }> = [];
  Object.values(receivingStation.runtime.lineblockPremainLinks).forEach((premainLink) => {
    if (!isAhLineblockPieceType(receivingStation.layout.pieces[premainLink.lineblockPieceId]?.type))
      return;
    if (getLineblockVisualState(receivingStation, premainLink.lineblockPieceId) !== 'receiving') {
      return;
    }

    const linked = getLinkedLineblock(receivingStation, session, premainLink.lineblockPieceId);
    if (!linked || session.runtime.lineblocks[linked.link.id]?.ah) return;

    const entrySignalPieceId = getEntrySignalPieceIdForPremain(
      receivingStation,
      premainLink.premainSignalPieceId,
    );
    if (!entrySignalPieceId) {
      return;
    }

    const activeArrivalRoute = Object.values(receivingStation.runtime.activeTrainRoutes).find(
      (route) =>
        route.routeType === 'normal' &&
        route.routeClass === 'premain-to-platform' &&
        route.sourcePieceId === premainLink.premainSignalPieceId,
    );
    const entrySignalIndex =
      activeArrivalRoute?.path.findIndex((step) => step.pieceId === entrySignalPieceId) ?? -1;
    const occupiedStepIndex =
      activeArrivalRoute?.path.findIndex(
        (step) =>
          step.pieceId === occupiedPieceId &&
          (traversalState === null ||
            step.occupationState === null ||
            step.occupationState === traversalState),
      ) ?? -1;

    const lineblockRuntime = session.runtime.lineblocks[linked.link.id];
    const entryReleasePieceIds = lineblockRuntime?.entryReleasePieceIds.length
      ? lineblockRuntime.entryReleasePieceIds
      : getPostEntryOccupationPieceIds(
          receivingStation,
          premainLink.premainSignalPieceId,
          entrySignalPieceId,
        );
    const automatic = isAhLineblockPieceType(
      receivingStation.layout.pieces[premainLink.lineblockPieceId].type,
    );
    const entryWasPassed = automatic
      ? lineblockRuntime?.entryPassed === true ||
        // AH retains its existing automatic clearance evidence.
        (!occupied && occupiedPieceId === entrySignalPieceId) ||
        (occupied && entryReleasePieceIds.includes(occupiedPieceId)) ||
        (occupied && occupiedStepIndex > entrySignalIndex)
      : occupied && occupiedPieceId === entrySignalPieceId;
    if (!entryWasPassed) {
      return;
    }

    setLineblockVisualState(
      receivingStation,
      premainLink.lineblockPieceId,
      'receivingAwaitingConfirmation',
    );
    session.runtime.lineblocks[linked.link.id] = {
      arrivalAcknowledgementEligible: true,
      entryPassed: true,
      entryReleasePieceIds,
      trainId: null,
      updatedAt: nowIso(),
    };
    syncPremainAvailability(receivingStation);
    eligibleLinks.push({
      link: linked.link,
      localPieceId: premainLink.lineblockPieceId,
      remote: linked.remote,
    });
  });
  return eligibleLinks;
}

async function advanceTrainMovement(sessionId: string, trainId: string) {
  return serializeSessionMutation(sessionId, async () => {
    const rawSession = await sessionRepository.findById(sessionId);
    if (!rawSession) {
      return;
    }
    const session = ensureSessionRuntimeState(rawSession);
    const train = session.runtime.trains[trainId];
    const movement = train?.movement;
    if (!train || !movement) {
      return;
    }

    if (new Date(movement.dueAt).getTime() > Date.now()) {
      scheduleTrainMovement(sessionId, train);
      return;
    }

    const stationList = await stationRepository.listBySessionId(sessionId);
    const stations = new Map(
      stationList.map((station) => [station.stationId, ensureStationRuntimeState(station)]),
    );
    const step = movement.steps[movement.nextStepIndex];
    if (!step) {
      train.status = 'idle';
      train.movement = null;
      train.updatedAt = nowIso();
      session.updatedAt = nowIso();
      await saveSession(session);
      return;
    }

    const stepRoute = stations.get(step.stationId)?.runtime.activeTrainRoutes[step.routeId];
    if (stepRoute?.cancelledSuffixFromPieceId && step.routeStepIndex >= stepRoute.path.length) {
      train.status = 'idle';
      train.movement = null;
      train.updatedAt = nowIso();
      await saveSession(session);
      return;
    }

    const previousStep =
      movement.nextStepIndex > 0 ? movement.steps[movement.nextStepIndex - 1] : null;
    const affectedStationIds = new Set(train.occupiedSensors.map((sensor) => sensor.stationId));
    affectedStationIds.add(step.stationId);

    const previousSensors = [...train.occupiedSensors];
    const occupiedState = getOccupiedState(step);
    if (occupiedState) {
      train.occupiedSensors = [
        {
          stationId: step.stationId,
          pieceId: step.pieceId,
          occupationState: occupiedState,
          routeId: step.routeId,
        },
        ...train.occupiedSensors.filter(
          (sensor) => sensor.stationId !== step.stationId || sensor.pieceId !== step.pieceId,
        ),
      ].slice(0, train.length);
    }
    const retainedSensorKeys = new Set(
      train.occupiedSensors.map((sensor) => `${sensor.stationId}:${sensor.pieceId}`),
    );
    const clearedSensors = previousSensors.filter(
      (sensor) => !retainedSensorKeys.has(`${sensor.stationId}:${sensor.pieceId}`),
    );
    applyRouteProgressFromMockSensors(stations, clearedSensors, false);
    if (occupiedState) {
      const stepStation = stations.get(step.stationId);
      if (stepStation) {
        applyRouteProgressFromOccupationEvent(stepStation, step.pieceId, occupiedState, true);
      }
    }
    releaseReservationsBehindClearedSensor(stations, clearedSensors, train.occupiedSensors);
    finalizeReleasedRoutes(stations, clearedSensors);

    train.location = {
      stationId: step.stationId,
      pieceId: step.pieceId,
      routeId: step.routeId,
      routeStepIndex: step.routeStepIndex,
    };
    if (previousStep?.signalPieceId) {
      affectedStationIds.add(previousStep.stationId);
    }

    movement.nextStepIndex += 1;
    await updateLineblockArrivalEligibility(session, train, stations);
    train.updatedAt = nowIso();
    if (movement.nextStepIndex >= movement.steps.length) {
      train.status = 'idle';
      train.movement = null;
    } else {
      movement.dueAt = new Date(Date.now() + 2000).toISOString();
    }
    session.updatedAt = nowIso();
    stations.forEach((candidateStation) =>
      getActiveLevelCrossingPieceIds(candidateStation, session),
    );
    await saveSession(session);
    await saveTrainStationSnapshots(session, stations, affectedStationIds);

    if (train.movement) {
      scheduleTrainMovement(sessionId, train);
    }
  });
}

export const stationService = {
  async createMockSession() {
    const createdAt = nowIso();
    const session: SessionDocument = {
      _id: createSessionId('mock'),
      createdAt,
      updatedAt: createdAt,
      status: 'active',
      mockMode: true,
      interpreter: { kind: 'mock' },
      topology: {
        lineblockLinks: {},
      },
      runtime: {
        trains: {},
        lineblocks: {},
        physicalOccupations: {},
      },
    };

    await sessionRepository.create(session);
    return session;
  },

  async exportSessionSchema(sessionId: string): Promise<SessionSchemaDocument> {
    const [rawSession, stations] = await Promise.all([
      sessionRepository.findById(sessionId),
      stationRepository.listBySessionId(sessionId),
    ]);
    if (!rawSession) {
      throw new Error('Session not found.');
    }

    const session = ensureSessionRuntimeState(rawSession);
    return {
      version: 1,
      stations: stations.map((station) => ({
        stationId: station.stationId,
        layout: normalizeStationLayout(station.layout),
      })),
      lineblockLinks: Object.values(session.topology.lineblockLinks).map((link) => ({
        a: link.a,
        b: link.b,
        defaultFlow: normalizeLineblockDefaultFlow(link.defaultFlow),
      })),
    };
  },

  async importSessionSchema(schema: SessionSchemaDocument) {
    const createdAt = nowIso();
    const sessionId = createSessionId('session');
    const session: SessionDocument = {
      _id: sessionId,
      createdAt,
      updatedAt: createdAt,
      status: 'active',
      mockMode: true,
      interpreter: { kind: 'mock' },
      topology: {
        lineblockLinks: {},
      },
      runtime: {
        trains: {},
        lineblocks: {},
        physicalOccupations: {},
      },
    };

    await sessionRepository.create(session);

    for (const stationEntry of schema.stations) {
      await this.ensureStation(sessionId, stationEntry.stationId, stationEntry.layout);
    }

    for (const link of schema.lineblockLinks) {
      await this.createLineblockLink(sessionId, link);
    }

    const importedSession = await this.getSession(sessionId);
    if (!importedSession) {
      throw new Error('Imported session could not be loaded.');
    }
    return importedSession;
  },

  async savePlaceTemplate(universeId: string, placeId: string, sessionId: string) {
    const schema = await this.exportSessionSchema(sessionId);
    const existing = await placeTemplateRepository.findByUniverseAndPlaceId(universeId, placeId);
    const timestamp = nowIso();
    const template: PlaceTemplateDocument = {
      _id: `${universeId}:${placeId}`,
      universeId,
      placeId,
      schema,
      revision: (existing?.revision ?? 0) + 1,
      createdAt: existing?.createdAt ?? timestamp,
      updatedAt: timestamp,
    };
    await placeTemplateRepository.save(template);
    return template;
  },

  async getPlaceTemplate(universeId: string, placeId: string) {
    return placeTemplateRepository.findByUniverseAndPlaceId(universeId, placeId);
  },

  async listPlaceTemplates() {
    return placeTemplateRepository.list();
  },

  async replacePlaceTemplateStationLayout(
    universeId: string,
    placeId: string,
    stationId: string,
    layout: StationDocument['layout'],
  ) {
    const template = await placeTemplateRepository.findByUniverseAndPlaceId(universeId, placeId);
    if (!template) throw new Error('Place template not found.');

    const stationIndex = template.schema.stations.findIndex(
      (station) => station.stationId === stationId,
    );
    if (stationIndex === -1) throw new Error('Station not found in this place template.');

    const nextTemplate = structuredClone(template);
    nextTemplate.schema.stations[stationIndex].layout = serializeStationLayout(
      deserializeStationLayout(layout),
    );
    nextTemplate.revision += 1;
    nextTemplate.updatedAt = nowIso();
    await placeTemplateRepository.save(nextTemplate);
    return nextTemplate;
  },

  async registerRobloxSession(
    sessionId: string,
    universeId: string,
    placeId: string,
    serverId: string,
  ) {
    const heartbeatAt = nowIso();
    const existing = await sessionRepository.findById(sessionId);
    if (existing) {
      const session = ensureSessionRuntimeState(existing);
      if (
        session.interpreter.kind !== 'roblox' ||
        session.interpreter.universeId !== universeId ||
        session.interpreter.placeId !== placeId ||
        session.interpreter.serverId !== serverId
      ) {
        throw new Error('Session ID is already registered to a different runtime.');
      }
      const renewed = await sessionRepository.recordRobloxHeartbeat(
        sessionId,
        serverId,
        heartbeatAt,
      );
      if (!renewed) throw new Error('Session not found.');
      return ensureSessionRuntimeState(renewed);
    }

    const template = await placeTemplateRepository.findByUniverseAndPlaceId(universeId, placeId);
    if (!template) {
      throw new Error(
        `No Roblox map template is configured for UniverseId ${universeId} and PlaceId ${placeId}.`,
      );
    }

    const createdAt = nowIso();
    const session: SessionDocument = {
      _id: sessionId,
      createdAt,
      updatedAt: createdAt,
      status: 'active',
      mockMode: false,
      interpreter: {
        kind: 'roblox',
        universeId,
        placeId,
        serverId,
        heartbeat: {
          lastHeartbeatAt: heartbeatAt,
        },
      },
      topology: { lineblockLinks: {} },
      runtime: {
        trains: {},
        lineblocks: {},
        physicalOccupations: {},
      },
    };

    await sessionRepository.create(session);
    for (const stationEntry of template.schema.stations) {
      await this.ensureStation(sessionId, stationEntry.stationId, stationEntry.layout, true);
    }
    for (const link of template.schema.lineblockLinks) {
      await this.createLineblockLink(sessionId, link, true);
    }

    await initializeRobloxRuntimeState(sessionId, () => buildRobloxPhysicalSnapshot(sessionId));

    return session;
  },

  async heartbeatRobloxSession(sessionId: string, serverId: string) {
    const existing = await sessionRepository.findById(sessionId);
    if (!existing) {
      throw new Error('Session not found.');
    }

    const session = ensureSessionRuntimeState(existing);
    if (session.interpreter.kind !== 'roblox') {
      throw new Error('Heartbeat is only accepted for Roblox sessions.');
    }
    if (session.interpreter.serverId !== serverId) {
      throw new Error('Session heartbeat came from a different Roblox server.');
    }

    const heartbeatAt = nowIso();
    const renewed = await sessionRepository.recordRobloxHeartbeat(sessionId, serverId, heartbeatAt);
    if (!renewed) throw new Error('Session not found.');

    return {
      sessionId: session._id,
      lastHeartbeatAt: heartbeatAt,
      isLive: true,
      clock: await sessionClockSnapshot(sessionId),
    };
  },

  async getRobloxPhysicalSnapshot(sessionId: string): Promise<RobloxPhysicalSnapshot> {
    return buildRobloxPhysicalSnapshot(sessionId);
  },

  async getRobloxRuntimeInit(sessionId: string) {
    let state = await robloxRuntimeStateRepository.findBySessionId(sessionId);
    if (!state) {
      await initializeRobloxRuntimeState(sessionId, () => buildRobloxPhysicalSnapshot(sessionId));
      state = await robloxRuntimeStateRepository.findBySessionId(sessionId);
    }
    const snapshot = await buildRobloxPhysicalSnapshot(sessionId);

    return {
      snapshot,
      clock: await sessionClockSnapshot(sessionId),
      cursor: state?.latestSequence ?? 0,
    };
  },

  async getRobloxRuntimeUpdates(sessionId: string, afterSequence: number) {
    const rawSession = await sessionRepository.findById(sessionId);
    if (!rawSession) {
      throw new Error('Session not found.');
    }

    const session = ensureSessionRuntimeState(rawSession);
    if (session.interpreter.kind !== 'roblox') {
      throw new Error('The requested session is not a Roblox session.');
    }

    await robloxRuntimeUpdateRepository.deleteUpToSequence(sessionId, afterSequence);
    const updates = await robloxRuntimeUpdateRepository.listAfterSequence(sessionId, afterSequence);
    const cursor = updates.length > 0 ? updates[updates.length - 1].sequence : afterSequence;

    return {
      sessionId,
      cursor,
      clock: await sessionClockSnapshot(sessionId),
      generatedAt: nowIso(),
      updates: updates.map((update) => ({
        sequence: update.sequence,
        stationId: update.stationId,
        pieceId: update.pieceId,
        piece: update.piece,
      })),
    };
  },

  async applyRobloxOccupation(
    sessionId: string,
    input: {
      ahSection?: AhSection;
      sourceId?: string;
      unknown?: boolean;
      eventId: string;
      stationId: string;
      pieceId: string;
      traversalState?: string | null;
      occupied: boolean;
      vehicles?: PhysicalVehicleContact[];
      observedAt: string;
    },
  ) {
    return serializeSessionMutation(sessionId, async () => {
      const reportedStationId = normalizeRobloxStationId(input.stationId);
      const [rawSession, station] = await Promise.all([
        sessionRepository.findById(sessionId),
        stationRepository.findForRoblox(sessionId, reportedStationId),
      ]);
      if (!rawSession || !station) {
        throw new Error('Station not found.');
      }
      const stationId = station.stationId;
      const session = ensureSessionRuntimeState(rawSession);
      if (session.interpreter.kind !== 'roblox') {
        throw new Error('Occupation events are only accepted for Roblox sessions.');
      }
      ensureStationRuntimeState(station);

      const piece = station.layout.pieces[input.pieceId];
      if (piece && ahConfiguration(piece) && input.ahSection) {
        const linked = getLinkedLineblock(station, session, input.pieceId);
        if (!linked || !input.sourceId)
          throw new Error('AH detector requires a linked block and a stable source identity.');
        const remote = await stationRepository.findBySessionAndStationId(
          sessionId,
          linked.remote.stationId,
        );
        if (!remote) throw new Error('AH remote station not found.');
        ensureStationRuntimeState(remote);
        const config = ahConfiguration(piece)!;
        if ((config.arrangement === 'single') !== (input.ahSection === 'whole'))
          throw new Error('AH detector section does not match the configured arrangement.');
        const remoteConfig = ahConfiguration(remote.layout.pieces[linked.remote.pieceId]);
        if (
          !remoteConfig ||
          config.variant !== remoteConfig.variant ||
          config.arrangement !== remoteConfig.arrangement
        )
          throw new Error('AH endpoint configurations do not match.');
        const side = linked.link.a.stationId === stationId ? 'a' : 'b';
        const sectionSide =
          input.ahSection === 'whole'
            ? 'whole'
            : input.ahSection === 'near'
              ? side
              : side === 'a'
                ? 'b'
                : 'a';
        const wasOccupied =
          ahSectionState(ahState(session, linked.link), sectionSide) === 'occupied';
        const changed = observeAhSection(
          ahState(session, linked.link),
          side,
          input.ahSection,
          input.sourceId,
          input.occupied,
          input.unknown === true,
          input.observedAt,
        );
        if (!changed) return { applied: false, station };
        if (input.occupied && !input.unknown) {
          const state = ahState(session, linked.link);
          const nearSide = input.ahSection === 'far' ? (side === 'a' ? 'b' : 'a') : side;
          if (
            !wasOccupied &&
            state.sender &&
            (input.ahSection === 'whole' || nearSide === state.sender)
          ) {
            const receiver = state.sender === side ? remote : station;
            const receiverId =
              receiver.stationId === linked.link.a.stationId
                ? linked.link.a.pieceId
                : linked.link.b.pieceId;
            receiver.runtime.approachBellTokens = {
              ...receiver.runtime.approachBellTokens,
              [receiverId]: input.eventId,
            };
          }
        }
        applyRuntimeState(station);
        applyRuntimeState(remote);
        releaseAhSections(station, session);
        releaseAhSections(remote, session);
        applyRuntimeStateWithTrainOccupations(station, session);
        applyRuntimeStateWithTrainOccupations(remote, session);
        bumpRevision(station);
        bumpRevision(remote);
        await sessionRepository.save(session);
        await saveStation(remote, { skipRuntimeNotify: true });
        await saveStation(station);
        return { applied: true, station };
      }
      if (!piece?.state.groups.occupation) {
        // One physical Roblox occupancy sensor may be linked to visual/control
        // tiles alongside occupation-capable tiles. Ignore those non-sensor
        // links so they cannot reject the complete reported sensor batch.
        return { applied: false, station };
      }

      const reportedTraversalState = input.traversalState ?? null;
      const traversalState = normalizeRobloxOccupationTraversalState(
        piece.type,
        reportedTraversalState,
      );
      const occupationKey = `${stationId}:${input.pieceId}:${traversalState ?? '*'}`;
      const legacyOccupationKey =
        traversalState !== reportedTraversalState
          ? `${stationId}:${input.pieceId}:${reportedTraversalState ?? '*'}`
          : null;
      const current =
        session.runtime.physicalOccupations[occupationKey] ??
        (legacyOccupationKey
          ? session.runtime.physicalOccupations[legacyOccupationKey]
          : undefined);
      if (current) {
        const reportOrder = Date.parse(input.observedAt) - Date.parse(current.observedAt);
        // Equal-time contradictions are not clearance evidence: occupation wins
        // in either delivery order, while a later report can establish clearance.
        if (reportOrder < 0 || (reportOrder === 0 && (current.occupied || !input.occupied)))
          return { applied: false, station };
      }

      if (legacyOccupationKey) {
        delete session.runtime.physicalOccupations[legacyOccupationKey];
      }

      session.runtime.physicalOccupations[occupationKey] = {
        stationId,
        pieceId: input.pieceId,
        traversalState,
        occupied: input.occupied,
        vehicles: input.occupied ? input.vehicles : [],
        eventId: input.eventId,
        observedAt: input.observedAt,
      };
      let departureChanged = false;
      if (input.occupied) {
        for (const link of Object.values(station.runtime.lineblockPremainLinks)) {
          if (!getLineblockVisualState(station, link.lineblockPieceId).startsWith('sending'))
            continue;
          const linked = getLinkedLineblock(station, session, link.lineblockPieceId);
          if (!linked) continue;
          const departureRoute = Object.values(station.runtime.activeTrainRoutes).find(
            (route) =>
              route.routeType === 'normal' &&
              getOutboundRoutePremainPieceId(station, route) === link.premainSignalPieceId &&
              firstDepartureSection(station, route) === input.pieceId,
          );
          const departureSection = session.runtime.lineblocks[linked.link.id]?.departureSection;
          // Route reservations may release before the next identity telemetry report.
          if (
            !departureRoute &&
            !(
              departureSection?.stationId === stationId &&
              departureSection.pieceId === input.pieceId
            )
          )
            continue;
          const resetAt = session.runtime.lineblocks[linked.link.id]?.resetAt;
          if (resetAt && Date.parse(input.observedAt) <= Date.parse(resetAt)) continue;
          const remote = await stationRepository.findBySessionAndStationId(
            sessionId,
            linked.remote.stationId,
          );
          if (
            !remote ||
            !getLineblockVisualState(remote, linked.remote.pieceId).startsWith('receiving')
          )
            continue;
          ensureStationRuntimeState(remote);
          const sensorIds = [...new Set((input.vehicles || []).map((v) => v.sensorId))];
          const automatic = isAhLineblockPieceType(
            station.layout.pieces[link.lineblockPieceId].type,
          );
          let vehicles = await gsmRRepository.listBySensors(sessionId, sensorIds);
          // Occupancy identity is enough for RPB; radio initialization and a
          // driver/train-number assignment are independent of physical clearance.
          if (!automatic && vehicles.length < sensorIds.length) {
            const known = new Set(vehicles.map((vehicle) => vehicle.sensorId));
            await gsmRRepository.initialize(
              sessionId,
              sensorIds.filter((id) => !known.has(id)),
            );
            vehicles = await gsmRRepository.listBySensors(sessionId, sensorIds);
          }
          let newCrossing = false;
          if (!automatic) {
            const runtime = (session.runtime.lineblocks[linked.link.id] ??= {
              arrivalAcknowledgementEligible: false,
              entryPassed: false,
              entryReleasePieceIds: [],
              trainId: null,
              updatedAt: nowIso(),
            });
            runtime.departureSection = { stationId, pieceId: input.pieceId };
            for (const vehicle of vehicles) {
              if (
                vehicle.lineblockTransit?.linkId === linked.link.id ||
                vehicle.lineblockTransits?.some((transit) => transit.linkId === linked.link.id)
              )
                continue;
              const saved = await gsmRRepository.setLineblockTransit(vehicle, {
                id: randomUUID(),
                linkId: linked.link.id,
                fromStation: stationId,
                toStation: remote.stationId,
                receivingPieceId: linked.remote.pieceId,
                trainNumber: vehicle.binding?.trainNumber ?? null,
                timetableId: vehicle.binding?.timetableId ?? null,
                enteredAt: input.observedAt,
                arrived: false,
              });
              newCrossing ||= !!saved;
            }
            // Physical departure locks the block, even if its identity report arrives later.
            departureChanged ||=
              getLineblockVisualState(station, link.lineblockPieceId) !== 'sending';
            setLineblockVisualState(station, link.lineblockPieceId, 'sending');
            if (getLineblockVisualState(remote, linked.remote.pieceId) === 'receivingFree')
              setLineblockVisualState(remote, linked.remote.pieceId, 'receiving');
            syncPremainAvailability(station);
            syncPremainAvailability(remote);
          } else if (current?.occupied !== input.occupied) {
            const bindings = vehicles.filter((v) => v.binding).map((v) => v.binding!);
            const identities = new Map(
              bindings.map((b) => [b.trainNumber + ':' + (b.timetableId || ''), b]),
            );
            session.runtime.blockTrains ??= {};
            delete session.runtime.blockTrains[linked.link.id];
            if (identities.size === 1) {
              const identity = [...identities.values()][0];
              session.runtime.blockTrains[linked.link.id] = {
                trainNumber: identity.trainNumber,
                timetableId: identity.timetableId,
                fromStation: stationId,
                toStation: remote.stationId,
                enteredAt: nowIso(),
              };
            }
          }
          if (!newCrossing && current?.occupied === input.occupied) continue;
          remote.runtime.approachBellTokens = {
            ...remote.runtime.approachBellTokens,
            [linked.remote.pieceId]: input.eventId,
          };
          bumpRevision(remote);
          await saveStation(remote, { skipRuntimeNotify: true });
        }
      }
      applyRuntimeState(station);
      releaseAhSections(station, session);
      const arrivalChanged = await updateRegisteredLineblockArrivals(session, station);
      for (const link of Object.values(session.topology.lineblockLinks)) {
        const remoteEndpoint =
          link.a.stationId === station.stationId
            ? link.b
            : link.b.stationId === station.stationId
              ? link.a
              : null;
        if (!remoteEndpoint) continue;
        const remote = await stationRepository.findBySessionAndStationId(
          sessionId,
          remoteEndpoint.stationId,
        );
        if (!remote || isAhLineblockPieceType(remote.layout.pieces[remoteEndpoint.pieceId]?.type))
          continue;
        ensureStationRuntimeState(remote);
        if (await updateRegisteredLineblockArrivals(session, remote)) {
          applyRuntimeStateWithTrainOccupations(remote, session);
          bumpRevision(remote);
          await saveStation(remote, { skipRuntimeNotify: true });
        }
      }
      const clearanceChanged = await releaseAcknowledgedRegisteredLineblocks(session, station);
      if (current?.occupied === input.occupied) {
        // Identity can change while a circuit stays occupied. Resolve arrivals,
        // but do not replay axle-counter transitions or route release.
        session.updatedAt = nowIso();
        await sessionRepository.save(session);
        if (departureChanged || arrivalChanged || clearanceChanged) {
          applyRuntimeStateWithTrainOccupations(station, session);
          bumpRevision(station);
          await saveStation(station);
        }
        await refreshPhysicalTrainLabels(sessionId);
        return {
          applied: true,
          station:
            (await stationRepository.findBySessionAndStationId(sessionId, stationId)) ?? station,
        };
      }
      getActiveLevelCrossingPieceIds(station, session);
      session.updatedAt = nowIso();

      // Evaluate odhlaska before route progress can release an active receiving
      // route. Retain the entrance-sensor transition before releasing the route.
      const arrivalEligibleLinks = updatePhysicalLineblockArrivalEligibility(
        session,
        station,
        input.pieceId,
        traversalState,
        input.occupied,
      );
      for (const arrivalLink of arrivalEligibleLinks) {
        const receivingPiece = station.layout.pieces[arrivalLink.localPieceId];
        if (!receivingPiece || !isAhLineblockPieceType(receivingPiece.type)) {
          continue;
        }
        const remoteStation = await stationRepository.findBySessionAndStationId(
          sessionId,
          arrivalLink.remote.stationId,
        );
        if (!remoteStation) {
          continue;
        }
        ensureStationRuntimeState(remoteStation);
        await recordBlockClearance(session, arrivalLink.link.id, 'ah');
        setLineblockVisualState(station, arrivalLink.localPieceId, 'receivingFree');
        setLineblockVisualState(remoteStation, arrivalLink.remote.pieceId, 'sendingFree');
        session.runtime.lineblocks[arrivalLink.link.id] = {
          arrivalAcknowledgementEligible: false,
          entryPassed: false,
          entryReleasePieceIds: [],
          trainId: null,
          updatedAt: nowIso(),
        };
        syncPremainAvailability(station);
        syncPremainAvailability(remoteStation);
        applyRuntimeStateWithTrainOccupations(remoteStation, session);
        bumpRevision(remoteStation);
        await saveStation(remoteStation, { skipRuntimeNotify: true });
      }
      applyRouteProgressFromOccupationEvent(station, input.pieceId, traversalState, input.occupied);
      if (!input.occupied) {
        releasePhysicalReservationsBehindClearedSensor(
          station,
          session,
          input.pieceId,
          traversalState,
        );
      }

      if (!input.occupied) {
        for (const [linkId, pending] of Object.entries(session.runtime.blockTrains || {})) {
          if (pending.releaseMethod && [pending.fromStation, pending.toStation].includes(stationId))
            await recordBlockClearance(session, linkId, pending.releaseMethod);
        }
      }
      applyRuntimeStateWithTrainOccupations(station, session);
      bumpRevision(station);
      await sessionRepository.save(session);
      await saveStation(station);
      await refreshPhysicalTrainLabels(sessionId);
      return { applied: true, station };
    });
  },

  async applyRobloxSwitchFeedback(
    sessionId: string,
    input: {
      stationId: string;
      pieceId: string;
      controlSlot: SwitchControlSlot;
      position: SwitchMotorPosition;
      observedAt: string;
    },
  ) {
    return serializeSessionMutation(sessionId, async () => {
      const reportedStationId = normalizeRobloxStationId(input.stationId);
      const [rawSession, station] = await Promise.all([
        sessionRepository.findById(sessionId),
        stationRepository.findForRoblox(sessionId, reportedStationId),
      ]);
      if (!rawSession || !station) {
        throw new Error('Station not found.');
      }
      const session = ensureSessionRuntimeState(rawSession);
      if (session.interpreter.kind !== 'roblox') {
        throw new Error('Switch feedback is only accepted for Roblox sessions.');
      }
      ensureStationRuntimeState(station);

      const switchPiece = station.layout.pieces[input.pieceId];
      if (!switchPiece || !isPhysicalSwitchPieceType(switchPiece.type)) {
        throw new Error(`Physical switch piece "${input.pieceId}" was not found.`);
      }
      const defaultPositions = getDefaultSwitchMotorPositions(switchPiece.type);
      if (!(input.controlSlot in defaultPositions)) {
        throw new Error(`Switch does not have a ${input.controlSlot} motor.`);
      }

      const current = station.runtime.switchAlignments[input.pieceId];
      if (current && Date.parse(current.updatedAt) > Date.parse(input.observedAt)) {
        return { applied: false, station };
      }
      const motorPositions = {
        ...defaultPositions,
        ...(current?.motorPositions ?? {}),
        [input.controlSlot]: input.position,
      };
      station.runtime.switchAlignments[input.pieceId] = {
        motorPositions,
        traversableState:
          getTraversableStateForMotorPositions(switchPiece.type, motorPositions) ?? 'disconnected',
        updatedAt: input.observedAt,
      };

      applyRuntimeStateWithTrainOccupations(station, session);
      bumpRevision(station);
      await saveStation(station);
      return { applied: true, station };
    });
  },

  async ensureStation(
    sessionId: string,
    stationId: string,
    layoutOverride?: StationDocument['layout'],
    suppressRuntimeNotify = false,
  ) {
    const existing = await stationRepository.findBySessionAndStationId(sessionId, stationId);
    if (existing) {
      return ensureStationRuntimeState(existing);
    }

    const station = createStationDocument(sessionId, stationId, layoutOverride);
    await stationRepository.create(station);
    if (!suppressRuntimeNotify) {
      void notifyRuntimeInterpreter(sessionId, () => buildRobloxPhysicalSnapshot(sessionId));
    }
    return station;
  },

  async getStation(sessionId: string, stationId: string) {
    const [station, rawSession] = await Promise.all([
      stationRepository.findBySessionAndStationId(sessionId, stationId),
      sessionRepository.findById(sessionId),
    ]);
    if (!station || !rawSession) {
      return null;
    }
    const session = ensureSessionRuntimeState(rawSession);
    ensureStationRuntimeState(station);
    applySessionTrainOccupations(station, session);
    scheduleSessionTrainMovements(session);
    scheduleStationSwitchActions(station);
    return station;
  },

  async listStations(sessionId: string) {
    const [stations, rawSession] = await Promise.all([
      stationRepository.listBySessionId(sessionId),
      sessionRepository.findById(sessionId),
    ]);
    if (!rawSession) {
      return [];
    }
    const session = ensureSessionRuntimeState(rawSession);
    scheduleSessionTrainMovements(session);
    return stations.map((station) => {
      ensureStationRuntimeState(station);
      applyRuntimeStateWithTrainOccupations(station, session);
      scheduleStationSwitchActions(station);
      return station;
    });
  },

  async getSession(sessionId: string) {
    const session = await sessionRepository.findById(sessionId);
    if (!session) {
      return null;
    }
    ensureSessionRuntimeState(session);
    scheduleSessionTrainMovements(session);
    return session;
  },

  async listLiveRobloxSessions(placeId?: string) {
    const now = Date.now();
    const sessions = (await sessionRepository.listLiveRobloxSessionSummaries(now, placeId)).filter(
      (session) => isRobloxSessionLive(session, now),
    );
    const stations = (
      await Promise.all(sessions.map((session) => loadSessionStationIds(session._id)))
    ).flat();
    const stationsBySessionId = new Map<string, Array<{ stationId: string }>>();

    stations.forEach((station) => {
      const existing = stationsBySessionId.get(station.sessionId) ?? [];
      existing.push({ stationId: station.stationId });
      stationsBySessionId.set(station.sessionId, existing);
    });

    return sessions
      .map((session) => {
        return {
          sessionId: session._id,
          placeId: session.interpreter.kind === 'roblox' ? session.interpreter.placeId : '',
          serverId: session.interpreter.kind === 'roblox' ? session.interpreter.serverId : '',
          lastHeartbeatAt: session.interpreter.heartbeat.lastHeartbeatAt!,
          isLive: isRobloxSessionLive(session, now),
          stations: (stationsBySessionId.get(session._id) ?? []).sort((a, b) =>
            a.stationId.localeCompare(b.stationId),
          ),
        };
      })
      .filter((session) => session.isLive);
  },

  async runAdminRecovery(
    sessionId: string,
    action: 'clear-physical-occupations' | 'clear-routes' | 'reset-session-state',
    stationId?: string,
  ) {
    const [rawSession, rawStations] = await Promise.all([
      sessionRepository.findById(sessionId),
      stationRepository.listBySessionId(sessionId),
    ]);
    if (!rawSession) {
      throw new Error('Session not found.');
    }

    const session = ensureSessionRuntimeState(rawSession);
    const stations = rawStations.map(ensureStationRuntimeState);
    const targetStations = stationId
      ? stations.filter((station) => station.stationId === stationId)
      : stations;
    if (stationId && targetStations.length === 0) {
      throw new Error('Station not found.');
    }
    const affectedStationIds = new Set<string>();

    if (action === 'clear-physical-occupations' || action === 'reset-session-state') {
      session.runtime.physicalOccupations = Object.fromEntries(
        Object.entries(session.runtime.physicalOccupations).filter(
          ([, occupation]) => stationId && occupation.stationId !== stationId,
        ),
      );
      targetStations.forEach((station) => affectedStationIds.add(station.stationId));
    }

    if (action === 'clear-routes' || action === 'reset-session-state') {
      targetStations.forEach((station) => {
        station.runtime.activeTrainRoutes = {};
        station.runtime.routeSelection = null;
        Object.entries(station.runtime.pendingActions).forEach(([actionId, pending]) => {
          if (pending.type.startsWith('route:')) {
            delete station.runtime.pendingActions[actionId];
          }
        });
        affectedStationIds.add(station.stationId);
      });
    }

    if (action === 'reset-session-state') {
      if (!stationId) {
        Object.keys(session.runtime.trains).forEach((trainId) => {
          const timer = trainMovementTimers.get(getTrainTimerKey(sessionId, trainId));
          if (timer) clearTimeout(timer);
          trainMovementTimers.delete(getTrainTimerKey(sessionId, trainId));
        });
        session.runtime.trains = {};
      }
      Object.keys(session.runtime.lineblocks)
        .filter((linkId) => {
          const link = session.topology.lineblockLinks[linkId];
          return !stationId || link?.a.stationId === stationId || link?.b.stationId === stationId;
        })
        .forEach((linkId) => {
          session.runtime.lineblocks[linkId] = {
            arrivalAcknowledgementEligible: false,
            entryPassed: false,
            entryReleasePieceIds: [],
            trainId: null,
            updatedAt: nowIso(),
          };
        });
      targetStations.forEach((station) => {
        Object.keys(station.runtime.pendingActions).forEach((actionId) => {
          const timerKey = `${sessionId}:${station.stationId}:${actionId}`;
          const timer = switchActionTimers.get(timerKey);
          if (timer) clearTimeout(timer);
          switchActionTimers.delete(timerKey);
        });
        station.runtime.pendingActions = {};
        station.runtime.activePrivolavaciaSignals = {};
        station.runtime.privolavaciaSelection = null;
        station.runtime.switchAlignments = {};
        Object.values(station.layout.pieces).forEach((piece) => {
          const tile = tiles[piece.type];
          if (tile) piece.state.groups = getInitialGroupSelections(tile, stateGroups);
        });
        affectedStationIds.add(station.stationId);
      });
      Object.values(session.topology.lineblockLinks)
        .filter(
          (link) => !stationId || link.a.stationId === stationId || link.b.stationId === stationId,
        )
        .forEach((link) => {
          const stationA = stations.find((station) => station.stationId === link.a.stationId);
          const stationB = stations.find((station) => station.stationId === link.b.stationId);
          if (stationA && stationB) {
            applyLineblockDefaultFlowToStations(
              link.defaultFlow,
              stationA,
              link.a.pieceId,
              stationB,
              link.b.pieceId,
            );
            affectedStationIds.add(stationA.stationId);
            affectedStationIds.add(stationB.stationId);
          }
        });
    }

    session.updatedAt = nowIso();
    await saveSession(session, { skipRuntimeNotify: true });
    await Promise.all(
      stations.map(async (station) => {
        if (!affectedStationIds.has(station.stationId)) return;
        applyRuntimeStateWithTrainOccupations(station, session);
        bumpRevision(station);
        await saveStation(station, { skipRuntimeNotify: true });
      }),
    );
    void notifyRuntimeInterpreter(sessionId, () => buildRobloxPhysicalSnapshot(sessionId));

    return { action, stationId: stationId ?? null, stationsUpdated: affectedStationIds.size };
  },

  async createMockTrain(
    sessionId: string,
    input: {
      category: string;
      number: string;
      length: number;
      stationId: string;
      pieceId: string;
      direction: TrainDirection;
    },
  ) {
    const [rawSession, station] = await Promise.all([
      sessionRepository.findById(sessionId),
      stationRepository.findBySessionAndStationId(sessionId, input.stationId),
    ]);
    if (!rawSession || !station) {
      throw new Error('Session or starting station was not found.');
    }
    const session = ensureSessionRuntimeState(rawSession);
    ensureStationRuntimeState(station);

    const trainKey = `${input.category.trim()} ${input.number.trim()}`.toLocaleLowerCase();
    if (
      Object.values(session.runtime.trains).some(
        (train) => `${train.category} ${train.number}`.toLocaleLowerCase() === trainKey,
      )
    ) {
      throw new Error('A train with this category and number already exists in the session.');
    }

    const occupiedSensors = getSpawnSensorPositions(
      station,
      input.pieceId,
      input.direction,
      input.length,
    );
    const occupiedKeys = new Set(
      Object.values(session.runtime.trains).flatMap((train) =>
        train.occupiedSensors.map((sensor) => `${sensor.stationId}:${sensor.pieceId}`),
      ),
    );
    const collision = occupiedSensors.find((sensor) =>
      occupiedKeys.has(`${sensor.stationId}:${sensor.pieceId}`),
    );
    if (collision) {
      throw new Error(`Starting segment "${collision.pieceId}" is occupied by another train.`);
    }

    const createdAt = nowIso();
    const train: MockTrain = {
      id: randomUUID(),
      category: input.category.trim(),
      number: input.number.trim(),
      length: input.length,
      direction: input.direction,
      status: 'idle',
      occupiedSensors,
      location: {
        stationId: input.stationId,
        pieceId: input.pieceId,
        routeId: null,
        routeStepIndex: null,
      },
      lineblockTransit: null,
      movement: null,
      createdAt,
      updatedAt: createdAt,
    };
    session.runtime.trains[train.id] = train;
    session.updatedAt = createdAt;
    await saveSession(session);
    applyRuntimeState(station);
    applySessionTrainOccupations(station, session);
    bumpRevision(station);
    await saveStation(station);
    return train;
  },

  async moveMockTrain(sessionId: string, trainId: string) {
    const rawSession = await sessionRepository.findById(sessionId);
    if (!rawSession) {
      throw new Error('Session not found.');
    }
    const session = ensureSessionRuntimeState(rawSession);
    const train = session.runtime.trains[trainId];
    if (!train) {
      throw new Error('Train not found.');
    }
    if (train.status === 'moving' || train.movement) {
      throw new Error('The train is already moving.');
    }

    const stationList = await stationRepository.listBySessionId(sessionId);
    const stations = new Map(
      stationList.map((station) => [station.stationId, ensureStationRuntimeState(station)]),
    );
    const currentStation = stations.get(train.location.stationId);
    if (!currentStation) {
      throw new Error('The train current station was not found.');
    }

    if (hydrateLegacyActiveRoutePaths(currentStation, session)) {
      applyRuntimeState(currentStation);
      applySessionTrainOccupations(currentStation, session);
      bumpRevision(currentStation);
      await saveStation(currentStation);
    }

    let routeResult = findNextLocalRoute(currentStation, train);
    let privolavaciaMovement = routeResult ? null : findPrivolavaciaMovement(currentStation, train);
    let steps = routeResult?.steps ?? privolavaciaMovement?.steps ?? [];
    let lineblockTransit: MockTrain['lineblockTransit'] = null;
    const affectedStationIds = new Set<string>([currentStation.stationId]);

    if ((!routeResult && !privolavaciaMovement) || steps.length === 0) {
      const completedRoute = train.location.routeId
        ? currentStation.runtime.activeTrainRoutes[train.location.routeId]
        : null;
      if (
        !completedRoute ||
        completedRoute.routeType !== 'normal' ||
        !getOutboundRoutePremainPieceId(currentStation, completedRoute)
      ) {
        throw new Error('No active route continues from the train current position.');
      }

      const localPremainId = getOutboundRoutePremainPieceId(currentStation, completedRoute);
      const localPremainLink = localPremainId
        ? Object.values(currentStation.runtime.lineblockPremainLinks).find(
            (link) => link.premainSignalPieceId === localPremainId,
          )
        : null;
      if (!localPremainLink) {
        throw new Error('The departure route is not connected to a lineblock.');
      }
      const linked = getLinkedLineblock(currentStation, session, localPremainLink.lineblockPieceId);
      if (!linked) {
        throw new Error('The departure lineblock is not linked to another station.');
      }
      const receivingStation = stations.get(linked.remote.stationId);
      if (!receivingStation) {
        throw new Error('The receiving station was not found.');
      }
      const remotePremainLink = Object.values(receivingStation.runtime.lineblockPremainLinks).find(
        (link) => link.lineblockPieceId === linked.remote.pieceId,
      );
      const receivingRoute = remotePremainLink
        ? Object.values(receivingStation.runtime.activeTrainRoutes).find(
            (route) =>
              route.routeType === 'normal' &&
              route.routeClass === 'premain-to-platform' &&
              route.direction === train.direction &&
              route.sourcePieceId === remotePremainLink.premainSignalPieceId,
          )
        : null;
      if (!receivingRoute) {
        throw new Error('No matching entrance route is active in the receiving station.');
      }

      const localState = getLineblockVisualState(currentStation, localPremainLink.lineblockPieceId);
      const remoteState = getLineblockVisualState(receivingStation, linked.remote.pieceId);
      validateLineblockActionStates('lineblock:mark-departed', localState, remoteState);
      applyLineblockActionStates(
        'lineblock:mark-departed',
        currentStation,
        localPremainLink.lineblockPieceId,
        receivingStation,
        linked.remote.pieceId,
      );
      syncPremainAvailability(currentStation);
      syncPremainAvailability(receivingStation);
      affectedStationIds.add(receivingStation.stationId);

      const entrySignalPieceId = receivingRoute.signalPieceIds.find((pieceId) => {
        const type = receivingStation.layout.pieces[pieceId]?.type;
        return type === 'entrySignal' || type === 'entrySignalNoOcp';
      });
      if (!entrySignalPieceId) {
        throw new Error('The receiving route does not contain an entrance signal.');
      }
      const entrySignalIndex = receivingRoute.path.findIndex(
        (step) => step.pieceId === entrySignalPieceId,
      );
      if (entrySignalIndex < 0) {
        throw new Error('The receiving route path does not include its entrance signal.');
      }

      routeResult = {
        route: receivingRoute,
        steps: getRouteSteps(receivingStation, receivingRoute, train.length),
      };
      steps = routeResult.steps;
      lineblockTransit = {
        linkId: linked.link.id,
        fromStationId: currentStation.stationId,
        toStationId: receivingStation.stationId,
        receivingLineblockPieceId: linked.remote.pieceId,
        receivingRouteId: receivingRoute.id,
        platformPieceId: receivingRoute.path.findLast(
          (step) =>
            step.occupationState !== null &&
            receivingStation.layout.pieces[step.pieceId]?.type.startsWith('track'),
        )?.pieceId,
        entrySignalPieceId,
        protectedPieceIds: receivingRoute.path
          .slice(0, entrySignalIndex + 1)
          .map((step) => step.pieceId),
      };
      train.lineblockTransit = lineblockTransit;
    }

    if (!routeResult && !privolavaciaMovement) {
      privolavaciaMovement = findPrivolavaciaMovement(currentStation, train);
      steps = privolavaciaMovement?.steps ?? steps;
    }

    if ((!routeResult && !privolavaciaMovement) || steps.length === 0) {
      throw new Error('The selected route has no remaining movement steps.');
    }

    if (routeResult) {
      claimExistingTrainSensorsForRoute(train, routeResult.route, steps[0].stationId);
      assertRouteSignalPermitsMovement(routeResult.route, steps);
    }
    assertMovementSensorsAvailable(session, train.id, stations, steps);

    const movement = {
      id: randomUUID(),
      status: 'running' as const,
      steps,
      nextStepIndex: 0,
      dueAt: new Date(Date.now() + 2000).toISOString(),
      routeRefs: [
        {
          stationId: routeResult
            ? routeResult.route === currentStation.runtime.activeTrainRoutes[routeResult.route.id]
              ? currentStation.stationId
              : steps[0].stationId
            : currentStation.stationId,
          routeId: routeResult
            ? routeResult.route.id
            : `pn:${privolavaciaMovement?.signalPieceId ?? 'unknown'}`,
        },
      ],
      lineblockTransit,
    };
    train.status = 'moving';
    train.movement = movement;
    train.updatedAt = nowIso();
    session.updatedAt = nowIso();
    await saveSession(session);
    await saveTrainStationSnapshots(session, stations, affectedStationIds);
    scheduleTrainMovement(sessionId, train);
    return train;
  },

  async removeMockTrain(sessionId: string, trainId: string) {
    const rawSession = await sessionRepository.findById(sessionId);
    if (!rawSession) {
      throw new Error('Session not found.');
    }
    const session = ensureSessionRuntimeState(rawSession);
    const train = session.runtime.trains[trainId];
    if (!train) {
      throw new Error('Train not found.');
    }

    const affectedStationIds = new Set(train.occupiedSensors.map((sensor) => sensor.stationId));
    const timerKey = getTrainTimerKey(sessionId, trainId);
    const timer = trainMovementTimers.get(timerKey);
    if (timer) {
      clearTimeout(timer);
      trainMovementTimers.delete(timerKey);
    }
    if (train.lineblockTransit) {
      session.runtime.lineblocks[train.lineblockTransit.linkId] = {
        arrivalAcknowledgementEligible: true,
        entryPassed: true,
        entryReleasePieceIds: [],
        trainId,
        updatedAt: nowIso(),
      };
    }
    delete session.runtime.trains[trainId];
    session.updatedAt = nowIso();
    await saveSession(session);

    const stationList = await stationRepository.listBySessionId(sessionId);
    const stations = new Map(
      stationList.map((station) => [station.stationId, ensureStationRuntimeState(station)]),
    );
    applyRouteProgressFromMockSensors(stations, train.occupiedSensors, false);
    await saveTrainStationSnapshots(session, stations, affectedStationIds);
    return { trainId };
  },

  async reverseMockTrain(sessionId: string, trainId: string) {
    const rawSession = await sessionRepository.findById(sessionId);
    if (!rawSession) {
      throw new Error('Session not found.');
    }
    const session = ensureSessionRuntimeState(rawSession);
    const train = session.runtime.trains[trainId];
    if (!train) {
      throw new Error('Train not found.');
    }
    if (train.status === 'moving' || train.movement) {
      throw new Error('A moving train cannot reverse direction.');
    }
    if (train.lineblockTransit) {
      throw new Error('A train in lineblock transit cannot reverse direction.');
    }
    if (train.occupiedSensors.length === 0) {
      throw new Error('Train has no occupied sensors to reverse from.');
    }

    const newDirection: TrainDirection =
      train.direction === 'left-to-right' ? 'right-to-left' : 'left-to-right';
    const reversedSensors = [...train.occupiedSensors].reverse();
    const newFront = reversedSensors[0];
    if (!newFront) {
      throw new Error('Train has no front sensor after reversal.');
    }

    train.direction = newDirection;
    train.occupiedSensors = reversedSensors;
    train.location = {
      stationId: newFront.stationId,
      pieceId: newFront.pieceId,
      routeId: null,
      routeStepIndex: null,
    };
    train.updatedAt = nowIso();
    session.updatedAt = nowIso();
    await saveSession(session);
    return train;
  },

  async createStation(
    sessionId: string,
    stationId: string,
    layoutOverride?: StationDocument['layout'],
  ) {
    return this.ensureStation(sessionId, stationId, layoutOverride);
  },

  async createLineblockLink(
    sessionId: string,
    endpoints: Pick<SessionLineblockLink, 'a' | 'b' | 'defaultFlow'>,
    suppressRuntimeNotify = false,
  ) {
    const rawSession = await sessionRepository.findById(sessionId);
    if (!rawSession) {
      throw new Error('Session not found.');
    }
    const session = ensureSessionRuntimeState(rawSession);

    if (
      endpoints.a.stationId === endpoints.b.stationId &&
      endpoints.a.pieceId === endpoints.b.pieceId
    ) {
      throw new Error('Lineblock link endpoints must be different.');
    }

    const stations = await stationRepository.listBySessionId(sessionId);
    const stationsById = new Map(stations.map((station) => [station.stationId, station]));
    const stationA = stationsById.get(endpoints.a.stationId);
    const stationB = stationsById.get(endpoints.b.stationId);

    if (!stationA || !stationB) {
      throw new Error('Both stations must exist in the session.');
    }

    ensureStationRuntimeState(stationA);
    ensureStationRuntimeState(stationB);

    const pieceA = stationA.layout.pieces[endpoints.a.pieceId];
    const pieceB = stationB.layout.pieces[endpoints.b.pieceId];

    if (!pieceA || !isLineblockPieceType(pieceA.type)) {
      throw new Error(
        `Station ${endpoints.a.stationId} does not contain lineblock ${endpoints.a.pieceId}.`,
      );
    }

    if (!pieceB || !isLineblockPieceType(pieceB.type)) {
      throw new Error(
        `Station ${endpoints.b.stationId} does not contain lineblock ${endpoints.b.pieceId}.`,
      );
    }

    const variantA = ahConfiguration(pieceA)?.variant ?? null;
    const variantB = ahConfiguration(pieceB)?.variant ?? null;
    if (
      variantA !== variantB ||
      ahConfiguration(pieceA)?.arrangement !== ahConfiguration(pieceB)?.arrangement
    ) {
      throw new Error('Both endpoints of an AH link must use the same AH variant.');
    }
    if (variantA === 'ah82a' && endpoints.defaultFlow === 'neutral') {
      throw new Error('AH-82A must be created with an initial consent direction.');
    }

    const linkAlreadyExists = Object.values(session.topology.lineblockLinks).some((existingLink) =>
      [existingLink.a, existingLink.b].some(
        (endpoint) =>
          (endpoint.stationId === endpoints.a.stationId &&
            endpoint.pieceId === endpoints.a.pieceId) ||
          (endpoint.stationId === endpoints.b.stationId &&
            endpoint.pieceId === endpoints.b.pieceId),
      ),
    );

    if (linkAlreadyExists) {
      throw new Error('Each lineblock can only be linked to one other station lineblock.');
    }

    const linkId = randomUUID();
    const createdAt = nowIso();
    session.topology.lineblockLinks[linkId] = {
      id: linkId,
      sessionId,
      a: endpoints.a,
      b: endpoints.b,
      defaultFlow: normalizeLineblockDefaultFlow(endpoints.defaultFlow),
      createdAt,
    };
    session.runtime.lineblocks[linkId] = {
      arrivalAcknowledgementEligible: false,
      entryPassed: false,
      entryReleasePieceIds: [],
      trainId: null,
      updatedAt: createdAt,
    };
    session.updatedAt = createdAt;

    applyLineblockDefaultFlowToStations(
      session.topology.lineblockLinks[linkId].defaultFlow,
      stationA,
      endpoints.a.pieceId,
      stationB,
      endpoints.b.pieceId,
    );
    syncPremainAvailability(stationA);
    syncPremainAvailability(stationB);
    applyRuntimeStateWithTrainOccupations(stationA, session);
    applyRuntimeStateWithTrainOccupations(stationB, session);

    await saveSession(session, { skipRuntimeNotify: suppressRuntimeNotify });
    bumpRevision(stationA);
    bumpRevision(stationB);
    await saveStation(stationA, { skipRuntimeNotify: suppressRuntimeNotify });
    await saveStation(stationB, { skipRuntimeNotify: suppressRuntimeNotify });
    return session.topology.lineblockLinks[linkId];
  },

  async updateLineblockLinkDefaultFlow(
    sessionId: string,
    linkId: string,
    defaultFlow: SessionLineblockLink['defaultFlow'],
  ) {
    const rawSession = await sessionRepository.findById(sessionId);
    if (!rawSession) throw new Error('Session not found.');
    const session = ensureSessionRuntimeState(rawSession);
    const link = session.topology.lineblockLinks[linkId];
    if (!link) throw new Error('Lineblock link was not found.');
    if (session.runtime.lineblocks[linkId]?.trainId) {
      throw new Error('Cannot change a lineblock default while a train is using it.');
    }

    const stations = await stationRepository.listBySessionId(sessionId);
    const stationA = stations.find((station) => station.stationId === link.a.stationId);
    const stationB = stations.find((station) => station.stationId === link.b.stationId);
    if (!stationA || !stationB)
      throw new Error('Both stations for this lineblock link must exist.');

    ensureStationRuntimeState(stationA);
    ensureStationRuntimeState(stationB);
    const config = ahConfiguration(stationA.layout.pieces[link.a.pieceId]);
    if (config) {
      const state = ahState(session, link);
      if (
        !ahAllFree(state, config) ||
        state.locked.a ||
        state.locked.b ||
        state.callOn.a ||
        state.callOn.b ||
        state.stop.a ||
        state.stop.b ||
        [stationA, stationB].some((s) => Object.keys(s.runtime.activeTrainRoutes).length)
      )
        throw new Error('AH default direction cannot change while occupied, unknown or reserved.');
      if (config.variant === 'ah82a' && defaultFlow === 'neutral')
        throw new Error('AH-82A requires a direction.');
      state.sender =
        defaultFlow === 'a-receiving' ? 'b' : defaultFlow === 'b-receiving' ? 'a' : null;
      state.request = null;
    }
    link.defaultFlow = normalizeLineblockDefaultFlow(defaultFlow);
    session.updatedAt = nowIso();
    applyLineblockDefaultFlowToStations(
      link.defaultFlow,
      stationA,
      link.a.pieceId,
      stationB,
      link.b.pieceId,
    );
    syncPremainAvailability(stationA);
    syncPremainAvailability(stationB);
    applyRuntimeState(stationA);
    applyRuntimeState(stationB);
    bumpRevision(stationA);
    bumpRevision(stationB);
    await saveSession(session);
    await saveStation(stationA);
    await saveStation(stationB);
    return link;
  },

  async removeLineblockLink(sessionId: string, linkId: string) {
    const rawSession = await sessionRepository.findById(sessionId);
    if (!rawSession) throw new Error('Session not found.');
    const session = ensureSessionRuntimeState(rawSession);
    const link = session.topology.lineblockLinks[linkId];
    if (!link) throw new Error('Lineblock link was not found.');
    if (session.runtime.lineblocks[linkId]?.trainId) {
      throw new Error('Cannot remove a lineblock link while a train is using it.');
    }

    const stations = await stationRepository.listBySessionId(sessionId);
    const stationA = stations.find((station) => station.stationId === link.a.stationId);
    const stationB = stations.find((station) => station.stationId === link.b.stationId);
    const config = stationA && ahConfiguration(stationA.layout.pieces[link.a.pieceId]);
    if (config) {
      const state = ahState(session, link);
      if (
        !ahAllFree(state, config) ||
        state.locked.a ||
        state.locked.b ||
        state.callOn.a ||
        state.callOn.b ||
        [stationA, stationB].some(
          (station) => station && Object.keys(station.runtime.activeTrainRoutes).length,
        )
      )
        throw new Error('AH connection cannot be removed while occupied, unknown or reserved.');
    }
    if (stationA) {
      setLineblockVisualState(stationA, link.a.pieceId, 'default');
      syncPremainAvailability(stationA);
      applyRuntimeState(stationA);
      bumpRevision(stationA);
      await saveStation(stationA);
    }
    if (stationB) {
      setLineblockVisualState(stationB, link.b.pieceId, 'default');
      syncPremainAvailability(stationB);
      applyRuntimeState(stationB);
      bumpRevision(stationB);
      await saveStation(stationB);
    }

    delete session.topology.lineblockLinks[linkId];
    delete session.runtime.lineblocks[linkId];
    session.updatedAt = nowIso();
    await saveSession(session);
  },

  async renameStation(sessionId: string, stationId: string, nextStationId: string) {
    if (stationId === nextStationId) return this.getStation(sessionId, stationId);
    const rawSession = await sessionRepository.findById(sessionId);
    if (!rawSession) throw new Error('Session not found.');
    const session = ensureSessionRuntimeState(rawSession);
    if (Object.keys(session.runtime.trains).length > 0) {
      throw new Error('Stations can only be renamed when the session has no trains.');
    }
    const station = await stationRepository.findBySessionAndStationId(sessionId, stationId);
    if (!station) throw new Error('Station not found.');
    if (await stationRepository.findBySessionAndStationId(sessionId, nextStationId)) {
      throw new Error(`Station ${nextStationId} already exists.`);
    }

    station.stationId = nextStationId;
    Object.values(session.topology.lineblockLinks).forEach((link) => {
      if (link.a.stationId === stationId) link.a.stationId = nextStationId;
      if (link.b.stationId === stationId) link.b.stationId = nextStationId;
    });
    Object.values(session.runtime.physicalOccupations).forEach((occupation) => {
      if (occupation.stationId === stationId) occupation.stationId = nextStationId;
    });
    session.updatedAt = nowIso();
    await saveSession(session);
    await saveStation(station);
    return station;
  },

  async updateStationLayout(
    sessionId: string,
    stationId: string,
    layout: StationDocument['layout'],
    expectedRevision?: number,
  ) {
    return serializeSessionMutation(sessionId, async () => {
      const [rawSession, station] = await Promise.all([
        sessionRepository.findById(sessionId),
        stationRepository.findBySessionAndStationId(sessionId, stationId),
      ]);
      if (!rawSession) throw new Error('Session not found.');
      if (!station) throw new Error('Station not found.');
      if (expectedRevision !== undefined && station.revision !== expectedRevision) {
        throw new Error(
          'Station changed since loading. Export your draft and reopen the station before saving.',
        );
      }

      const session = ensureSessionRuntimeState(rawSession);
      if (Object.keys(session.runtime.trains).length > 0) {
        throw new Error('Station layouts can only be edited when the session has no trains.');
      }
      if (
        Object.values(session.runtime.physicalOccupations).some(
          (occupation) => occupation.stationId === stationId && occupation.occupied,
        )
      ) {
        throw new Error(
          'Station layouts can only be edited when they have no physical occupations.',
        );
      }
      if (
        Object.keys(station.runtime.pendingActions).length > 0 ||
        Object.keys(station.runtime.activeTrainRoutes).length > 0 ||
        station.runtime.routeSelection
      ) {
        throw new Error(
          'Cancel or complete active station actions and routes before editing its layout.',
        );
      }
      const nextLayout = serializeStationLayout(deserializeStationLayout(layout));
      for (const link of Object.values(session.topology.lineblockLinks)) {
        const endpoint =
          link.a.stationId === stationId ? link.a : link.b.stationId === stationId ? link.b : null;
        if (!endpoint) continue;
        const piece = nextLayout.pieces[endpoint.pieceId];
        const previousPiece = station.layout.pieces[endpoint.pieceId];
        if (!piece || !isLineblockPieceType(piece.type) || piece.type !== previousPiece?.type) {
          throw new Error(
            'Disconnect the affected lineblock before removing it or changing its type.',
          );
        }
        const previousAh = ahConfiguration(previousPiece);
        const nextAh = ahConfiguration(piece);
        if (
          previousAh?.variant !== nextAh?.variant ||
          previousAh?.arrangement !== nextAh?.arrangement
        )
          throw new Error(
            'Disconnect the AH link before changing its model or section arrangement.',
          );
        const ah = session.runtime.lineblocks[link.id]?.ah;
        if (
          previousAh &&
          ah &&
          (!ahAllFree(ah, previousAh) || ah.locked.a || ah.locked.b || ah.callOn.a || ah.callOn.b)
        )
          throw new Error(
            'Clear the AH sections and finish its movements before editing this layout.',
          );
        // Layout authoring must not reset consent at just one end of a live link.
        piece.state.groups.lineblock = { ...previousPiece.state.groups.lineblock };
      }

      station.layout = nextLayout;
      ensureStationRuntimeState(station);
      station.runtime.switchAlignments = {};
      station.runtime.activePrivolavaciaSignals = {};
      station.runtime.privolavaciaSelection = null;
      applyRuntimeState(station);
      bumpRevision(station);
      await saveStation(station);
      globalThis.__jopStationCatalogues?.delete(sessionId);
      return station;
    });
  },

  async removeStation(sessionId: string, stationId: string) {
    const rawSession = await sessionRepository.findById(sessionId);
    if (!rawSession) throw new Error('Session not found.');
    const session = ensureSessionRuntimeState(rawSession);
    if (Object.keys(session.runtime.trains).length > 0) {
      throw new Error('Stations can only be removed when the session has no trains.');
    }
    if (
      Object.values(session.runtime.physicalOccupations).some(
        (occupation) => occupation.stationId === stationId && occupation.occupied,
      )
    ) {
      throw new Error('Stations can only be removed when they have no physical occupations.');
    }
    const station = await stationRepository.findBySessionAndStationId(sessionId, stationId);
    if (!station) throw new Error('Station not found.');

    const stations = await stationRepository.listBySessionId(sessionId);
    const links = Object.values(session.topology.lineblockLinks).filter(
      (link) => link.a.stationId === stationId || link.b.stationId === stationId,
    );
    links.forEach((link) => {
      const remoteEndpoint = link.a.stationId === stationId ? link.b : link.a;
      const remoteStation = stations.find(
        (candidate) => candidate.stationId === remoteEndpoint.stationId,
      );
      if (remoteStation) {
        setLineblockVisualState(remoteStation, remoteEndpoint.pieceId, 'default');
        syncPremainAvailability(remoteStation);
        applyRuntimeState(remoteStation);
        bumpRevision(remoteStation);
      }
      delete session.topology.lineblockLinks[link.id];
      delete session.runtime.lineblocks[link.id];
    });
    Object.entries(session.runtime.physicalOccupations).forEach(([key, occupation]) => {
      if (occupation.stationId === stationId) delete session.runtime.physicalOccupations[key];
    });
    session.updatedAt = nowIso();
    await saveSession(session);
    await Promise.all(
      stations
        .filter((candidate) => candidate.stationId !== stationId)
        .filter((candidate) =>
          links.some(
            (link) =>
              link.a.stationId === candidate.stationId || link.b.stationId === candidate.stationId,
          ),
        )
        .map((candidate) => saveStation(candidate)),
    );
    await stationRepository.removeBySessionAndStationId(sessionId, stationId);
  },

  async submitLineblockAction(command: LineblockActionCommand) {
    return serializeSessionMutation(command.sessionId, async () => {
      const [localStation, rawSession] = await Promise.all([
        stationRepository.findBySessionAndStationId(command.sessionId, command.stationId),
        sessionRepository.findById(command.sessionId),
      ]);
      if (!localStation) {
        throw new Error('Station not found.');
      }

      ensureStationRuntimeState(localStation);

      const localPiece = localStation.layout.pieces[command.payload.pieceId];
      if (!localPiece || !isLineblockPieceType(localPiece.type)) {
        throw new Error(`Lineblock piece "${command.payload.pieceId}" was not found.`);
      }
      if (isAhLineblockPieceType(localPiece.type) && command.type === 'lineblock:mark-arrived') {
        throw new Error('AH acknowledgement is automatic after the inbound route completes.');
      }

      if (!rawSession) {
        throw new Error('Session not found.');
      }
      const session = ensureSessionRuntimeState(rawSession);

      const linked = getLinkedLineblock(localStation, session, command.payload.pieceId);
      if (!linked) {
        throw new Error('This lineblock is not linked to another station lineblock.');
      }

      const remoteStation = await stationRepository.findBySessionAndStationId(
        command.sessionId,
        linked.remote.stationId,
      );
      if (!remoteStation) {
        throw new Error('Linked remote station was not found.');
      }

      ensureStationRuntimeState(remoteStation);

      const remotePiece = remoteStation.layout.pieces[linked.remote.pieceId];
      if (!remotePiece || !isLineblockPieceType(remotePiece.type)) {
        throw new Error('Linked remote lineblock was not found.');
      }

      const localState = getLineblockVisualState(localStation, command.payload.pieceId);
      const remoteState = getLineblockVisualState(remoteStation, linked.remote.pieceId);
      const ahVariant = ahConfiguration(localPiece)?.variant ?? null;
      if (ahVariant !== (ahConfiguration(remotePiece)?.variant ?? null)) {
        throw new Error('Both endpoints of an AH link must use the same AH variant.');
      }

      if (command.type === 'lineblock:emergency-reset') {
        if (ahVariant) throw new Error('Use the existing AH block-condition recovery control.');
        await gsmRRepository.resetLineblockTransits(command.sessionId, linked.link.id);
        for (const train of Object.values(session.runtime.trains)) {
          if (train.lineblockTransit?.linkId !== linked.link.id) continue;
          train.lineblockTransit = null;
          if (train.movement) train.movement.lineblockTransit = null;
        }
        delete session.runtime.blockTrains?.[linked.link.id];
        session.runtime.lineblocks[linked.link.id] = {
          arrivalAcknowledgementEligible: false,
          entryPassed: false,
          entryReleasePieceIds: [],
          trainId: null,
          updatedAt: nowIso(),
          resetAt: nowIso(),
        };
        setLineblockVisualState(localStation, command.payload.pieceId, 'default');
        setLineblockVisualState(remoteStation, linked.remote.pieceId, 'default');
        // Consume an existing audible request without creating a fresh bell token.
        delete localStation.runtime.approachBellTokens?.[command.payload.pieceId + ':odhlaska'];
        delete remoteStation.runtime.approachBellTokens?.[linked.remote.pieceId + ':odhlaska'];
        await stationActionLogRepository.create({
          _id: command.commandId,
          actionId: command.commandId,
          sessionId: command.sessionId,
          stationId: command.stationId,
          type: command.type,
          status: 'completed',
          issuedAt: command.issuedAt,
          startedAt: nowIso(),
          finishedAt: nowIso(),
          payload: { ...command.payload, actor: command.actor, linkId: linked.link.id },
        });
        session.updatedAt = nowIso();
        await sessionRepository.save(session);
        return saveLinkedLineblockStations(session, localStation, remoteStation);
      } else if (
        command.type === 'lineblock:mark-arrived' &&
        session.interpreter.kind === 'roblox' &&
        !session.runtime.lineblocks[linked.link.id]?.trainId &&
        !ahVariant
      ) {
        if (
          session.runtime.blockClearances?.some((clearance) => clearance.id === command.commandId)
        )
          return { localStation, remoteStation };
        validateLineblockActionStates(command.type, localState, remoteState);
        const vehicles = await gsmRRepository.listLineblockTransits(
          command.sessionId,
          linked.link.id,
        );
        const arrived = vehicles
          .filter(
            (vehicle) =>
              vehicle.lineblockTransit?.arrived &&
              vehicle.lineblockTransit.clearedAt &&
              vehicle.lineblockTransit.toStation === localStation.stationId &&
              vehicle.lineblockTransit.receivingPieceId === command.payload.pieceId,
          )
          .sort((a, b) =>
            a.lineblockTransit!.enteredAt.localeCompare(b.lineblockTransit!.enteredAt),
          );
        const vehicle = arrived[0];
        if (!vehicle || !session.runtime.lineblocks[linked.link.id]?.arrivalAcknowledgementEligible)
          throw new Error(
            'Odhláška je dostupná po zistení príchodu a uvoľnení celej prichádzajúcej trate. Chýbajúcu detekciu overte v obnove.',
          );
        const pending = vehicle.lineblockTransit!;
        if (
          !detectedLineClearance(
            localStation,
            session,
            command.payload.pieceId,
            pending.enteredAt,
          ) ||
          !detectedLineClearance(remoteStation, session, linked.remote.pieceId, pending.enteredAt)
        )
          throw new Error(
            'Prichádzajúca trať nie je preukázateľne voľná. Overte obsadenie a detekciu.',
          );
        const clock = await sessionClockSnapshot(session._id);
        session.runtime.blockClearances = [
          ...(session.runtime.blockClearances || []),
          {
            trainNumber: pending.trainNumber,
            timetableId: pending.timetableId,
            fromStation: pending.fromStation,
            toStation: pending.toStation,
            enteredAt: pending.enteredAt,
            id: command.commandId,
            linkId: pending.linkId,
            method: 'rpb' as const,
            at: nowIso(),
            date: clock.date,
            time: clock.time.slice(0, 5),
          },
        ].slice(-512);
        await gsmRRepository.clearLineblockTransit(vehicle);
        const remaining = vehicles.filter((candidate) => candidate._id !== vehicle._id);
        const occupied = [
          isLineblockAdjacentSectionOccupied(localStation, session, command.payload.pieceId),
          isLineblockAdjacentSectionOccupied(remoteStation, session, linked.remote.pieceId),
        ];
        const next = arrived[1]?.lineblockTransit;
        const free = remaining.length === 0 && occupied.every((value) => value === false);
        setLineblockVisualState(
          localStation,
          command.payload.pieceId,
          next ? 'receivingAwaitingConfirmation' : free ? 'receivingFree' : 'receiving',
        );
        setLineblockVisualState(
          remoteStation,
          linked.remote.pieceId,
          free ? 'sendingFree' : 'sending',
        );
        session.runtime.lineblocks[linked.link.id] = {
          arrivalAcknowledgementEligible: !!next,
          // Retain acknowledged arrival evidence while its rear clears the line.
          entryPassed: !free,
          entryReleasePieceIds: [],
          trainId: null,
          updatedAt: nowIso(),
          resetAt: session.runtime.lineblocks[linked.link.id]?.resetAt,
          departureSection: free
            ? undefined
            : session.runtime.lineblocks[linked.link.id]?.departureSection,
        };
        if (next)
          localStation.runtime.approachBellTokens = {
            ...localStation.runtime.approachBellTokens,
            [command.payload.pieceId + ':odhlaska']: next.id,
          };
        session.updatedAt = nowIso();
        await sessionRepository.save(session);
        return saveLinkedLineblockStations(session, localStation, remoteStation);
      }
      if (ahVariant && command.type.startsWith('ah:')) {
        const config = ahConfiguration(localStation.layout.pieces[command.payload.pieceId])!;
        const remoteConfig = ahConfiguration(remotePiece);
        if (
          !remoteConfig ||
          remoteConfig.variant !== config.variant ||
          remoteConfig.arrangement !== config.arrangement
        )
          throw new Error('AH endpoint configurations do not match.');
        const side = linked.link.a.stationId === localStation.stationId ? 'a' : 'b';
        const state = ahState(session, linked.link);
        if (state.appliedCommands.includes(command.commandId))
          return { localStation, remoteStation };
        const routeLocked = [localStation, remoteStation].some((s) =>
          Object.values(s.runtime.activeTrainRoutes).some((route) =>
            [linked.link.a.pieceId, linked.link.b.pieceId].some(
              (id) =>
                !!s.runtime.lineblockPremainLinks[id] &&
                getOutboundRoutePremainPieceId(s, route) ===
                  s.runtime.lineblockPremainLinks[id].premainSignalPieceId,
            ),
          ),
        );
        operateAh(state, config, side, command.type as AhCommand, routeLocked);
        releaseAhSections(localStation, session);
        releaseAhSections(remoteStation, session);
        state.appliedCommands = [...state.appliedCommands, command.commandId].slice(-64);
        if (command.type === 'ah:acknowledge-bell')
          delete localStation.runtime.approachBellTokens?.[command.payload.pieceId];
        applyRuntimeStateWithTrainOccupations(localStation, session);
        applyRuntimeStateWithTrainOccupations(remoteStation, session);
        bumpRevision(localStation);
        bumpRevision(remoteStation);
        await stationActionLogRepository.create(
          toActionLog(localStation, {
            id: command.commandId,
            type: command.type,
            status: 'completed',
            sessionId: command.sessionId,
            stationId: command.stationId,
            issuedAt: command.issuedAt,
            startedAt: nowIso(),
            dueAt: null,
            finishedAt: nowIso(),
            payload: { ...command.payload, actor: command.actor },
          }),
        );
        await sessionRepository.save(session);
        await saveStation(remoteStation, { skipRuntimeNotify: true });
        await saveStation(localStation);
        return { localStation, remoteStation };
      }

      if (ahVariant) {
        throw new Error('Automatic lineblocks must be operated with an AH command.');
      }
      if (command.type.startsWith('ah:')) {
        throw new Error('AH controls are only available on automatic lineblocks.');
      }
      validateLineblockActionStates(command.type, localState, remoteState);
      if (
        command.type === 'lineblock:mark-arrived' &&
        !session.runtime.lineblocks[linked.link.id]?.arrivalAcknowledgementEligible
      ) {
        throw new Error(
          'Odhlaska is only allowed after the front of the train has passed the entrance signal.',
        );
      }

      applyLineblockActionStates(
        command.type,
        localStation,
        command.payload.pieceId,
        remoteStation,
        linked.remote.pieceId,
      );

      if (command.type === 'lineblock:mark-arrived') {
        const localOccupied = isLineblockAdjacentSectionOccupied(
          localStation,
          session,
          command.payload.pieceId,
        );
        const remoteOccupied = isLineblockAdjacentSectionOccupied(
          remoteStation,
          session,
          linked.remote.pieceId,
        );
        if (localOccupied === null || remoteOccupied === null) {
          throw new Error(
            'The interstation section cannot be determined. Check both lineblock and premain links.',
          );
        }
        if (localOccupied || remoteOccupied) {
          setLineblockVisualState(localStation, command.payload.pieceId, 'receiving');
          setLineblockVisualState(remoteStation, linked.remote.pieceId, 'sending');
        }
      }

      syncPremainAvailability(localStation);
      syncPremainAvailability(remoteStation);
      applyRuntimeState(localStation);
      applyRuntimeState(remoteStation);
      applySessionTrainOccupations(localStation, session);
      applySessionTrainOccupations(remoteStation, session);
      if (command.type === 'lineblock:mark-arrived') {
        if (
          getLineblockVisualState(localStation, command.payload.pieceId) === 'receivingFree' &&
          getLineblockVisualState(remoteStation, linked.remote.pieceId) === 'sendingFree'
        ) {
          const mock = session.runtime.lineblocks[linked.link.id]?.trainId;
          await recordBlockClearance(
            session,
            linked.link.id,
            'rpb',
            mock ? session.runtime.trains[mock] : undefined,
          );
        }
        const trainId = session.runtime.lineblocks[linked.link.id]?.trainId;
        if (trainId && session.runtime.trains[trainId]) {
          session.runtime.trains[trainId].lineblockTransit = null;
          session.runtime.trains[trainId].updatedAt = nowIso();
        }
        session.runtime.lineblocks[linked.link.id] = {
          arrivalAcknowledgementEligible: false,
          entryPassed: false,
          entryReleasePieceIds: [],
          trainId: null,
          updatedAt: nowIso(),
        };
        session.updatedAt = nowIso();
        await sessionRepository.save(session);
      }
      return saveLinkedLineblockStations(session, localStation, remoteStation);
    });
  },

  async submitSwitchSetPosition(command: SwitchSetPositionCommand) {
    return serializeSessionMutation(command.sessionId, async () => {
      const [station, rawSession] = await Promise.all([
        stationRepository.findBySessionAndStationId(command.sessionId, command.stationId),
        sessionRepository.findById(command.sessionId),
      ]);
      if (!station || !rawSession) {
        throw new Error('Station not found.');
      }
      const session = ensureSessionRuntimeState(rawSession);
      ensureStationRuntimeState(station);

      const button = station.layout.pieces[command.payload.pieceId];
      const control = getConnectedSwitchControl(station.layout, command.payload.pieceId);
      if (!button || button.type !== 'switchButton' || !control) {
        throw new Error('The selected switch button is not connected to a switch.');
      }

      const currentState = button.state.groups.switch?.state ?? 'default';
      const neutral = currentState === 'default' || currentState === 'middleSet';
      const releasing = command.payload.position === 'middleSet';
      if (releasing) {
        if (currentState !== 'leftSet' && currentState !== 'rightSet') {
          throw new Error('Only a fixed switch button can be returned to neutral.');
        }
      } else if (!neutral) {
        throw new Error('Return the switch button to neutral before setting the other position.');
      }

      assertSwitchControlAvailable(station, session, control);

      const action = createPendingAction(command);

      if (releasing) {
        button.state.groups.switch = {
          state: 'default',
          variant: 'normal',
        };
        action.status = 'completed';
        action.startedAt = nowIso();
        action.dueAt = null;
        action.finishedAt = nowIso();
        action.result = {
          pieceId: command.payload.pieceId,
          switchPieceId: control.switchPieceId,
          controlSlot: control.slot,
          position: 'middleSet',
          retainedTraversableState:
            station.runtime.switchAlignments[control.switchPieceId]?.traversableState ?? null,
        };
        applyRuntimeState(station);
        applySessionTrainOccupations(station, session);
        bumpRevision(station);
        printDebugBlock(
          'web-debug',
          `${station.sessionId}/${station.stationId} accepted ${action.type}`,
          () => buildActionDebugLines(station, action),
        );
        await stationActionLogRepository.create(toActionLog(station, action));
        await saveStation(station);
        return action;
      }

      const switchPiece = station.layout.pieces[control.switchPieceId];
      const currentAlignment = station.runtime.switchAlignments[control.switchPieceId];
      const requestedMotorPosition: SwitchMotorPosition =
        command.payload.position === 'leftSet' ? 'left' : 'right';
      const currentMotorPosition =
        currentAlignment?.motorPositions[control.slot] ??
        (switchPiece ? getDefaultSwitchMotorPositions(switchPiece.type)[control.slot] : undefined);

      if (switchPiece && currentMotorPosition === requestedMotorPosition) {
        button.state.groups.switch = {
          state: command.payload.position,
          variant: 'normal',
        };
        const traversableState =
          currentAlignment?.traversableState ??
          getTraversableStateForMotorPositions(
            switchPiece.type,
            currentAlignment?.motorPositions ?? getDefaultSwitchMotorPositions(switchPiece.type),
          ) ??
          'disconnected';

        action.status = 'completed';
        action.startedAt = nowIso();
        action.dueAt = null;
        action.finishedAt = nowIso();
        action.result = {
          pieceId: command.payload.pieceId,
          switchPieceId: control.switchPieceId,
          controlSlot: control.slot,
          position: command.payload.position,
          traversableState,
        };
        applyRuntimeState(station);
        applySessionTrainOccupations(station, session);
        bumpRevision(station);
        printDebugBlock(
          'web-debug',
          `${station.sessionId}/${station.stationId} accepted ${action.type}`,
          () => buildActionDebugLines(station, action),
        );
        await stationActionLogRepository.create(toActionLog(station, action));
        await saveStation(station);
        return action;
      }

      action.status = 'running';
      action.startedAt = nowIso();
      station.runtime.pendingActions[action.id] = action;
      applyRuntimeState(station);
      applySessionTrainOccupations(station, session);
      bumpRevision(station);
      printDebugBlock(
        'web-debug',
        `${station.sessionId}/${station.stationId} accepted ${action.type}`,
        () => buildActionDebugLines(station, action),
      );
      await saveStation(station);

      scheduleSwitchAction(station, action);

      return action;
    });
  },

  async cancelRouteSuffix(command: RouteInteractCommand) {
    return serializeSessionMutation(command.sessionId, async () => {
      const [station, rawSession] = await Promise.all([
        stationRepository.findBySessionAndStationId(command.sessionId, command.stationId),
        sessionRepository.findById(command.sessionId),
      ]);
      if (!station || !rawSession) throw new Error('Station not found.');
      const session = ensureSessionRuntimeState(rawSession);
      ensureStationRuntimeState(station);
      applySessionTrainOccupations(station, session);
      if (command.payload.button !== 'right' || !command.payload.emergencyCancel)
        throw new Error('Partial route cancellation requires emergency confirmation.');
      const route = station.runtime.activeTrainRoutes[command.payload.partialCancelRouteId!];
      if (!route) throw new Error('The selected route no longer exists.');
      if (
        station.runtime.routeSelection ||
        Object.values(station.runtime.pendingActions).some((action) =>
          action.type.startsWith('route:'),
        )
      ) {
        throw new Error('Finish the current route operation before partial cancellation.');
      }
      const shortened = truncateReservedRoute(
        station,
        route,
        command.payload.pieceId,
        getOccupiedPieceIdsForStation(session, station.stationId),
      );
      // Confirm this exact prefix is a legal route to the white button, rather than
      // accepting an adjacent button or a traversal on the other crossover branch.
      if (!isInteriorShuntRouteTarget(station, route, command.payload.pieceId, tiles)) {
        throw new Error('This shunt button cannot terminate the existing route prefix.');
      }
      const removedSignals = route.signalPieceIds.filter(
        (id) => !shortened.signalPieceIds.includes(id),
      );
      const remote = await setOutboundRouteLineblockStates(
        session,
        station,
        null,
        removedSignals,
        route.routeClass,
        { local: 'sendingFree', remote: 'receivingFree' },
      );
      station.runtime.activeTrainRoutes[route.id] = shortened;
      applyRuntimeStateWithTrainOccupations(station, session);
      bumpRevision(station);
      await saveStation(station);
      if (remote) {
        applyRuntimeStateWithTrainOccupations(remote, session);
        bumpRevision(remote);
        await saveStation(remote);
      }
      await stationActionLogRepository.create({
        _id: command.commandId,
        sessionId: command.sessionId,
        stationId: command.stationId,
        actionId: command.commandId,
        type: route.routeType === 'shunt' ? 'route:cancel-shunt' : 'route:cancel-normal',
        status: 'completed',
        issuedAt: command.issuedAt,
        startedAt: nowIso(),
        finishedAt: nowIso(),
        payload: { routeId: route.id, cancelledFromPieceId: command.payload.pieceId },
        result: { retainedPathLength: shortened.path.length },
      });
      return { kind: 'suffix-cancelled' as const, station };
    });
  },

  async submitRouteInteract(command: RouteInteractCommand) {
    if (command.payload.partialCancelRouteId) return this.cancelRouteSuffix(command);
    if (command.payload.emergencyCancel && command.payload.button === 'right') {
      const station = await stationRepository.findBySessionAndStationId(
        command.sessionId,
        command.stationId,
      );
      if (!station) throw new Error('Station not found.');
      const routeType = station.runtime.routeSelection?.routeType ?? command.payload.control;
      const pendingCancellation = Object.values(station.runtime.pendingActions).find(
        (action) =>
          action.type === (routeType === 'shunt' ? 'route:cancel-shunt' : 'route:cancel-normal') &&
          action.payload.sourcePieceId === command.payload.pieceId &&
          action.payload.routeType === routeType,
      );
      if (!pendingCancellation)
        throw new Error('No pending route cancellation starts from the selected endpoint.');
      await completeRouteAction(pendingCancellation.id, command.sessionId, command.stationId);
      return {
        kind: 'cancel-completed' as const,
        station: await this.getStation(command.sessionId, command.stationId),
      };
    }
    return serializeSessionMutation(command.sessionId, async () => {
      const [station, rawSession] = await Promise.all([
        stationRepository.findBySessionAndStationId(command.sessionId, command.stationId),
        sessionRepository.findById(command.sessionId),
      ]);
      if (!station || !rawSession) {
        throw new Error('Station not found.');
      }

      const session = ensureSessionRuntimeState(rawSession);
      ensureStationRuntimeState(station);
      applySessionTrainOccupations(station, session);

      const piece = station.layout.pieces[command.payload.pieceId];
      if (!piece) {
        throw new Error('Selected route endpoint was not found.');
      }

      delete station.runtime.lastRouteBuildFailure;
      const duplicateBuild = station.runtime.pendingActions[command.commandId];
      if (duplicateBuild?.type.startsWith('route:build-')) {
        return { kind: 'build-queued' as const, action: duplicateBuild, station };
      }
      const mode = command.payload.button === 'right' ? 'cancel' : 'build';
      const selectedRoute = station.runtime.routeSelection;
      if (
        command.payload.expectedSelectionId &&
        selectedRoute?.commandId !== command.payload.expectedSelectionId
      ) {
        throw new Error('The route selection changed. Select the route again.');
      }
      const routeType = selectedRoute?.routeType ?? command.payload.control;
      const shuntEndpointTypes = new Set([
        'departureButton',
        'shuntButton',
        'shuntButtonNoOcp',
        'shuntSignalButtonBuffer',
      ]);
      const canStartNormalRoute =
        piece.type === 'premainSignal' ||
        piece.type === 'premainSignalNoOcp' ||
        piece.type === 'departureButton' ||
        isTrainRouteButton(piece);
      const canStartShuntRoute = shuntEndpointTypes.has(piece.type) && !isTrainRouteButton(piece);

      if (
        !station.runtime.routeSelection &&
        ((routeType === 'normal' && !canStartNormalRoute) ||
          (routeType === 'shunt' && !canStartShuntRoute))
      ) {
        throw new Error(
          routeType === 'normal'
            ? 'Start a normal route from a premain signal or platform departure control.'
            : 'Start a shunting route from a shunt control.',
        );
      }

      if (
        Object.values(station.runtime.pendingActions).some(
          (action) =>
            action.type.startsWith('route:build-') &&
            [action.payload.sourcePieceId, action.payload.targetPieceId].includes(
              command.payload.pieceId,
            ),
        )
      ) {
        throw new Error('PoÄŤkajte na potvrdenie predchĂˇdzajĂşceho povelu.');
      }

      const sourcePieceType = piece.type as RuntimeRouteSelection['sourcePieceType'];

      if (!station.runtime.routeSelection && mode === 'cancel') {
        const activeRoute = getActiveRouteFromSource(station, command.payload.pieceId, routeType);
        if (!activeRoute) {
          throw new Error('No active route starts from the selected endpoint.');
        }
        const occupiedPieceIds = getOccupiedPieceIdsForStation(session, station.stationId);
        const cancelDelay = getRouteCancelDelay(station, activeRoute, occupiedPieceIds);

        const action: PendingAction = {
          id: command.commandId,
          type: routeType === 'shunt' ? 'route:cancel-shunt' : 'route:cancel-normal',
          status: 'queued',
          sessionId: command.sessionId,
          stationId: command.stationId,
          issuedAt: command.issuedAt,
          startedAt: null,
          dueAt: new Date(Date.now() + cancelDelay.durationMs).toISOString(),
          finishedAt: null,
          payload: {
            routeType,
            routeId: activeRoute.id,
            sourcePieceId: activeRoute.sourcePieceId,
            targetPieceId: activeRoute.targetPieceId,
            sourceControl: activeRoute.sourceControl,
            targetControl: activeRoute.targetControl,
            routeClass: activeRoute.routeClass,
            cancelDelayLabel: cancelDelay.label,
          },
        };

        station.runtime.pendingActions[action.id] = action;
        applyRuntimeStateWithTrainOccupations(station, session);
        bumpRevision(station);
        printDebugBlock(
          'web-debug',
          `${station.sessionId}/${station.stationId} accepted ${action.type}`,
          () => buildActionDebugLines(station, action),
        );
        await saveStation(station);

        scheduleRouteAction(station, action);

        return { kind: 'cancel-queued' as const, action, station };
      }

      if (!station.runtime.routeSelection) {
        station.runtime.routeSelection = {
          mode,
          routeType,
          sourcePieceId: command.payload.pieceId,
          sourcePieceType,
          sourceControl: command.payload.control,
          selectedAt: command.issuedAt,
          commandId: command.commandId,
        };
        applyRuntimeStateWithTrainOccupations(station, session);
        bumpRevision(station);
        await saveStation(station);
        return { kind: 'selection-started' as const, station };
      }

      const selection = station.runtime.routeSelection;
      if (selection.mode !== mode || selection.routeType !== routeType) {
        throw new Error('Finish the current route selection before starting a different action.');
      }

      if (selection.sourcePieceId === command.payload.pieceId) {
        station.runtime.routeSelection = null;
        applyRuntimeStateWithTrainOccupations(station, session);
        bumpRevision(station);
        await saveStation(station);
        return { kind: 'selection-cleared' as const, station };
      }

      const targetPieceType = piece.type as string;
      const validPair =
        selection.routeType === 'shunt'
          ? shuntEndpointTypes.has(targetPieceType) && !isTrainRouteButton(piece)
          : ((selection.sourcePieceType === 'premainSignal' ||
              selection.sourcePieceType === 'premainSignalNoOcp') &&
              (targetPieceType === 'departureButton' ||
                targetPieceType === 'shuntButton' ||
                targetPieceType === 'shuntButtonNoOcp')) ||
            ((selection.sourcePieceType === 'departureButton' ||
              isTrainRouteButton(station.layout.pieces[selection.sourcePieceId])) &&
              (targetPieceType === 'shuntButton' ||
                targetPieceType === 'shuntButtonNoOcp' ||
                targetPieceType === 'premainSignal' ||
                targetPieceType === 'premainSignalNoOcp'));
      if (!validPair) {
        throw new Error(
          selection.routeType === 'shunt'
            ? 'Shunting routes must end at a shunt-capable route control.'
            : 'Normal routes must run from a premain signal to a platform departure or shunt control, or from a platform departure control to a shunt button.',
        );
      }

      if (mode === 'build') {
        const action: PendingAction = {
          id: command.commandId,
          type: selection.routeType === 'shunt' ? 'route:build-shunt' : 'route:build-normal',
          status: 'queued',
          sessionId: command.sessionId,
          stationId: command.stationId,
          issuedAt: command.issuedAt,
          startedAt: null,
          dueAt: new Date(Date.now() + ROUTE_BUILD_DELAY_MS).toISOString(),
          finishedAt: null,
          payload: {
            routeType: selection.routeType,
            sourcePieceId: selection.sourcePieceId,
            targetPieceId: command.payload.pieceId,
            sourceControl: selection.sourceControl,
            targetControl: command.payload.control,
            preparing: true,
          },
        };

        station.runtime.routeSelection = null;
        station.runtime.pendingActions[action.id] = action;
        applyRuntimeStateWithTrainOccupations(station, session);
        bumpRevision(station);
        printDebugBlock(
          'web-debug',
          `${station.sessionId}/${station.stationId} accepted ${action.type}`,
          () => buildActionDebugLines(station, action),
        );
        await saveStation(station);
        scheduleRouteAction(station, action);

        return { kind: 'build-queued' as const, action, station };
      }

      const activeRoute = getActiveRouteFromSource(
        station,
        selection.sourcePieceId,
        selection.routeType,
        command.payload.pieceId,
      );
      if (!activeRoute) {
        throw new Error('No active route exists for the selected endpoints.');
      }
      const occupiedPieceIds = getOccupiedPieceIdsForStation(session, station.stationId);
      const cancelDelay = getRouteCancelDelay(station, activeRoute, occupiedPieceIds);

      const action: PendingAction = {
        id: command.commandId,
        type: selection.routeType === 'shunt' ? 'route:cancel-shunt' : 'route:cancel-normal',
        status: 'queued',
        sessionId: command.sessionId,
        stationId: command.stationId,
        issuedAt: command.issuedAt,
        startedAt: null,
        dueAt: new Date(Date.now() + cancelDelay.durationMs).toISOString(),
        finishedAt: null,
        payload: {
          routeType: selection.routeType,
          routeId: activeRoute.id,
          sourcePieceId: selection.sourcePieceId,
          targetPieceId: command.payload.pieceId,
          sourceControl: activeRoute.sourceControl ?? selection.sourceControl,
          targetControl: activeRoute.targetControl ?? command.payload.control,
          routeClass: activeRoute.routeClass,
          cancelDelayLabel: cancelDelay.label,
        },
      };

      station.runtime.routeSelection = null;
      station.runtime.pendingActions[action.id] = action;
      applyRuntimeStateWithTrainOccupations(station, session);
      bumpRevision(station);
      printDebugBlock(
        'web-debug',
        `${station.sessionId}/${station.stationId} accepted ${action.type}`,
        () => buildActionDebugLines(station, action),
      );
      await saveStation(station);

      scheduleRouteAction(station, action);

      return { kind: 'cancel-queued' as const, action, station };
    });
  },

  async submitPrivolavaciaInteract(command: PrivolavaciaInteractCommand) {
    const [station, rawSession] = await Promise.all([
      stationRepository.findBySessionAndStationId(command.sessionId, command.stationId),
      sessionRepository.findById(command.sessionId),
    ]);
    if (!station || !rawSession) {
      throw new Error('Station not found.');
    }

    const session = ensureSessionRuntimeState(rawSession);
    ensureStationRuntimeState(station);
    applySessionTrainOccupations(station, session);

    const piece = station.layout.pieces[command.payload.pieceId];
    if (!piece) {
      throw new Error('Selected PN control was not found.');
    }

    const controlledSignalPieceId = getPrivolavaciaSignalPieceIdForControl(
      station,
      command.payload.pieceId,
    );

    if (command.payload.button === 'right') {
      if (!controlledSignalPieceId) {
        throw new Error('PN can only be cancelled from the matching route control.');
      }
      if (!station.runtime.activePrivolavaciaSignals[controlledSignalPieceId]) {
        throw new Error('The selected control does not currently have PN active.');
      }

      cancelPrivolavaciaSignal(station, controlledSignalPieceId);
      station.runtime.privolavaciaSelection = null;
      applyRuntimeStateWithTrainOccupations(station, session);
      bumpRevision(station);
      await saveStation(station);
      return { kind: 'cancelled' as const };
    }

    if (isPrivolavaciaCounterPieceType(piece.type)) {
      const linkedSignalIds = getPrivolavaciaLinkedSignals(station, command.payload.pieceId);
      if (linkedSignalIds.length === 0) {
        throw new Error('The selected PN counter is not linked to any entry or departure signal.');
      }

      if (linkedSignalIds.length === 1) {
        activatePrivolavaciaSignal(
          station,
          command.payload.pieceId,
          linkedSignalIds[0],
          command.issuedAt,
        );
        station.runtime.privolavaciaSelection = null;
        applyRuntimeStateWithTrainOccupations(station, session);
        bumpRevision(station);
        await saveStation(station);
        return { kind: 'activated' as const, signalPieceId: linkedSignalIds[0] };
      }

      station.runtime.privolavaciaSelection = {
        sealedCounterPieceId: command.payload.pieceId,
        selectedAt: command.issuedAt,
      };
      applyRuntimeStateWithTrainOccupations(station, session);
      bumpRevision(station);
      await saveStation(station);
      return { kind: 'selection-started' as const };
    }

    const selection = station.runtime.privolavaciaSelection;
    if (!selection) {
      throw new Error('Select a grouped PN counter first, then use the matching route control.');
    }

    if (command.payload.button !== 'left') {
      throw new Error('Grouped PN activation uses the left-click route control.');
    }

    if (!controlledSignalPieceId) {
      throw new Error('PN can only be activated from the matching route control.');
    }

    activatePrivolavaciaSignal(
      station,
      selection.sealedCounterPieceId,
      controlledSignalPieceId,
      command.issuedAt,
    );
    station.runtime.privolavaciaSelection = null;
    applyRuntimeStateWithTrainOccupations(station, session);
    bumpRevision(station);
    await saveStation(station);
    return { kind: 'activated' as const, signalPieceId: controlledSignalPieceId };
  },

  async resetReservations(command: ResetReservationsCommand) {
    return serializeSessionMutation(command.sessionId, async () => {
      const [station, rawSession] = await Promise.all([
        stationRepository.findBySessionAndStationId(command.sessionId, command.stationId),
        sessionRepository.findById(command.sessionId),
      ]);
      if (!station || !rawSession) {
        throw new Error('Station not found.');
      }

      const session = ensureSessionRuntimeState(rawSession);
      ensureStationRuntimeState(station);

      station.runtime.activeTrainRoutes = {};
      station.runtime.routeSelection = null;
      Object.entries(station.runtime.pendingActions).forEach(([actionId, action]) => {
        if (action.type.startsWith('route:')) {
          delete station.runtime.pendingActions[actionId];
        }
      });

      // Physical sensors remain authoritative: this recovery action clears only
      // route reservations, then projects any actual train occupancy back on top.
      applyRuntimeStateWithTrainOccupations(station, session);
      bumpRevision(station);
      await saveStation(station);
      return station;
    });
  },

  async applyMockInboundSwitchPosition(command: SwitchSetPositionCommand) {
    const [station, rawSession] = await Promise.all([
      stationRepository.findBySessionAndStationId(command.sessionId, command.stationId),
      sessionRepository.findById(command.sessionId),
    ]);
    if (!station || !rawSession) {
      throw new Error('Station not found.');
    }
    const session = ensureSessionRuntimeState(rawSession);
    ensureStationRuntimeState(station);

    const layout = deserializeStationLayout(station.layout);
    const button = layout.pieces[command.payload.pieceId];
    const control = getConnectedSwitchControl(layout, command.payload.pieceId);
    const switchPiece = control ? layout.pieces[control.switchPieceId] : null;

    if (!button || button.type !== 'switchButton' || !control || !switchPiece) {
      throw new Error('Switch button is not connected to a switch.');
    }

    button.state.groups.switch = {
      state: command.payload.position === 'middleSet' ? 'default' : command.payload.position,
      variant: 'normal',
    };

    if (command.payload.position !== 'middleSet') {
      const currentAlignment = station.runtime.switchAlignments[control.switchPieceId];
      const motorPositions = {
        ...getDefaultSwitchMotorPositions(switchPiece.type),
        ...(currentAlignment?.motorPositions ?? {}),
        [control.slot]: command.payload.position === 'leftSet' ? 'left' : 'right',
      } as const;
      station.runtime.switchAlignments[control.switchPieceId] = {
        traversableState:
          getTraversableStateForMotorPositions(switchPiece.type, motorPositions) ?? 'disconnected',
        motorPositions,
        updatedAt: nowIso(),
      };
    }

    station.layout = serializeStationLayout(layout);
    applyRuntimeState(station);
    applySessionTrainOccupations(station, session);
    bumpRevision(station);
    await saveStation(station);
    return station;
  },
};
