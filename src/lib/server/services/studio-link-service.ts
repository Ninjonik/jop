import { studioManifestSchema, validateStudioLinks } from '@/lib/station/studio-link';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { z } from 'zod';
import { DisError } from '../dis/appwrite';
import { studioLinkRepository } from '../repositories/studio-link-repository';

const hash = (value: string) => createHash('sha256').update(value).digest('hex');
export const studioBrowserCommandSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('create') }),
  z.object({ action: z.literal('status'), id: z.string().uuid() }),
  z.object({ action: z.literal('disconnect'), id: z.string().uuid() }),
  z.object({
    action: z.literal('update'),
    id: z.string().uuid(),
    revision: z.number().int().nonnegative(),
    manifest: studioManifestSchema,
  }),
]);
export const studioPluginCommandSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('pair'),
    code: z.string().regex(/^[A-Za-z0-9_-]{16}$/),
    placeId: z.string().regex(/^\d{1,20}$/),
    universeId: z.string().regex(/^\d{1,20}$/),
  }),
  z.object({
    action: z.literal('poll'),
    revision: z.number().int().min(-1),
    report: z
      .object({
        linked: z.array(z.string().max(300)).max(15000),
        selectedObjects: z.number().int().min(0).max(100000),
        issues: z.number().int().min(0).max(100000),
        dirty: z.boolean(),
      })
      .optional(),
  }),
]);
export const studioLinkService = {
  async browser(userId: string, command: z.infer<typeof studioBrowserCommandSchema>) {
    if (command.action === 'create') {
      const code = randomBytes(12).toString('base64url');
      const id = randomUUID();
      const pairUntil = new Date(Date.now() + 10 * 60_000);
      const expiresAt = new Date(Date.now() + 4 * 60 * 60_000);
      await studioLinkRepository.create({
        _id: id,
        userId,
        codeHash: hash(code),
        pairUntil,
        expiresAt,
        manifest: { pieces: [], selection: [] },
        revision: 0,
      });
      return {
        id,
        code,
        pairUntil: pairUntil.toISOString(),
        expiresAt: expiresAt.toISOString(),
        revision: 0,
      };
    }
    const record = await studioLinkRepository.forUser(command.id, userId);
    if (!record)
      throw new DisError(410, 'Prepojenie so Studiom vypršalo. Vytvorte nový párovací kód.');
    if (command.action === 'disconnect') {
      await studioLinkRepository.remove(command.id, userId);
      return { disconnected: true };
    }
    if (!record.tokenHash && record.pairUntil.getTime() <= Date.now())
      throw new DisError(410, 'Prepojenie so Studiom vypršalo. Vytvorte nový párovací kód.');
    if (command.action === 'update') {
      validateStudioLinks(command.manifest.selection, command.manifest.pieces);
      if (
        record.tokenHash &&
        ((command.manifest.placeId && command.manifest.placeId !== record.placeId) ||
          (command.manifest.universeId && command.manifest.universeId !== record.universeId))
      )
        throw new DisError(
          409,
          'Vybrané koľajisko patrí inému Roblox place. Otvorte správne place alebo zmeňte plán.',
        );
      const updated = await studioLinkRepository.update(
        command.id,
        userId,
        command.manifest,
        command.revision,
      );
      if (!updated) throw new DisError(409, 'Výber sa medzičasom zmenil. Zopakujte odoslanie.');
      return { revision: updated.revision };
    }
    return {
      paired: !!record.tokenHash,
      connected: !!record.report && Date.now() - Date.parse(record.report.receivedAt) < 10000,
      placeId: record.placeId,
      universeId: record.universeId,
      revision: record.revision,
      report: record.report ?? null,
    };
  },
  async plugin(request: Request, command: z.infer<typeof studioPluginCommandSchema>) {
    if (command.action === 'pair') {
      const token = randomBytes(32).toString('base64url');
      const record = await studioLinkRepository.claim(
        hash(command.code),
        hash(token),
        command.placeId,
        command.universeId,
      );
      if (!record) throw new DisError(401, 'Párovací kód je neplatný, použitý alebo vypršal.');
      return { token, expiresAt: record.expiresAt.toISOString() };
    }
    const token = request.headers.get('authorization')?.match(/^Bearer ([A-Za-z0-9_-]{43})$/)?.[1];
    const record = token
      ? await studioLinkRepository.forPlugin(hash(token), command.revision)
      : null;
    if (!record) throw new DisError(401, 'Prepojenie vypršalo. Spárujte Studio znova.');
    if (command.report)
      await studioLinkRepository.report(record._id, command.revision, {
        ...command.report,
        receivedAt: new Date().toISOString(),
      });
    return {
      revision: record.revision,
      ...(record.revision !== command.revision ? { manifest: record.manifest } : {}),
    };
  },
};
