import type { StudioManifest } from '@/lib/station/studio-link';
import { getMongoDb } from '../mongo';

export type StudioLinkSession = {
  _id: string;
  userId: string;
  codeHash: string;
  pairUntil: Date;
  expiresAt: Date;
  tokenHash?: string;
  placeId?: string;
  universeId?: string;
  manifest: StudioManifest;
  revision: number;
  report?: {
    linked: string[];
    selectedObjects: number;
    issues: number;
    dirty: boolean;
    receivedAt: string;
  };
};
let indexes: Promise<unknown> | undefined;
async function collection() {
  const result = (await getMongoDb()).collection<StudioLinkSession>('studio_link_sessions');
  indexes ??= Promise.all([
    result.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
    result.createIndex({ codeHash: 1 }, { unique: true }),
    result.createIndex({ tokenHash: 1 }, { unique: true, sparse: true }),
  ]).catch((error) => {
    indexes = undefined;
    throw error;
  });
  await indexes;
  return result;
}
export const studioLinkRepository = {
  async create(record: StudioLinkSession) {
    await (await collection()).insertOne(record);
  },
  async claim(codeHash: string, tokenHash: string, placeId: string, universeId: string) {
    return (await collection()).findOneAndUpdate(
      {
        codeHash,
        tokenHash: { $exists: false },
        pairUntil: { $gt: new Date() },
        expiresAt: { $gt: new Date() },
        $and: [
          { $or: [{ 'manifest.placeId': { $exists: false } }, { 'manifest.placeId': placeId }] },
          {
            $or: [
              { 'manifest.universeId': { $exists: false } },
              { 'manifest.universeId': universeId },
            ],
          },
        ],
      },
      { $set: { tokenHash, placeId, universeId } },
      { returnDocument: 'after' },
    );
  },
  async forUser(id: string, userId: string) {
    return (await collection()).findOne(
      { _id: id, userId, expiresAt: { $gt: new Date() } },
      { projection: { manifest: 0 } },
    );
  },
  async forPlugin(tokenHash: string, revision: number) {
    const records = await collection();
    const filter = { tokenHash, expiresAt: { $gt: new Date() } };
    const record = await records.findOne(filter, { projection: { manifest: 0 } });
    return record && record.revision !== revision ? records.findOne(filter) : record;
  },
  async update(id: string, userId: string, manifest: StudioManifest, revision: number) {
    return (await collection()).findOneAndUpdate(
      { _id: id, userId, revision, expiresAt: { $gt: new Date() } },
      { $set: { manifest }, $inc: { revision: 1 }, $unset: { report: '' } },
      { returnDocument: 'after' },
    );
  },
  async report(id: string, revision: number, report: NonNullable<StudioLinkSession['report']>) {
    await (
      await collection()
    ).updateOne({ _id: id, revision, expiresAt: { $gt: new Date() } }, { $set: { report } });
  },
  async remove(id: string, userId: string) {
    await (await collection()).deleteOne({ _id: id, userId });
  },
};
