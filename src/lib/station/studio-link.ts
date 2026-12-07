import { z } from 'zod';
import { ahConfiguration } from './automatic-block';
import { stationIdSchema } from './domain';
import { isSwitchPieceType, isTrackCrossingPieceType, type StationLayout } from './layout';
import type { TileCatalog } from './tile-types';

export const studioLinkSchema = z
  .object({
    stationId: stationIdSchema.transform((id) => id.toLowerCase()),
    pieceId: z.string().min(1).max(128),
    traversalState: z.string().min(1).max(80).optional(),
    ahSection: z.enum(['whole', 'near', 'far']).optional(),
    signalRole: z.literal('distant').optional(),
  })
  .strict();
export type StudioLink = z.infer<typeof studioLinkSchema>;

export const studioPieceSchema = z.object({
  stationId: stationIdSchema,
  pieceId: z.string().min(1).max(128),
  label: z.string().max(200),
  type: z.string().max(80),
  traversals: z.array(z.string().max(80)).max(32),
  capabilities: z
    .object({
      occupation: z.boolean(),
      signal: z.boolean(),
      switch: z.boolean(),
      levelCrossing: z.boolean(),
    })
    .optional(),
  ahArrangement: z.enum(['single', 'split']).optional(),
});
export type StudioPiece = z.infer<typeof studioPieceSchema>;
export const studioManifestSchema = z.object({
  pieces: z.array(studioPieceSchema).max(15000),
  selection: z.array(studioLinkSchema).max(500),
  placeId: z
    .string()
    .regex(/^\d{1,20}$/)
    .optional(),
  universeId: z
    .string()
    .regex(/^\d{1,20}$/)
    .optional(),
});
export type StudioManifest = z.infer<typeof studioManifestSchema>;

export function studioPieceKey(link: Pick<StudioLink, 'stationId' | 'pieceId'>) {
  return `${link.stationId}/${link.pieceId}`;
}

export function describeStudioLayout(
  stationId: string,
  layout: StationLayout,
  tiles: TileCatalog,
): StudioPiece[] {
  return Object.entries(layout.pieces)
    .filter(([, piece]) => piece.type !== 'filler')
    .map(([pieceId, piece]) => {
      const traversal = tiles[piece.type]?.traversable;
      const ah = ahConfiguration(piece);
      return {
        stationId: stationId.trim().toLowerCase(),
        pieceId,
        type: piece.type,
        label:
          Object.values(piece.state.texts).filter(Boolean).join(' · ') ||
          piece.trackLabel ||
          piece.type,
        traversals: traversal && typeof traversal === 'object' ? Object.keys(traversal) : [],
        capabilities: {
          occupation: !!piece.state.groups.occupation,
          signal: !!piece.state.groups.signal,
          switch: isSwitchPieceType(piece.type),
          levelCrossing: isTrackCrossingPieceType(piece.type),
        },
        ...(ah ? { ahArrangement: ah.arrangement } : {}),
      };
    });
}

/** Shared by clipboard authoring and the Studio transport. No runtime state is changed. */
export function validateStudioLinks(links: StudioLink[], pieces: StudioPiece[]) {
  const catalogue = new Map(pieces.map((piece) => [studioPieceKey(piece), piece]));
  for (const link of links) {
    const piece = catalogue.get(studioPieceKey(link));
    if (!piece) throw new Error('Vybraný prvok nie je v načítanom pláne.');
    if (link.traversalState && !piece.traversals.includes(link.traversalState))
      throw new Error('Vybraný priechod nepatrí k tomuto prvku.');
    if (
      link.ahSection &&
      (!piece.ahArrangement || (piece.ahArrangement === 'single') !== (link.ahSection === 'whole'))
    )
      throw new Error('Vyberte rolu zodpovedajúcu počtu traťových oddielov a návestidlu AH.');
    if (link.signalRole && piece.type !== 'lineblockAhSig')
      throw new Error('Samostatná predzvesť vyžaduje oddielové návestidlo AH.');
  }
}
