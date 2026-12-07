import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { getMongoClient, getMongoDb } from '../src/lib/server/mongo';
import { studioLinkRepository } from '../src/lib/server/repositories/studio-link-repository';
import { studioLinkService } from '../src/lib/server/services/studio-link-service';
import { studioManifestSchema } from '../src/lib/station/studio-link';

const userId = `studio-link-test-${randomUUID()}`;
const sessions: string[] = [];
async function create() {
  const result = await studioLinkService.browser(userId, { action: 'create' });
  assert('id' in result && result.id);
  sessions.push(result.id);
  return result as { id: string; code: string };
}
const request = (token?: string) =>
  new Request('http://localhost/api/roblox/studio-link/plugin', {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
async function main() {
  try {
    const session = await create();
    const manifest = studioManifestSchema.parse({
      placeId: '123',
      universeId: '456',
      pieces: [
        { stationId: 'station-a', pieceId: 'p1', label: 'Track 1', type: 'track', traversals: [] },
      ],
      selection: [{ stationId: 'station-a', pieceId: 'p1' }],
    });
    await studioLinkService.browser(userId, {
      action: 'update',
      id: session.id,
      revision: 0,
      manifest,
    });
    await assert.rejects(
      studioLinkService.browser('other-user', { action: 'status', id: session.id }),
    );
    const pair = { action: 'pair' as const, code: session.code, placeId: '123', universeId: '456' };
    await assert.rejects(studioLinkService.plugin(request(), { ...pair, placeId: '999' }));
    const paired = await studioLinkService.plugin(request(), pair);
    assert('token' in paired && paired.token);
    const token = paired.token;
    await assert.rejects(
      studioLinkService.plugin(request(), pair),
      'Pair code must be consumed atomically',
    );
    await assert.rejects(studioLinkService.plugin(request(), { action: 'poll', revision: -1 }));
    const initial = await studioLinkService.plugin(request(token), {
      action: 'poll',
      revision: -1,
    });
    assert('manifest' in initial && initial.manifest?.selection.length === 1);
    const unchanged = await studioLinkService.plugin(request(token), {
      action: 'poll',
      revision: 1,
    });
    assert(!('manifest' in unchanged), 'Unchanged poll must not return the catalogue');
    await assert.rejects(
      studioLinkService.browser(userId, {
        action: 'update',
        id: session.id,
        revision: 0,
        manifest,
      }),
    );
    await assert.rejects(
      studioLinkService.browser(userId, {
        action: 'update',
        id: session.id,
        revision: 1,
        manifest: { ...manifest, placeId: '999' },
      }),
    );
    const report = { linked: ['station-a/p1'], selectedObjects: 2, issues: 0, dirty: false };
    await studioLinkService.plugin(request(token), { action: 'poll', revision: 1, report });
    const status = await studioLinkService.browser(userId, { action: 'status', id: session.id });
    assert('report' in status && status.report?.selectedObjects === 2);
    await studioLinkService.browser(userId, {
      action: 'update',
      id: session.id,
      revision: 1,
      manifest: { ...manifest, selection: [] },
    });
    await studioLinkService.plugin(request(token), { action: 'poll', revision: 1, report });
    const afterStale = await studioLinkService.browser(userId, {
      action: 'status',
      id: session.id,
    });
    assert(
      'report' in afterStale && afterStale.report === null,
      'Stale report must not overwrite new scope',
    );
    await studioLinkService.browser(userId, { action: 'disconnect', id: session.id });
    await assert.rejects(studioLinkService.plugin(request(token), { action: 'poll', revision: 2 }));
    const expired = await create();
    await (
      await getMongoDb()
    )
      .collection('studio_link_sessions')
      .updateOne({ _id: expired.id } as never, { $set: { pairUntil: new Date(0) } });
    await assert.rejects(studioLinkService.plugin(request(), { ...pair, code: expired.code }));
    const concurrent = await create();
    const claims = await Promise.allSettled([
      studioLinkService.plugin(request(), { ...pair, code: concurrent.code }),
      studioLinkService.plugin(request(), { ...pair, code: concurrent.code }),
    ]);
    assert.equal(claims.filter((claim) => claim.status === 'fulfilled').length, 1);
    const accepted = claims.find((claim) => claim.status === 'fulfilled');
    assert(accepted?.status === 'fulfilled' && 'token' in accepted.value);
    await (
      await getMongoDb()
    )
      .collection('studio_link_sessions')
      .updateOne({ _id: concurrent.id } as never, { $set: { expiresAt: new Date(0) } });
    await assert.rejects(
      studioLinkService.plugin(request(accepted.value.token), { action: 'poll', revision: -1 }),
    );
    console.log(
      'PASS: pairing, code replay protection, user isolation, place scope, revision CAS, minimal polls, stale reports, revocation and expiry',
    );
  } finally {
    await Promise.all(sessions.map((id) => studioLinkRepository.remove(id, userId)));
    await (await getMongoClient()).close();
  }
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
