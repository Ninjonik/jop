import { randomUUID } from 'node:crypto';
import { getMongoDb } from '../mongo';

/** Appwrite timetable commits enter the same durable Mongo change stream as live actuals. */
export async function notifyPassengerBoardCatalogue(placeId: string) {
  try {
    await (
      await getMongoDb()
    )
      .collection<{ _id: string; placeId: string; revision: string }>(
        'passenger_board_catalogue_changes',
      )
      .updateOne({ _id: placeId }, { $set: { placeId, revision: randomUUID() } }, { upsert: true });
  } catch (error) {
    // The Appwrite write is already confirmed; notification failure must not report a failed save.
    console.error('[passenger-boards] Failed to record timetable invalidation:', error);
  }
}

export async function passengerBoardRevision(sessionId: string) {
  return (
    await (
      await getMongoDb()
    )
      .collection<{ _id: string; revision: string }>('passenger_board_revisions')
      .findOne({ _id: sessionId }, { projection: { _id: 0, revision: 1 } })
  )?.revision as string | undefined;
}
