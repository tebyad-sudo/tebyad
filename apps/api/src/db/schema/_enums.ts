import { pgEnum } from 'drizzle-orm/pg-core';

/** How a user got access to a subscription period or a course. Shared by billing and courses. */
export const accessSource = pgEnum('access_source', ['trial', 'purchase', 'wallet_purchase', 'legacy_import', 'admin_grant']);
