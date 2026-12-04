import type { UserProfile } from '@/lib/dis/appwrite-client';
import { AppwriteException, type Models } from 'node-appwrite';
import { readRobloxGroupPersonnel } from '../roblox/group-personnel';
import { databaseId, disDatabase, listDocuments } from './appwrite';
import { allocatePersonnelCallsign, ensurePersonnelCallsigns } from './callsigns';

export async function importRobloxPersonnel(groupId: string, apply: boolean) {
  const roster = await readRobloxGroupPersonnel(groupId);
  const existing = await listDocuments<Models.Document & UserProfile>('profiles');
  const existingIds = new Set(existing.map((profile) => profile.$id));
  const existingById = new Map(existing.map((profile) => [profile.$id, profile]));
  let updated = 0;
  const missing = roster.filter((profile) => !existingIds.has(profile.userId));
  let created = 0,
    alreadyPresent = roster.length - missing.length;
  if (apply) {
    if (missing.length) await ensurePersonnelCallsigns();
    const db = disDatabase();
    for (const profile of roster) {
      const current = existingById.get(profile.userId);
      if (current) {
        const fields = {
          role: profile.role,
          robloxUserId: profile.robloxUserId,
          robloxUsername: profile.robloxUsername,
          robloxRoleName: profile.robloxRoleName,
          robloxRank: profile.robloxRank,
        };
        if (
          Object.entries(fields).some(
            ([key, value]) => current[key as keyof typeof fields] !== value,
          )
        ) {
          await db.updateDocument(databaseId, 'profiles', current.$id, fields);
          updated++;
        }
        continue;
      }
      try {
        await db.createDocument(databaseId, 'profiles', profile.userId, {
          ...profile,
          callsign: await allocatePersonnelCallsign(profile.userId, true),
        });
        created++;
      } catch (error) {
        if (!(error instanceof AppwriteException) || error.code !== 409) throw error;
        // A first login or another import may have created the profile meanwhile.
        alreadyPresent++;
      }
    }
  }
  return {
    eligible: roster.length,
    alreadyPresent,
    missing: missing.length,
    created,
    updated,
    applied: apply,
    roles: roster.reduce<Record<string, number>>((counts, profile) => {
      counts[profile.role] = (counts[profile.role] || 0) + 1;
      return counts;
    }, {}),
  };
}
