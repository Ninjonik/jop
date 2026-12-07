import type { GsmRBinding, GsmRVehicle, RegisteredLineblockTransit } from '@/lib/roblox/gsm-r';
import { createHash } from 'node:crypto';
import { getMongoDb } from '../mongo';

const vehicleKey = (sessionId: string, sensorId: string) =>
  createHash('sha256')
    .update(JSON.stringify([sessionId, sensorId]))
    .digest('hex');
let indexesReady: Promise<unknown> | undefined;
async function collection() {
  const vehicles = (await getMongoDb()).collection<GsmRVehicle>('gsm_r_vehicles');
  // Partial indexes leave unregistered radios unconstrained. Mongo, rather than
  // the process-local bridge queue, arbitrates simultaneous registrations.
  indexesReady ??= Promise.all([
    vehicles.createIndex({ sessionId: 1, sensorId: 1 }, { unique: true }),
    vehicles.createIndex({ sessionId: 1, 'lineblockTransit.linkId': 1 }),
    vehicles.createIndex({ sessionId: 1, 'lineblockTransits.linkId': 1 }),
    vehicles.createIndex(
      { sessionId: 1, 'binding.trainNumber': 1, 'binding.functionCode': 1 },
      { unique: true, partialFilterExpression: { 'binding.trainNumber': { $type: 'string' } } },
    ),
    vehicles.createIndex(
      { sessionId: 1, 'binding.driverId': 1 },
      { unique: true, partialFilterExpression: { 'binding.driverId': { $type: 'string' } } },
    ),
  ]).catch((error) => {
    indexesReady = undefined;
    throw error;
  });
  await indexesReady;
  return vehicles;
}
export const gsmRRepository = {
  async list(sessionId: string) {
    return (await collection()).find({ sessionId }).toArray();
  },

  async listBySensors(sessionId: string, sensorIds: string[]) {
    if (!sensorIds.length) return [];
    return (await collection()).find({ sessionId, sensorId: { $in: sensorIds } }).toArray();
  },
  async listLineblockTransits(sessionId: string, linkId: string) {
    const vehicles = await (
      await collection()
    )
      .find(
        {
          sessionId,
          $or: [{ 'lineblockTransit.linkId': linkId }, { 'lineblockTransits.linkId': linkId }],
        },
        { projection: { _id: 1, sensorId: 1, lineblockTransit: 1, lineblockTransits: 1 } },
      )
      .toArray();
    return vehicles.flatMap((vehicle) => {
      const transits = [
        ...(vehicle.lineblockTransits ?? []),
        ...(vehicle.lineblockTransit ? [vehicle.lineblockTransit] : []),
      ];
      return transits
        .filter((transit) => transit.linkId === linkId)
        .map((transit) => ({
          _id: vehicle._id,
          sensorId: vehicle.sensorId,
          lineblockTransit: transit,
        }));
    });
  },
  async setLineblockTransit(
    vehicle: Pick<GsmRVehicle, '_id'>,
    transit: RegisteredLineblockTransit,
  ) {
    // One journey per vehicle/block; independent blocks survive through movements.
    // Upgrade the legacy singleton atomically, without losing an unacknowledged arrival.
    return (await collection()).findOneAndUpdate(
      {
        _id: vehicle._id,
        $and: [
          {
            $or: [
              { 'lineblockTransit.linkId': { $ne: transit.linkId } },
              { 'lineblockTransit.id': transit.id },
            ],
          },
          {
            lineblockTransits: {
              $not: {
                $elemMatch: {
                  linkId: transit.linkId,
                  id: { $ne: transit.id },
                },
              },
            },
          },
        ],
      },
      [
        {
          $set: {
            lineblockTransits: {
              $concatArrays: [
                {
                  $filter: {
                    input: {
                      $concatArrays: [
                        { $ifNull: ['$lineblockTransits', []] },
                        {
                          $cond: [
                            { $ifNull: ['$lineblockTransit', false] },
                            ['$lineblockTransit'],
                            [],
                          ],
                        },
                      ],
                    },
                    as: 'transit',
                    cond: { $ne: ['$$transit.id', { $literal: transit.id }] },
                  },
                },
                { $literal: [transit] },
              ],
            },
          },
        },
        { $unset: 'lineblockTransit' },
      ],
      { returnDocument: 'after' },
    );
  },
  async clearLineblockTransit(vehicle: Pick<GsmRVehicle, '_id' | 'lineblockTransit'>) {
    const id = vehicle.lineblockTransit?.id;
    if (!id) return;
    await (
      await collection()
    ).updateOne(
      { _id: vehicle._id },
      {
        $pull: { lineblockTransits: { id } },
      },
    );
    await (
      await collection()
    ).updateOne(
      { _id: vehicle._id, 'lineblockTransit.id': id },
      {
        $unset: { lineblockTransit: '' },
      },
    );
  },
  async resetLineblockTransits(sessionId: string, linkId: string) {
    await (
      await collection()
    ).updateMany(
      { sessionId, 'lineblockTransits.linkId': linkId },
      {
        $pull: { lineblockTransits: { linkId } },
      },
    );
    await (
      await collection()
    ).updateMany(
      { sessionId, 'lineblockTransit.linkId': linkId },
      {
        $unset: { lineblockTransit: '' },
      },
    );
  },

  async listBoardLocations(sessionId: string) {
    return (await collection())
      .find<{ sensorId: string; binding: { trainNumber: string } }>(
        { sessionId, 'binding.trainNumber': { $type: 'string' } },
        { projection: { _id: 0, sensorId: 1, 'binding.trainNumber': 1 } },
      )
      .toArray();
  },

  async listBoundLocations(sessionId: string) {
    return (await collection())
      .find<{ sensorId: string; binding: { userId: string } }>(
        { sessionId, 'binding.userId': { $type: 'string' } },
        { projection: { _id: 0, sensorId: 1, 'binding.userId': 1 } },
      )
      .toArray();
  },

  async findByUser(sessionId: string, userId: string) {
    return (await collection()).findOne({ sessionId, 'binding.userId': userId });
  },
  async initialize(sessionId: string, sensorIds: string[]) {
    const vehicles = await collection();
    await vehicles.bulkWrite(
      [...new Set(sensorIds)].map((sensorId) => ({
        updateOne: {
          filter: { _id: vehicleKey(sessionId, sensorId) },
          update: {
            $setOnInsert: {
              sessionId,
              sensorId,
              revision: 0,
              binding: null,
              updatedAt: new Date().toISOString(),
            },
          },
          upsert: true,
        },
      })),
    );
  },
  async setBinding(vehicle: GsmRVehicle, binding: GsmRBinding | null) {
    return (await collection()).findOneAndUpdate(
      { _id: vehicle._id, revision: vehicle.revision },
      { $set: { binding, updatedAt: new Date().toISOString() }, $inc: { revision: 1 } },
      { returnDocument: 'after' },
    );
  },
};
