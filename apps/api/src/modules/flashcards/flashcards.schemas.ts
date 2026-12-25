import { z } from 'zod';

export const reviewBatchSchema = z.object({
  /** Account the reviews were made in; refused when somebody else is logged in on the device now. */
  userId: z.uuid().optional(),
  reviews: z
    .array(
      z.object({
        /** Generated on the device (e.g. crypto.randomUUID()); makes uploads idempotent. */
        clientReviewId: z.string().min(8).max(64),
        cardId: z.uuid(),
        grade: z.number().int().min(0).max(5),
        reviewedAt: z.iso.datetime({ offset: true }),
      }),
    )
    .min(1)
    .max(500),
});
export type ReviewBatch = z.infer<typeof reviewBatchSchema>;

export const studyQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(200).default(50),
  newLimit: z.coerce.number().int().min(0).max(200).default(20),
});

export const cardsPageQuerySchema = z.object({
  after: z.coerce.number().int().min(-1).default(-1),
  limit: z.coerce.number().int().min(1).max(500).default(200),
});

export const sinceQuerySchema = z.object({ since: z.iso.datetime({ offset: true }) });

export const deckUpdateSchema = z.object({
  title: z.string().trim().min(1).max(200),
  description: z.string().trim().max(2000).nullable().optional(),
  isPublished: z.boolean(),
  /** «منبع» shown on the deck page. */
  source: z.string().trim().max(300).nullable().optional(),
});
export type DeckUpdate = z.infer<typeof deckUpdateSchema>;

export const importBodySchema = z.object({
  /** Re-import into an existing deck (cards matched by Anki GUID). */
  deckId: z.uuid().optional(),
  title: z.string().trim().min(1).max(200).optional(),
});
