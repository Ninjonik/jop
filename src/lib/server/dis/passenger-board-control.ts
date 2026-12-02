import type { UserProfile } from '@/lib/dis/appwrite-client';
import { stationClaimSchema } from '@/lib/dis/claims';
import {
  applyBoardOverrides,
  boardCommandSchema,
  boardFieldCommandSchema,
  boardGroupSchema,
  boardVisitId,
  dailyBoardControl,
  type BoardControl,
  type BoardGroup,
  type BoardOverrides,
} from '@/lib/dis/passenger-board-control';
import { sessionIdSchema, stationIdSchema } from '@/lib/station/domain';
import { z } from 'zod';
import { getMongoDb } from '../mongo';
import { loadPassengerBoards } from '../roblox/passenger-boards';
import { DisError } from './appwrite';
import { requireLiveSession, requireStationClaim } from './claims';

export type BoardInventory = {
  _id: string;
  sessionId: string;
  stations: { stationId: string; groups: BoardGroup[] }[];
};
export type BoardControlDocument = BoardControl & {
  _id: string;
  sessionId: string;
  stationId: string;
  history?: BoardControl[];
};
export type BoardOverrideDocument = BoardOverrides & {
  _id: string;
  sessionId: string;
  stationId: string;
  history?: BoardOverrides[];
};
export async function reportBoardInventory(sessionId: string, body: unknown) {
  sessionIdSchema.parse(sessionId);
  await requireLiveSession(sessionId);
  const stations = z
    .array(z.object({ stationId: stationIdSchema, groups: z.array(boardGroupSchema).max(100) }))
    .max(500)
    .parse(body);
  if (
    new Set(stations.map((s) => s.stationId)).size !== stations.length ||
    stations.some((s) => new Set(s.groups.map((g) => g.key)).size !== s.groups.length)
  )
    throw new DisError(400, 'Neplatný zoznam tabúľ.');
  const collection = (await getMongoDb()).collection<BoardInventory>('passenger_board_inventory');
  const previous = await collection.findOne({ _id: sessionId });
  if (JSON.stringify(previous?.stations) !== JSON.stringify(stations))
    await collection.replaceOne({ _id: sessionId }, { sessionId, stations }, { upsert: true });
  return { ok: true };
}
export async function loadBoardControl(body: unknown, profile: UserProfile, inventoryOnly = false) {
  const scope = stationClaimSchema.parse(body);
  await requireStationClaim(scope.sessionId, scope.stationId, profile);
  const db = await getMongoDb();
  const inventory = await db
    .collection<BoardInventory>('passenger_board_inventory')
    .findOne({ _id: scope.sessionId });
  const groups = inventory?.stations.find((s) => s.stationId === scope.stationId)?.groups || [];
  if (inventoryOnly)
    return { groups, controls: [], automatic: null, clock: undefined, overrides: undefined };
  if (!groups.length)
    return { groups: [], controls: [], automatic: null, clock: undefined, overrides: undefined };
  const [controls, boards, storedOverrides] = await Promise.all([
    db
      .collection<BoardControlDocument>('passenger_board_controls')
      .find(scope, { projection: { history: 0 } })
      .toArray(),
    loadPassengerBoards(scope.sessionId, true),
    db
      .collection<BoardOverrideDocument>('passenger_board_overrides')
      .findOne(
        { _id: JSON.stringify([scope.sessionId, scope.stationId]) },
        { projection: { history: 0 } },
      ),
  ]);
  const overrides: BoardOverrides =
    storedOverrides?.operatingDate === boards.clock.date
      ? storedOverrides
      : { revision: storedOverrides?.revision || 0, operatingDate: boards.clock.date, entries: [] };
  const automatic = boards.stations.find((s) => s.stationId === scope.stationId) || null;
  const corrected = automatic && applyBoardOverrides(automatic, overrides, boards.clock.date);
  return {
    groups,
    controls: controls.map((stored) => {
      const control = dailyBoardControl(stored, boards.clock.date);
      const group = groups.find((group) => group.key === control.groupKey);
      const rows =
        corrected && group
          ? (group.mode === 'arrivals' ? corrected.arrivals : corrected.departures).filter(
              (row) => group.mode !== 'platform' || (!row.cancelled && row.track === group.track),
            )
          : [];
      return {
        ...control,
        selected: control.selected.filter((id) => rows.some((row) => row.id === id)),
        hidden: control.hidden.filter((id) => rows.some((row) => row.id === id)),
      };
    }),
    automatic,
    clock: boards.clock,
    overrides,
  };
}
export async function changeBoardControl(body: unknown, profile: UserProfile) {
  const input = boardCommandSchema.parse(body);
  const scope = { sessionId: input.sessionId, stationId: input.stationId };
  const view = await loadBoardControl(scope, profile);
  if (input.operatingDate && input.operatingDate !== view.clock?.date)
    throw new DisError(409, 'Prevádzkový deň sa zmenil. Obnovte údaje.');
  const group = view.groups.find((g) => g.key === input.control.groupKey);
  if (!group || !view.automatic) throw new DisError(409, 'Stanica nemá túto tabuľu.');
  const corrected = applyBoardOverrides(view.automatic, view.overrides, view.clock?.date);
  const source = (group.mode === 'arrivals' ? corrected.arrivals : corrected.departures).filter(
    (row) => group.mode !== 'platform' || (!row.cancelled && row.track === group.track),
  );
  if (
    [...input.control.selected, ...input.control.hidden].some(
      (id) => !source.some((row) => row.id === id),
    )
  )
    throw new DisError(409, 'Zoznam vlakov sa zmenil. Obnovte údaje.');
  if (
    new Set(input.control.selected).size !== input.control.selected.length ||
    input.control.selected.length > group.capacity
  )
    throw new DisError(400, 'Neplatný výber vlakov.');
  await requireStationClaim(scope.sessionId, scope.stationId, profile);
  const collection = (await getMongoDb()).collection<BoardControlDocument>(
    'passenger_board_controls',
  );
  const _id = JSON.stringify([scope.sessionId, scope.stationId, group.key]);
  const control = {
    ...input.control,
    revision: input.revision + 1,
    updatedBy: profile.userId,
    updatedAt: new Date().toISOString(),
    operatingDate: view.clock!.date,
  };
  try {
    const result = await collection.updateOne(
      { _id, revision: input.revision },
      { $set: { ...scope, ...control }, $push: { history: { $each: [control], $slice: -50 } } },
      { upsert: input.revision === 0 },
    );
    if (!result.matchedCount && !result.upsertedCount)
      throw new DisError(409, 'Ovládanie tabule sa zmenilo. Obnovte údaje.');
  } catch (error) {
    if ((error as { code?: number }).code === 11000)
      throw new DisError(409, 'Ovládanie tabule sa zmenilo. Obnovte údaje.');
    throw error;
  }
  return { ...view, controls: [...view.controls.filter((c) => c.groupKey !== group.key), control] };
}

export async function changeBoardFields(body: unknown, profile: UserProfile) {
  const command = boardFieldCommandSchema.parse(body);
  const scope = { sessionId: command.sessionId, stationId: command.stationId };
  const view = await loadBoardControl(scope, profile);
  if (command.operatingDate && command.operatingDate !== view.clock?.date)
    throw new DisError(409, 'Prevádzkový deň sa zmenil. Obnovte údaje.');
  if (!view.automatic || !view.clock || !view.overrides)
    throw new DisError(409, 'Stanica nemá priradené informačné tabule.');
  const rows = [...view.automatic.arrivals, ...view.automatic.departures];
  if (!rows.some((row) => row.id === command.rowId))
    throw new DisError(409, 'Zoznam vlakov sa zmenil. Obnovte údaje.');
  if (view.overrides.revision !== command.revision)
    throw new DisError(409, 'Ovládanie tabule sa zmenilo. Obnovte údaje.');
  let entries = view.overrides.entries.filter((entry) =>
    rows.some(
      (row) =>
        row.id === entry.rowId ||
        (entry.hidden && boardVisitId(row.id) === boardVisitId(entry.rowId)),
    ),
  );
  const existing = entries.find((entry) => entry.rowId === command.rowId);
  if (command.action === 'restore')
    entries = entries.map((entry) =>
      boardVisitId(entry.rowId) === boardVisitId(command.rowId)
        ? { ...entry, hidden: false }
        : entry,
    );
  else {
    entries = entries.filter((entry) => entry.rowId !== command.rowId);
    entries.push(
      command.action === 'hide'
        ? {
            rowId: command.rowId,
            track: existing?.track ?? null,
            delay: existing?.delay ?? null,
            hidden: true,
          }
        : {
            rowId: command.rowId,
            track: command.track,
            delay: command.delay,
            hidden: existing?.hidden,
          },
    );
  }
  entries = entries.filter((entry) => entry.track !== null || entry.delay !== null || entry.hidden);
  if (entries.length > 200) throw new DisError(400, 'Neplatný výber vlakov.');
  const overrides: BoardOverrides = {
    entries,
    operatingDate: view.clock.date,
    revision: command.revision + 1,
    updatedAt: new Date().toISOString(),
    updatedBy: profile.userId,
  };
  await requireStationClaim(scope.sessionId, scope.stationId, profile);
  try {
    const result = await (
      await getMongoDb()
    )
      .collection<BoardOverrideDocument>('passenger_board_overrides')
      .updateOne(
        { _id: JSON.stringify([scope.sessionId, scope.stationId]), revision: command.revision },
        {
          $set: { ...scope, ...overrides },
          $push: { history: { $each: [overrides], $slice: -50 } },
        },
        { upsert: command.revision === 0 },
      );
    if (!result.matchedCount && !result.upsertedCount)
      throw new DisError(409, 'Ovládanie tabule sa zmenilo. Obnovte údaje.');
  } catch (error) {
    if ((error as { code?: number }).code === 11000)
      throw new DisError(409, 'Ovládanie tabule sa zmenilo. Obnovte údaje.');
    throw error;
  }
  return { ...view, overrides };
}
