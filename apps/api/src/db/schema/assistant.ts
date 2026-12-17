import { boolean, index, integer, jsonb, pgEnum, pgTable, text, uuid } from 'drizzle-orm/pg-core';
import { createdAt, id } from './_common.js';
import { users } from './identity.js';

export const assistantStatus = pgEnum('assistant_status', ['answered', 'no_sources', 'not_grounded', 'error']);

/**
 * One row per AI assistant question (TASK-012). Only the REDACTED question is
 * stored (names/numbers removed before leaving the server, DEC-025). Used for the
 * daily quota, cost tracking and answer-quality review.
 */
export const assistantQueries = pgTable(
  'assistant_queries',
  {
    id: id(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    questionRedacted: text('question_redacted').notNull(),
    answer: text('answer'),
    /** article_chunks ids the answer cited, in citation order. */
    citedChunkIds: jsonb('cited_chunk_ids').$type<string[]>().notNull().default([]),
    status: assistantStatus('status').notNull(),
    model: text('model'),
    promptTokens: integer('prompt_tokens'),
    completionTokens: integer('completion_tokens'),
    latencyMs: integer('latency_ms'),
    helpful: boolean('helpful'),
    feedback: text('feedback'),
    createdAt: createdAt(),
  },
  (t) => [index('assistant_queries_user_created_idx').on(t.userId, t.createdAt)],
);
