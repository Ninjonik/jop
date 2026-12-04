import type { UserProfile } from '@/lib/dis/appwrite-client';
import type { EddHandover } from '@/lib/dis/edd';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { getMongoDb } from '../mongo';
import { DisError } from './appwrite';
import { requireStationClaim } from './claims';
import { sessionClockSnapshot } from './session-clock';

async function handovers() {
  return (await getMongoDb()).collection<{
    _id: string;
    pending?: EddHandover;
    history: EddHandover[];
  }>('edd_handovers');
}
const key = (sessionId: string, stationId: string) => JSON.stringify([sessionId, stationId]);

export async function listHandovers(sessionId: string, stationId: string) {
  const page = await (
    await handovers()
  ).findOne(
    { _id: key(sessionId, stationId) },
    { projection: { pending: 1, history: { $slice: -30 } } },
  );
  return [...(page?.history || []), ...(page?.pending ? [page.pending] : [])];
}

const input = z.discriminatedUnion('action', [
  z.object({ action: z.literal('offer'), text: z.string().trim().min(1).max(4000) }),
  z.object({ action: z.literal('accept'), id: z.uuid() }),
  z.object({ action: z.literal('withdraw'), id: z.uuid() }),
]);

export async function editHandover(
  sessionId: string,
  stationId: string,
  body: unknown,
  profile: UserProfile,
) {
  await requireStationClaim(sessionId, stationId, profile);
  const c = input.parse(body);
  const _id = key(sessionId, stationId);
  const collection = await handovers();
  if (c.action === 'offer') {
    const clock = await sessionClockSnapshot(sessionId);
    const pending: EddHandover = {
      id: randomUUID(),
      from: profile.name,
      fromId: profile.userId,
      date: clock.date,
      time: clock.time.slice(0, 5),
      text: c.text,
    };
    try {
      await collection.updateOne(
        { _id, pending: { $exists: false } },
        { $set: { pending }, $setOnInsert: { history: [] } },
        { upsert: true },
      );
    } catch (error) {
      if ((error as { code?: number }).code === 11000)
        throw new DisError(409, 'Odovzdávka už čaká na prevzatie.');
      throw error;
    }
  } else {
    const pending = (await collection.findOne({ _id, 'pending.id': c.id }))?.pending;
    if (!pending) throw new DisError(409, 'Odovzdávka už nie je otvorená.');
    const own = pending.fromId === profile.userId;
    if (own !== (c.action === 'withdraw'))
      throw new DisError(403, 'Tento úkon nepatrí vášmu výpravcovi.');
    const filter = { _id, 'pending.id': c.id };
    const clock = await sessionClockSnapshot(sessionId);
    const saved = await collection.updateOne(filter, {
      $unset: { pending: '' },
      ...(c.action === 'accept' && {
        $push: {
          history: {
            ...pending,
            to: profile.name,
            acceptedDate: clock.date,
            acceptedTime: clock.time.slice(0, 5),
          },
        },
      }),
    });
    if (!saved.modifiedCount) throw new DisError(409, 'Odovzdávka už nie je otvorená.');
  }
  return { handovers: await listHandovers(sessionId, stationId) };
}
