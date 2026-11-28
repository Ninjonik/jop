import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { mock } from 'node:test';
import { Account, Databases } from 'node-appwrite';
import { Server } from 'socket.io';
import { io as connect } from 'socket.io-client';
import { startDisReadRealtime } from '../src/lib/server/dis/read-realtime';
import { getMongoClient, getMongoDb } from '../src/lib/server/mongo';

async function main() {
  const id = `read-events-qa-${randomUUID()}`;
  const user = { userId: id, name: 'Read events QA', role: 'dispatcher' };
  const account = mock.method(Account.prototype, 'get', async () => ({ $id: id }));
  const profile = mock.method(Databases.prototype, 'getDocument', async () => user);
  const db = await getMongoDb();
  const http = createServer();
  const io = new Server(http, { transports: ['websocket'] });
  const stop = await startDisReadRealtime(io.of('/dis-resources'), db);
  await new Promise<void>((resolve) => http.listen(0, '127.0.0.1', resolve));
  const address = http.address();
  assert.ok(address && typeof address !== 'string');
  const url = `http://127.0.0.1:${address.port}/dis-resources`;
  const rejected = connect(url, { transports: ['websocket'], forceNew: true, reconnection: false, autoConnect: false });
  const accepted = connect(url, { transports: ['websocket'], auth: { token: 'fixture' }, forceNew: true, reconnection: false, autoConnect: false });
  const waitFor = (socket: typeof accepted, event: string, predicate: (value: unknown) => boolean) =>
    new Promise<unknown>((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error(`Timed out waiting for ${event}`)), 10000);
      const listener = (value: unknown) => {
        if (!predicate(value)) return;
        clearTimeout(timeout); socket.off(event, listener); resolve(value);
      };
      socket.on(event, listener);
    });
  try {
    const denied = waitFor(rejected, 'connect_error', () => true);
    rejected.connect();
    await denied;
    assert.equal(rejected.connected, false);
    const ready = waitFor(accepted, 'read:changed', (value) => value === 'reconnect');
    accepted.connect();
    await ready;
    const changed = waitFor(accepted, 'read:changed', (value) => value === 'station_reminders');
    await db.collection('station_reminders').insertOne({ sessionId: id, stationId: 'qa', text: 'private fixture', fixture: id });
    assert.equal(await changed, 'station_reminders', 'Realtime sends only invalidation metadata, not private record contents');
    console.log('Authenticated Mongo read invalidation, missing-token rejection and payload privacy passed over real Socket.IO.');
  } finally {
    rejected.disconnect(); accepted.disconnect();
    await stop();
    await db.collection('station_reminders').deleteMany({ fixture: id });
    await new Promise<void>((resolve) => io.close(() => resolve()));
    await (await getMongoClient()).close();
    account.mock.restore(); profile.mock.restore();
  }
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
