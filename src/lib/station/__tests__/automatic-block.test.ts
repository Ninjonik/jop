import { stateGroups, tiles } from '@/app/data/tiles';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  ahAllFree,
  ahConfiguration,
  ahConfigurationSchema,
  ahState,
  canAhDepart,
  observeAhSection,
  operateAh,
  projectAh,
  releaseAhSection,
  reserveAhDeparture,
  type AhConfiguration,
  type AhRuntime,
} from '../automatic-block';
import { sessionDocumentSchema, stationDocumentSchema } from '../domain';
import {
  buildPlacementVariants,
  createInitialStationLayout,
  getAhPanelOrientation,
  placePieceAt,
} from '../layout';
import { resolveComponentStyles } from '../tile-state';
const config: AhConfiguration = { variant: 'ah83', arrangement: 'split', combinedDistant: false };
const initial = (sender: 'a' | 'b' | null = null): AhRuntime => ({
  sender,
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
let clock = Date.now();
const observe = (
  s: AhRuntime,
  side: 'a' | 'b',
  role: 'whole' | 'near' | 'far',
  occupied: boolean,
  source: string = role,
  unknown = false,
) => observeAhSection(s, side, role, source, occupied, unknown, new Date(++clock).toISOString());
const free = (s: AhRuntime) => {
  observe(s, 'a', 'near', false);
  observe(s, 'b', 'near', false);
};
test('AH-83 neutral, grant, return to neutral; unknown blocks consent', () => {
  const s = initial();
  assert.throws(() => operateAh(s, config, 'b', 'ah:grant-consent', false));
  free(s);
  operateAh(s, config, 'b', 'ah:grant-consent', false);
  assert.equal(s.sender, 'a');
  operateAh(s, config, 'a', 'ah:request-consent', false);
  assert.equal(s.sender, null);
  assert.equal(s.request, null);
  operateAh(s, config, 'a', 'ah:grant-consent', false);
  assert.equal(s.sender, 'b');
  assert.throws(() => operateAh(s, config, 'b', 'ah:cancel-consent', false));
  operateAh(s, config, 'a', 'ah:cancel-consent', false);
  assert.equal(s.sender, null);
});
test('AH-82A request/cancel/grant retains the previous sender until grant', () => {
  const s = initial('a');
  free(s);
  const c = { ...config, variant: 'ah82a' as const, arrangement: 'single' as const };
  observe(s, 'a', 'whole', false);
  operateAh(s, c, 'b', 'ah:request-consent', false);
  assert.equal(s.sender, 'a');
  assert.equal(s.request, 'b');
  operateAh(s, c, 'b', 'ah:cancel-request', false);
  assert.equal(s.request, null);
  operateAh(s, c, 'b', 'ah:request-consent', false);
  operateAh(s, c, 'a', 'ah:grant-consent', false);
  assert.equal(s.sender, 'b');
  reserveAhDeparture(s, 'b');
  assert.equal(s.request, null);
  assert.throws(() => operateAh(s, c, 'a', 'ah:request-consent', true));
});
test('long train, multiple detectors and missing/stale evidence cannot falsely release the section', () => {
  const s = initial('a');
  free(s);
  reserveAhDeparture(s, 'a');
  observe(s, 'a', 'near', false);
  releaseAhSection(s, config, 'a', true);
  assert.equal(s.locked.a, true);
  observe(s, 'a', 'near', true, 'first');
  observe(s, 'a', 'near', true, 'rear');
  observe(s, 'a', 'near', false, 'first');
  releaseAhSection(s, config, 'a', true);
  assert.equal(s.locked.a, true);
  observe(s, 'a', 'near', false, 'rear', true);
  releaseAhSection(s, config, 'a', true);
  assert.equal(s.locked.a, true);
  assert.equal(
    observeAhSection(s, 'a', 'near', 'rear', false, false, '2000-01-01T00:00:00Z'),
    false,
  );
  observe(s, 'a', 'near', false, 'rear');
  releaseAhSection(s, config, 'a', true);
  assert.equal(s.locked.a, false);
});
test('receiver needs its entry signal closed, AH-83 first section releases independently', () => {
  const s = initial('a');
  free(s);
  reserveAhDeparture(s, 'a');
  s.locked.b = true;
  observe(s, 'a', 'near', true);
  observe(s, 'b', 'near', true);
  observe(s, 'a', 'near', false);
  releaseAhSection(s, config, 'a', false);
  assert.equal(s.locked.a, false);
  assert.equal(s.locked.b, true);
  observe(s, 'b', 'near', false);
  releaseAhSection(s, config, 'b', false);
  assert.equal(s.locked.b, true);
  releaseAhSection(s, config, 'b', true);
  assert.equal(s.locked.b, false);
});
test('Stop excludes PN, release restores automatic activity; recovery never invents clear evidence', () => {
  const s = initial('a');
  free(s);
  operateAh(s, config, 'b', 'ah:stop-signal', false);
  assert.throws(() => operateAh(s, config, 'b', 'ah:call-on', false));
  operateAh(s, config, 'b', 'ah:release-signal', false);
  observe(s, 'b', 'near', true);
  operateAh(s, config, 'b', 'ah:call-on', false);
  assert.equal(s.callOn.b, true);
  assert.equal(s.pnCount.b, 1);
  assert.throws(() => operateAh(s, config, 'b', 'ah:reset-block-condition', false));
  operateAh(s, config, 'b', 'ah:stop-signal', false);
  assert.equal(s.callOn.b, false);
  assert.throws(() => operateAh(s, config, 'a', 'ah:grant-consent', false));
});
test('exceptional AH-83 reset needs both stations and clear detectors; AH-82A introduce locks', () => {
  const s = initial('a');
  free(s);
  reserveAhDeparture(s, 'a');
  operateAh(s, config, 'a', 'ah:reset-block-condition', false);
  assert.equal(s.locked.a, false);
  assert.equal(s.sender, 'a');
  assert.equal(s.resetCount.a, 1);
  assert.equal(s.stopCount.a, 0);
  assert.equal(s.pnCount.a, 0);
  reserveAhDeparture(s, 'a');
  operateAh(s, config, 'b', 'ah:reset-block-condition', false);
  assert.equal(s.locked.a, true);
  operateAh(s, config, 'a', 'ah:reset-block-condition', false);
  assert.equal(s.sender, null);
  assert.equal(s.locked.a, false);
  s.sender = 'a';
  operateAh(s, { ...config, variant: 'ah82a' }, 'a', 'ah:introduce-block-condition', false);
  assert.equal(s.locked.a, true);
});
test('canonical sections are relative to the endpoint, not board mirroring', () => {
  const s = initial();
  observe(s, 'a', 'far', true, 'shared');
  observe(s, 'b', 'near', false, 'shared');
  assert.equal(Object.keys(s.sources).length, 1);
  assert.equal(ahAllFree(s, config), false);
});
test('profile, dark board indications and integrated signal are projected without reserving routes', () => {
  const layout = createInitialStationLayout(10, 4, tiles, stateGroups);
  const id = placePieceAt(layout, 'lineblockAhSig', 0, 0, tiles, stateGroups)!;
  const station = stationDocumentSchema.parse({
    _id: 'station',
    sessionId: 'ah-test',
    stationId: 'b',
    revision: 0,
    layout,
    runtime: {
      pendingActions: {},
      lineblockPremainLinks: {},
      premainSignalStates: {},
      routeSelection: null,
      activeTrainRoutes: {},
      switchAlignments: {},
    },
    createdAt: '',
    updatedAt: '',
  });
  const session = sessionDocumentSchema.parse({
    _id: 'ah-test',
    status: 'active',
    mockMode: true,
    createdAt: '',
    updatedAt: '',
    stations: [],
    topology: {
      lineblockLinks: {
        link: {
          id: 'link',
          sessionId: 'ah-test',
          a: { stationId: 'a', pieceId: 'other' },
          b: { stationId: 'b', pieceId: id },
          defaultFlow: 'b-receiving',
          createdAt: '',
        },
      },
    },
    runtime: { trains: {}, lineblocks: {}, physicalOccupations: {} },
  });
  const link = session.topology.lineblockLinks.link;
  session.runtime.lineblocks.link = {
    arrivalAcknowledgementEligible: false,
    entryPassed: false,
    entryReleasePieceIds: [],
    trainId: null,
    updatedAt: '',
  };
  const s = ahState(session, link);
  free(s);
  const before = structuredClone(s);
  projectAh(station, session);
  assert.deepEqual(s, before);
  assert.equal(station.layout.pieces[id].state.groups.signal.state, 'departure');
  assert.equal(station.layout.pieces[id].state.texts.blockresetcounter, '000000');
  assert.equal(station.layout.pieces[id].state.texts.stopcounter, '000000');
  assert.equal(ahConfiguration(station.layout.pieces[id])?.variant, 'ah83');
  station.layout.pieces[id].state.texts.blocksignaltext = 'Lo';
  projectAh(station, session);
  assert.match(station.layout.pieces[id].state.texts.signbuttontext, /Lo/);
  assert.match(station.layout.pieces[id].state.texts.bottomsealedbuttontext, /Lo/);
  const styles = resolveComponentStyles(
    tiles.lineblockAhSig,
    station.layout.pieces[id].state.groups,
    stateGroups,
  );
  assert.equal(styles['--color-topleftcircle'], '#d32f2f');
  assert.equal(styles['--color-toprightcircle'], '#333');
  const projected = structuredClone(station.layout.pieces[id].state);
  station.layout.pieces[id].mirrored = true;
  projectAh(station, session);
  assert.deepEqual(station.layout.pieces[id].state, projected);
  assert.deepEqual(s, before);
  for (const tileKey of ['lineblockAhSig', 'lineblockAhNoSig']) {
    assert.ok(
      buildPlacementVariants(tiles).some((v) => v.tileKey === tileKey && v.orientation.mirrored),
    );
    assert.ok(
      buildPlacementVariants(tiles).some((v) => v.tileKey === tileKey && !v.orientation.mirrored),
    );
  }
  operateAh(s, config, 'b', 'ah:backup-off', false);
  projectAh(station, session);
  assert.equal(station.layout.pieces[id].state.groups.ahPower.state, 'backup-off');
  assert.equal(station.layout.pieces[id].state.groups.signal.state, 'departure');
  operateAh(s, config, 'b', 'ah:backup-on', false);
  assert.equal(s.backupEnabled, true);
  operateAh(s, config, 'b', 'ah:stop-signal', false);
  projectAh(station, session);
  assert.equal(station.layout.pieces[id].state.groups.signal.state, 'default');
  assert.equal(station.layout.pieces[id].state.texts.stopcounter, '000001');
  assert.equal(station.layout.pieces[id].state.texts.blockresetcounter, '000000');
  operateAh(s, config, 'b', 'ah:release-signal', false);
  operateAh(s, config, 'b', 'ah:call-on', false);
  projectAh(station, session);
  assert.equal(station.layout.pieces[id].state.groups.signal.state, 'shunt');
  assert.ok(!buildPlacementVariants(tiles).some((v) => v.tileKey === 'blockSignal'));
});

test('only the two supported AH profiles are accepted', () => {
  assert.ok(ahConfigurationSchema.safeParse(config).success);
  assert.ok(
    ahConfigurationSchema.safeParse({ ...config, variant: 'ah82a', arrangement: 'single' }).success,
  );
  assert.equal(
    ahConfigurationSchema.safeParse({ ...config, arrangement: 'single' }).success,
    false,
  );
  assert.equal(ahConfigurationSchema.safeParse({ ...config, variant: 'ah82a' }).success, false);
});

for (const sender of ['a', 'b'] as const)
  test(`AH-83 table 89: complete passage and following train from ${sender}`, () => {
    const receiver = sender === 'a' ? 'b' : 'a';
    const layout = createInitialStationLayout(10, 4, tiles, stateGroups);
    const id = placePieceAt(layout, 'lineblockAhSig', 0, 0, tiles, stateGroups)!;
    const stations = ['a', 'b'].map((side) =>
      stationDocumentSchema.parse({
        _id: side,
        stationId: side,
        sessionId: 'sequence',
        revision: 0,
        layout: structuredClone(layout),
        createdAt: '',
        updatedAt: '',
        runtime: {
          pendingActions: {},
          lineblockPremainLinks: {},
          premainSignalStates: {},
          routeSelection: null,
          activeTrainRoutes: {},
          switchAlignments: {},
        },
      }),
    );
    stations[0].layout.pieces[id].mirrored = true;
    const session = sessionDocumentSchema.parse({
      _id: 'sequence',
      status: 'active',
      mockMode: true,
      createdAt: '',
      updatedAt: '',
      topology: {
        lineblockLinks: {
          link: {
            id: 'link',
            sessionId: 'sequence',
            a: { stationId: 'a', pieceId: id },
            b: { stationId: 'b', pieceId: id },
            defaultFlow: 'neutral',
            createdAt: '',
          },
        },
      },
      runtime: {
        trains: {},
        physicalOccupations: {},
        lineblocks: {
          link: {
            arrivalAcknowledgementEligible: false,
            entryPassed: false,
            entryReleasePieceIds: [],
            trainId: null,
            updatedAt: '',
          },
        },
      },
    });
    const state = ahState(session, session.topology.lineblockLinks.link);
    free(state);
    const groups = (side: 'a' | 'b') =>
      stations[side === 'a' ? 0 : 1].layout.pieces[id].state.groups;
    const check = (sendingLamp: string, receivingLamp: string, aspect: string) => {
      stations.forEach((station) => projectAh(station, session));
      assert.equal(groups(sender).ahFree.state, sendingLamp);
      assert.equal(groups(receiver).ahFree.state, receivingLamp);
      assert.equal(groups(receiver).signal.state, aspect);
      assert.equal(groups(sender).signal.state, 'default');
      const senderStyles = resolveComponentStyles(
        tiles.lineblockAhSig,
        groups(sender),
        stateGroups,
      );
      const receiverStyles = resolveComponentStyles(
        tiles.lineblockAhSig,
        groups(receiver),
        stateGroups,
      );
      assert.equal(
        senderStyles['--color-middlecircle'],
        sendingLamp === 'free' ? '#ffffff' : '#333',
      );
      assert.equal(
        receiverStyles['--color-middlecircle'],
        receivingLamp === 'free' ? '#ffffff' : '#333',
      );
      assert.equal(senderStyles['--color-toprightcircle'], '#009e49');
      assert.equal(receiverStyles['--color-topleftcircle'], '#d32f2f');
    };
    operateAh(state, config, receiver, 'ah:grant-consent', false);
    check('free', 'free', 'departure');
    assert.ok(canAhDepart(state, config, sender));
    reserveAhDeparture(state, sender);
    check('held', 'held', 'departure');
    assert.equal(canAhDepart(state, config, sender), false);
    observe(state, sender, 'near', true);
    observe(state, receiver, 'near', true); // train spans both sections; head passes signal
    check('held', 'held', 'default');
    assert.equal(canAhDepart(state, config, sender), false);
    observe(state, sender, 'near', false); // rear clears first section, automatic acknowledgement
    releaseAhSection(state, config, sender, true);
    check('free', 'held', 'default');
    assert.ok(canAhDepart(state, config, sender)); // second section is STILL occupied
    reserveAhDeparture(state, sender); // following departure
    check('held', 'held', 'default');
    observe(state, sender, 'near', true); // following train enters first section
    observe(state, receiver, 'near', false); // leading train clears destination section
    releaseAhSection(state, config, receiver, false);
    check('held', 'held', 'default'); // entry is still permissive
    releaseAhSection(state, config, receiver, true);
    check('held', 'held', 'departure'); // signal clears, white waits for following movement/route
    observe(state, receiver, 'near', true); // following train passes intermediate signal
    observe(state, sender, 'near', false);
    releaseAhSection(state, config, sender, true);
    check('free', 'held', 'default');
    operateAh(state, config, receiver, 'ah:call-on', false);
    observe(state, receiver, 'near', false);
    releaseAhSection(state, config, receiver, true);
    assert.equal(state.locked[receiver], true); // PN prevents automatic acknowledgement
    operateAh(state, config, receiver, 'ah:cancel-call-on', false);
    releaseAhSection(state, config, receiver, true);
    check('free', 'free', 'departure');
    assert.equal(state.sender, sender); // TS remains granted until deliberately cancelled (§14.2.1.1c)
    observe(state, sender, 'near', false, 'near', true);
    assert.equal(canAhDepart(state, config, sender), false);
  });

test('AH placement stores left/right station geometry, with left as the default', () => {
  for (const tileKey of ['lineblockAhSig', 'lineblockAhNoSig']) {
    const layout = createInitialStationLayout(15, 4, tiles, stateGroups);
    const left = placePieceAt(layout, tileKey, 0, 0, tiles, stateGroups)!;
    const right = placePieceAt(
      layout,
      tileKey,
      8,
      0,
      tiles,
      stateGroups,
      getAhPanelOrientation('right'),
    )!;
    assert.equal(layout.pieces[left].mirrored, true);
    assert.equal(layout.pieces[right].mirrored, false);
    const variants = buildPlacementVariants(tiles).filter((v) => v.tileKey === tileKey);
    assert.deepEqual(
      variants.map((v) => v.orientation.mirrored),
      [true, false],
    );
    const loaded = stationDocumentSchema.parse({
      _id: 'placement',
      sessionId: 'placement',
      stationId: 'a',
      revision: 0,
      layout: JSON.parse(JSON.stringify(layout)),
      createdAt: '',
      updatedAt: '',
      runtime: {
        pendingActions: {},
        lineblockPremainLinks: {},
        premainSignalStates: {},
        routeSelection: null,
        activeTrainRoutes: {},
        switchAlignments: {},
      },
    });
    assert.equal(loaded.layout.pieces[left].mirrored, true);
    assert.equal(loaded.layout.pieces[right].mirrored, false);
  }
});

for (const sender of ['a', 'b'] as const)
  test(`AH-82A repeated train cycles retain consent from ${sender}`, () => {
    const state = initial(sender);
    const c: AhConfiguration = { variant: 'ah82a', arrangement: 'single', combinedDistant: false };
    observe(state, 'a', 'whole', false);
    for (let cycle = 0; cycle < 3; cycle++) {
      assert.ok(canAhDepart(state, c, sender));
      reserveAhDeparture(state, sender);
      observe(state, 'a', 'whole', true);
      assert.equal(canAhDepart(state, c, sender), false);
      observe(state, 'a', 'whole', false);
      releaseAhSection(state, c, 'a', true);
      releaseAhSection(state, c, 'b', true);
      assert.ok(canAhDepart(state, c, sender));
      assert.equal(state.sender, sender);
    }
  });
