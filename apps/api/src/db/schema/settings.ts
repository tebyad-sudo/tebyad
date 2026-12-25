import { jsonb, pgTable, text, uuid } from 'drizzle-orm/pg-core';
import { updatedAt } from './_common.js';
import { users } from './identity.js';

/**
 * Business values the owner changes from the admin panel without a deploy
 * (DEC-070). Missing keys fall back to the env defaults (config/env.ts).
 */
export const appSettings = pgTable('app_settings', {
  key: text('key').primaryKey(),
  value: jsonb('value').notNull(),
  updatedBy: uuid('updated_by').references(() => users.id),
  updatedAt: updatedAt(),
});
