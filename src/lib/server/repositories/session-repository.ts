import type { Collection } from 'mongodb';
import { recordSessionActivity } from '../session-activity';

import type { SessionDocument } from '@/lib/station/domain';

import { getMongoDb } from '../mongo';
import { ROBLOX_SESSION_HEARTBEAT_TIMEOUT_MS } from '../roblox/session-liveness';

export type RobloxSessionSummary = Pick<SessionDocument, '_id' | 'createdAt' | 'status'> & {
  title?: string;
  name?: string;
  interpreter: Pick<
    Extract<SessionDocument['interpreter'], { kind: 'roblox' }>,
    'kind' | 'heartbeat'
  >;
};
type LiveRobloxSessionSummary = Pick<RobloxSessionSummary, '_id' | 'status'> & {
  interpreter: Pick<
    Extract<SessionDocument['interpreter'], { kind: 'roblox' }>,
    'kind' | 'heartbeat' | 'placeId' | 'serverId'
  >;
};

function liveHeartbeatFilter(now: number) {
  return {
    status: 'active' as const,
    'interpreter.heartbeat.lastHeartbeatAt': {
      $gte: new Date(now - ROBLOX_SESSION_HEARTBEAT_TIMEOUT_MS).toISOString(),
    },
  };
}

let initialized = false;

async function getCollection(): Promise<Collection<SessionDocument>> {
  const db = await getMongoDb();
  const collection = db.collection<SessionDocument>('sessions');

  if (!initialized) {
    initialized = true;
    await Promise.all([
      collection.createIndex({ status: 1, 'interpreter.kind': 1 }),
      collection.createIndex({
        'interpreter.kind': 1,
        'interpreter.heartbeat.lastHeartbeatAt': -1,
      }),
      collection.createIndex({
        'interpreter.kind': 1,
        'interpreter.universeId': 1,
        'interpreter.placeId': 1,
        createdAt: -1,
      }),
    ]);
  }

  return collection;
}

export const sessionRepository = {
  async create(session: SessionDocument) {
    const collection = await getCollection();
    await collection.insertOne(session);
    recordSessionActivity({
      sessionId: session._id,
      source: 'server',
      event: 'session.created',
      level: 'info',
      details: { interpreter: session.interpreter.kind },
    });
    return session;
  },

  async findById(sessionId: string) {
    const collection = await getCollection();
    return collection.findOne({ _id: sessionId });
  },

  async findPhysicalLocationSnapshot(sessionId: string) {
    return (await getCollection()).findOne<
      Pick<SessionDocument, 'status' | 'interpreter'> & {
        runtime: Pick<SessionDocument['runtime'], 'physicalOccupations'>;
      }
    >(
      { _id: sessionId },
      {
        projection: {
          _id: 0,
          status: 1,
          interpreter: 1,
          'runtime.physicalOccupations': 1,
        },
      },
    );
  },

  async recordRobloxHeartbeat(sessionId: string, serverId: string, heartbeatAt: string) {
    return (await getCollection()).findOneAndUpdate(
      { _id: sessionId, 'interpreter.kind': 'roblox', 'interpreter.serverId': serverId },
      {
        $set: {
          'interpreter.heartbeat.lastHeartbeatAt': heartbeatAt,
          updatedAt: heartbeatAt,
          status: 'active',
        },
      },
      { returnDocument: 'after' },
    );
  },

  async save(session: SessionDocument) {
    const collection = await getCollection();
    await collection.replaceOne({ _id: session._id }, session, { upsert: false });
    return session;
  },

  async listLiveRobloxSessionSummaries(now: number, placeId?: string) {
    const collection = await getCollection();
    return collection
      .find<LiveRobloxSessionSummary>(
        {
          ...liveHeartbeatFilter(now),
          'interpreter.kind': 'roblox',
          ...(placeId ? { 'interpreter.placeId': placeId } : {}),
        },
        {
          projection: {
            _id: 1,
            status: 1,
            'interpreter.kind': 1,
            'interpreter.placeId': 1,
            'interpreter.serverId': 1,
            'interpreter.heartbeat': 1,
          },
        },
      )
      .sort({ 'interpreter.heartbeat.lastHeartbeatAt': -1, _id: 1 })
      .toArray();
  },

  async listDisSessionSummaries(
    universeId: string,
    placeId: string,
    includeClosed: boolean,
    now: number,
  ) {
    return (await getCollection())
      .find<RobloxSessionSummary>(
        {
          'interpreter.kind': 'roblox',
          'interpreter.universeId': universeId,
          'interpreter.placeId': placeId,
          ...(includeClosed ? {} : liveHeartbeatFilter(now)),
        },
        {
          projection: {
            _id: 1,
            title: 1,
            name: 1,
            createdAt: 1,
            status: 1,
            'interpreter.kind': 1,
            'interpreter.heartbeat': 1,
          },
        },
      )
      .sort({ createdAt: -1 })
      .toArray();
  },
};
