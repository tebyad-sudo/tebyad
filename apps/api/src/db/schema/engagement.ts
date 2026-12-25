import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  index,
  jsonb,
  pgEnum,
  pgTable,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { createdAt, id, updatedAt } from './_common.js';
import { users } from './identity.js';

/** SMS is the primary channel, web push secondary (architecture row 13). */
export const notificationChannel = pgEnum('notification_channel', ['sms', 'web_push', 'in_app']);
export const notificationStatus = pgEnum('notification_status', ['queued', 'sent', 'failed', 'read']);

export const notifications = pgTable(
  'notifications',
  {
    id: id(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    channel: notificationChannel('channel').notNull(),
    template: text('template').notNull(),
    payload: jsonb('payload'),
    status: notificationStatus('status').notNull().default('queued'),
    error: text('error'),
    createdAt: createdAt(),
    sentAt: timestamp('sent_at', { withTimezone: true }),
    readAt: timestamp('read_at', { withTimezone: true }),
  },
  (t) => [index('notifications_user_idx').on(t.userId, t.createdAt)],
);

export const pushSubscriptions = pgTable(
  'push_subscriptions',
  {
    id: id(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    endpoint: text('endpoint').notNull(),
    keys: jsonb('keys').notNull(),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('push_subscriptions_endpoint_uq').on(t.endpoint)],
);

export const ticketStatus = pgEnum('ticket_status', ['open', 'waiting_user', 'waiting_staff', 'closed']);

export const supportTickets = pgTable(
  'support_tickets',
  {
    id: id(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    subject: text('subject').notNull(),
    category: text('category'),
    status: ticketStatus('status').notNull().default('open'),
    assignedTo: uuid('assigned_to').references(() => users.id),
    /** CSAT: the user's 1-5 rating after the ticket is closed (reference spec §8.2). */
    rating: smallint('rating'),
    ratedAt: timestamp('rated_at', { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('support_tickets_status_idx').on(t.status, t.updatedAt), check('ticket_rating_range', sql`${t.rating} IS NULL OR ${t.rating} BETWEEN 1 AND 5`)],
);

/** Ticket conversation (finding 5: the reference schema had no message body). */
export const ticketMessages = pgTable(
  'ticket_messages',
  {
    id: id(),
    ticketId: uuid('ticket_id')
      .notNull()
      .references(() => supportTickets.id, { onDelete: 'cascade' }),
    authorUserId: uuid('author_user_id')
      .notNull()
      .references(() => users.id),
    isStaff: boolean('is_staff').notNull().default(false),
    body: text('body').notNull(),
    createdAt: createdAt(),
  },
  (t) => [index('ticket_messages_ticket_idx').on(t.ticketId, t.createdAt)],
);
