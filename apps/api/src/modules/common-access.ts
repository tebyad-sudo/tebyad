import { HttpStatus, Injectable } from '@nestjs/common';
import { and, eq, sql, type SQL } from 'drizzle-orm';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';
import { ApiError } from '../common/errors.js';
import { InjectDb, type Db } from '../db/database.module.js';
import { productEntitlements, products } from '../db/schema/index.js';
import { UsersService } from './users/users.service.js';

export type AccessReason = 'free' | 'subscription' | 'owned';
export interface ProductAccess {
  canUse: boolean;
  reason: AccessReason | null;
  /** End of the user's own access (owned), null = permanent or not owned. */
  endsAt: Date | null;
}

/**
 * The one place that decides who may open what (DEC-066, ADR-0015).
 *
 *   free product                          → everyone logged in
 *   owned (entitlement not expired)       → always, whatever the mode (bought, granted, legacy)
 *   subscription / subscription_or_purchase + active period → yes
 *   otherwise                             → 402
 */
@Injectable()
export class AccessService {
  constructor(
    private readonly users: UsersService,
    @InjectDb() private readonly db: Db,
  ) {}

  async isActive(userId: string): Promise<boolean> {
    return (await this.users.currentAccess(userId)).active;
  }

  async requireActive(userId: string): Promise<void> {
    if (!(await this.isActive(userId))) {
      throw new ApiError(HttpStatus.PAYMENT_REQUIRED, 'SUBSCRIPTION_REQUIRED', 'برای استفاده از این بخش اشتراک فعال لازم است');
    }
  }

  async productAccess(userId: string, productId: string): Promise<ProductAccess> {
    const [row] = await this.db
      .select({ mode: products.accessMode, endsAt: productEntitlements.endsAt, owned: productEntitlements.userId })
      .from(products)
      .leftJoin(productEntitlements, and(eq(productEntitlements.productId, products.id), eq(productEntitlements.userId, userId)))
      .where(eq(products.id, productId));
    if (!row) return { canUse: false, reason: null, endsAt: null };
    if (row.mode === 'free') return { canUse: true, reason: 'free', endsAt: null };
    if (row.owned && (row.endsAt === null || row.endsAt > new Date())) return { canUse: true, reason: 'owned', endsAt: row.endsAt };
    if ((row.mode === 'subscription' || row.mode === 'subscription_or_purchase') && (await this.isActive(userId))) {
      return { canUse: true, reason: 'subscription', endsAt: null };
    }
    return { canUse: false, reason: null, endsAt: row.owned ? row.endsAt : null };
  }

  async requireProduct(userId: string, productId: string): Promise<void> {
    if (!(await this.productAccess(userId, productId)).canUse) {
      throw new ApiError(HttpStatus.PAYMENT_REQUIRED, 'ACCESS_REQUIRED', 'برای استفاده از این بخش اشتراک فعال یا خرید آن لازم است');
    }
  }

  /**
   * SQL condition "this user may open the product in `productId`", for lists and
   * batch checks. `active` = the user's subscription state, computed once by the caller.
   */
  usableSql(userId: string, active: boolean, productId: AnyPgColumn | SQL): SQL {
    return sql`EXISTS (
      SELECT 1 FROM ${products} p WHERE p.id = ${productId} AND (
        p.access_mode = 'free'
        OR (${active} AND p.access_mode IN ('subscription', 'subscription_or_purchase'))
        OR EXISTS (SELECT 1 FROM ${productEntitlements} e WHERE e.product_id = p.id AND e.user_id = ${userId} AND (e.ends_at IS NULL OR e.ends_at > now()))
      ))`;
  }
}
