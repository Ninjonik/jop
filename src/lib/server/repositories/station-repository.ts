import type { PhysicalTrainLabels } from '@/lib/station/physical-trains';
import { invalidateRuntimeRouteGeometry } from '@/lib/station/route-geometry';
import type { Collection } from 'mongodb';
import { recordSessionActivity } from '../session-activity';

import type { StationDocument } from '@/lib/station/domain';
import { stationIdSchema } from '@/lib/station/domain';

import { getMongoDb } from '../mongo';

const observedStates = new WeakMap<StationDocument, Map<string, string>>();
function pieceStates(station: StationDocument) {
  return new Map(
    Object.entries(station.layout.pieces).map(([id, piece]) => [
      id,
      JSON.stringify(piece.state.groups),
    ]),
  );
}

let initialized = false;

async function getCollection(): Promise<Collection<StationDocument>> {
  const db = await getMongoDb();
  const collection = db.collection<StationDocument>('stations');

  if (!initialized) {
    initialized = true;
    await Promise.all([
      collection.createIndex({ sessionId: 1, stationId: 1 }, { unique: true }),
      collection.createIndex({ sessionId: 1 }),
    ]);
  }

  return collection;
}

export const stationRepository = {
  async create(station: StationDocument) {
    const collection = await getCollection();
    await collection.insertOne(station);
    globalThis.__jopStationCatalogues?.delete(station.sessionId);
    return station;
  },

  async findBySessionAndStationId(sessionId: string, stationId: string) {
    const collection = await getCollection();
    const station = await collection.findOne({ sessionId, stationId });
    if (station) observedStates.set(station, pieceStates(station));
    return station;
  },

  /** Bridge identifiers ignore case, while saved occupations retain the authored identity. */
  async findForRoblox(sessionId: string, stationId: string) {
    // The schema permits only letters, digits, colon, underscore and hyphen.
    const name = stationIdSchema.parse(stationId);
    const matches = await (
      await getCollection()
    )
      .find({ sessionId, stationId: { $regex: '^' + name + '$', $options: 'i' } })
      .limit(2)
      .toArray();
    if (matches.length > 1) throw new Error('Ambiguous Roblox station identity.');
    const station = matches[0] ?? null;
    if (station) observedStates.set(station, pieceStates(station));
    return station;
  },

  async findIdentity(sessionId: string, stationId: string) {
    return (await getCollection()).findOne<Pick<StationDocument, 'sessionId' | 'stationId'>>(
      { sessionId, stationId },
      { projection: { _id: 0, sessionId: 1, stationId: 1 } },
    );
  },

  async listBySessionId(sessionId: string) {
    const collection = await getCollection();
    return collection.find({ sessionId }).sort({ stationId: 1 }).toArray();
  },

  async listWithPendingActions(sessionId?: string) {
    return (await getCollection())
      .find<
        Pick<StationDocument, 'sessionId' | 'stationId'> & {
          runtime: Pick<StationDocument['runtime'], 'pendingActions'>;
        }
      >(
        {
          ...(sessionId ? { sessionId } : {}),
          'runtime.pendingActions': { $exists: true, $ne: {} },
        },
        { projection: { _id: 0, sessionId: 1, stationId: 1, 'runtime.pendingActions': 1 } },
      )
      .toArray();
  },

  async listSessionStationIds(sessionIds: string[]) {
    if (!sessionIds.length) return [];
    return (await getCollection())
      .find<Pick<StationDocument, 'sessionId' | 'stationId'>>(
        { sessionId: { $in: sessionIds } },
        { projection: { _id: 0, sessionId: 1, stationId: 1 } },
      )
      .toArray();
  },

  async listSessionTrackLabels(sessionId: string) {
    return (await getCollection())
      .aggregate<{
        stationId: string;
        pieces: { pieceId: string; trackLabel?: string }[];
      }>([
        { $match: { sessionId } },
        {
          $project: {
            _id: 0,
            stationId: 1,
            pieces: {
              $map: {
                input: { $objectToArray: '$layout.pieces' },
                as: 'piece',
                in: { pieceId: '$$piece.k', trackLabel: '$$piece.v.trackLabel' },
              },
            },
          },
        },
      ])
      .toArray();
  },

  async listSessionStationTracks(sessionIds: string[]) {
    if (!sessionIds.length) return [];
    return (await getCollection())
      .aggregate<{
        sessionId: string;
        stationId: string;
        tracks: { pieceId: string; type: string; texts: Record<string, string> }[];
      }>([
        { $match: { sessionId: { $in: sessionIds }, stationId: { $not: /^\s*inter\s*$/i } } },
        {
          $project: {
            _id: 0,
            sessionId: 1,
            stationId: 1,
            tracks: {
              $map: {
                input: {
                  $filter: {
                    input: { $objectToArray: '$layout.pieces' },
                    as: 'piece',
                    cond: {
                      $regexMatch: { input: '$$piece.v.type', regex: 'track|peron|platform' },
                    },
                  },
                },
                as: 'piece',
                in: {
                  pieceId: '$$piece.k',
                  type: '$$piece.v.type',
                  texts: '$$piece.v.state.texts',
                },
              },
            },
          },
        },
      ])
      .toArray();
  },

  async setPhysicalTrainLabels(station: StationDocument, labels: PhysicalTrainLabels) {
    if (JSON.stringify(station.runtime.physicalTrainLabels ?? {}) === JSON.stringify(labels))
      return;
    await (
      await getCollection()
    ).updateOne(
      { _id: station._id },
      {
        $set: { 'runtime.physicalTrainLabels': labels, updatedAt: new Date().toISOString() },
        $inc: { revision: 1 },
      },
    );
  },

  async save(station: StationDocument) {
    const collection = await getCollection();
    await collection.replaceOne({ _id: station._id }, station, { upsert: false });
    const previous = observedStates.get(station);
    const current = pieceStates(station);
    const changed = [...current].filter(([id, state]) => previous?.get(id) !== state);
    observedStates.set(station, current);
    recordSessionActivity({
      sessionId: station.sessionId,
      stationId: station.stationId,
      source: 'server',
      event: 'station.persisted',
      level: 'info',
      revision: station.revision,
      details: {
        comparedWithPreviousRead: !!previous,
        changedPieceCount: changed.length,
        changedPieces: changed
          .slice(0, 40)
          .map(([pieceId, groups]) => ({ pieceId, groups: JSON.parse(groups) })),
        selection: station.runtime.routeSelection?.sourcePieceId ?? null,
        selectionCommandId: station.runtime.routeSelection?.commandId ?? null,
        actions: Object.values(station.runtime.pendingActions)
          .slice(0, 40)
          .map((action) => ({
            id: action.id,
            type: action.type,
            status: action.status,
            dueAt: action.dueAt,
          })),
        activeRoutes: Object.keys(station.runtime.activeTrainRoutes).slice(0, 40),
      },
    });
    return station;
  },

  async removeBySessionAndStationId(sessionId: string, stationId: string) {
    const collection = await getCollection();
    await collection.deleteOne({ sessionId, stationId });
    invalidateRuntimeRouteGeometry(sessionId, stationId);
    globalThis.__jopStationCatalogues?.delete(sessionId);
  },
};
