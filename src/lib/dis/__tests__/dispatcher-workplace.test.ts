import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  assertConnectingTracks,
  connectedView,
  workplacePlan,
} from '../../station/connecting-tracks';
import type { StationDocument } from '../../station/domain';
import { relayAspect } from '../../station/relay-indications';
import type { EddEntry, EddMessage } from '../edd';
import { acceptedJournalHistory, journalOrder } from '../edd-journal';
import { railwayNetworkSchema, seedRailwayNetwork } from '../railway-network';
test('the receiving journal starts on acceptance, unaffected by timetable order', () => {
  const m = {
    id: 'a',
    fromStation: 'a',
    toStation: 'b',
    kind: 'expected',
    createdAt: '01',
  } as EddMessage;
  const reply = {
    id: 'b',
    fromStation: 'b',
    toStation: 'a',
    expectedDepartureReply: true,
    replyToId: 'a',
    kind: 'accept',
    createdAt: '03',
  } as EddMessage;
  assert.equal(acceptedJournalHistory([m], 'b').length, 0);
  assert.equal(acceptedJournalHistory([m], 'a').length, 1);
  assert.ok(
    !acceptedJournalHistory([m, { ...reply, kind: 'wait' }], 'b').some((x) => x.id === 'a'),
  );
  assert.equal(acceptedJournalHistory([reply, m], 'b').find((x) => x.id === 'a')?.createdAt, '03');
  assert.ok(
    journalOrder(
      { journalStartedAt: '02', schedArrival: '15:54' } as EddEntry,
      { journalStartedAt: '03', schedArrival: '15:09' } as EddEntry,
    ) < 0,
  );
});
test('connecting tracks use explicit paired labels and never copy remote state back', async () => {
  const n = seedRailwayNetwork('113144512557419');
  const s = n.sections.find((s) => s.from === 'solinky' && s.to === 'nadezdovo')!;
  assert.equal(s.tracks, 2);
  assert.equal(s.connecting, true);
  assert.deepEqual([s.oddTrackNumber, s.evenTrackNumber], [91, 92]);
  assert.equal(n.points.find((p) => p.id === 'solinky')!.workplaceId, 'nadezdovo');
  // A connector without its common operating workplace must still be rejected.
  delete n.points.find((p) => p.id === 'solinky')!.workplaceId;
  assert.equal(railwayNetworkSchema.safeParse(n).success, false);
  n.points.find((p) => p.id === 'solinky')!.workplaceId = 'nadezdovo';
  const ids = ['solinky', 'nadezdovo'];
  const plan = workplacePlan(railwayNetworkSchema.parse(n), ids);
  assert.deepEqual(plan.workplaces, [ids]);
  assert.equal(workplacePlan(n, ['nadezdovo']).links.size, 0);
  for (const [a, b] of [ids, ids.slice().reverse()]) {
    const panel = (stationId: string) =>
      ({
        stationId,
        connectingTracks: plan.links.get(stationId),
        layout: {
          pieces: Object.fromEntries(
            ['91', '92'].map((trackLabel) => [
              trackLabel,
              {
                trackLabel,
                state: { groups: { occupation: { state: 'default', variant: 'normal' } } },
              },
            ]),
          ),
        },
      }) as unknown as StationDocument;
    const own = panel(a),
      peer = panel(b),
      lookup = async () => peer;
    const state = (p: StationDocument, id = '91') => p.layout.pieces[id].state.groups.occupation;
    state(peer).state = 'reserved';
    const view = await connectedView(own, lookup);
    assert.equal(state(view).state, 'reserved');
    assert.equal(state(view, '92').state, 'default');
    assert.equal(state(own).state, 'default');
    await assert.rejects(assertConnectingTracks(own, [{ pieceId: '91' }], lookup));
    await assertConnectingTracks(own, [{ pieceId: '92' }], lookup);
    state(own).state = 'occupied';
    assert.equal(state(await connectedView(own, lookup)).state, 'occupied');
    state(peer).state = state(own).state = 'default';
    await assertConnectingTracks(own, [{ pieceId: '91' }], lookup);
    await assert.rejects(assertConnectingTracks(own, [{ pieceId: '91' }], async () => null));
  }
});
test('speed-restricted entry aspects use their warning group on the relay', () => {
  assert.equal(relayAspect('proceed40Caution'), 'caution');
  assert.equal(relayAspect('proceed40Expect40'), 'caution');
  assert.equal(relayAspect('proceed40Proceed'), 'departure');
  assert.equal(relayAspect('expect80'), 'departure');
});
