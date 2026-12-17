import { bigint, customType, timestamp, uuid } from 'drizzle-orm/pg-core';

/** Primary key: UUID v7-like ordering is not needed at this scale; gen_random_uuid() is fine. */
export const id = () => uuid('id').primaryKey().defaultRandom();

export const createdAt = () => timestamp('created_at', { withTimezone: true }).notNull().defaultNow();

/**
 * `updated_at` is maintained by the ORM on every update through Drizzle
 * (`$onUpdate`). Raw SQL updates must set it themselves.
 */
export const updatedAt = () =>
  timestamp('updated_at', { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date());

/** Money in Iranian Rial, integer only (see packages/shared/src/money.ts). */
export const rial = (name: string) => bigint(name, { mode: 'bigint' });

export const tsvector = customType<{ data: string }>({
  dataType() {
    return 'tsvector';
  },
});

/** bge-m3 dense vectors (architecture row 8). */
export const EMBEDDING_DIMENSIONS = 1024;
