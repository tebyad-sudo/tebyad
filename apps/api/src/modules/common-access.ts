import { HttpStatus, Injectable } from '@nestjs/common';
import { and, eq } from 'drizzle-orm';
import { InjectDb, type Db } from '../db/database.module.js';
import { flashcardDeckGrants } from '../db/schema/index.js';
import { ApiError } from '../common/errors.js';
import { UsersService } from './users/users.service.js';

/**
 * Paid-content gate. Today every paid module requires an active period
 * (trial, purchase, legacy or admin grant). Which parts are free is open (Q-016);
 * when decided, change it here only.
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

  /**
   * A flashcard deck opens with an active period, or permanently when the person
   * owns the deck (bought it one by one in the previous system, DEC-060).
   */
  async requireDeck(userId: string, deckId: string): Promise<void> {
    if (await this.isActive(userId)) return;
    const [grant] = await this.db
      .select({ d: flashcardDeckGrants.deckId })
      .from(flashcardDeckGrants)
      .where(and(eq(flashcardDeckGrants.userId, userId), eq(flashcardDeckGrants.deckId, deckId)));
    if (!grant) throw new ApiError(HttpStatus.PAYMENT_REQUIRED, 'SUBSCRIPTION_REQUIRED', 'برای استفاده از این بخش اشتراک فعال لازم است');
  }

  /** Decks the person owns outright (null = everything, because a period is active). */
  async ownedDecksUnlessActive(userId: string): Promise<string[] | null> {
    if (await this.isActive(userId)) return null;
    const rows = await this.db.select({ d: flashcardDeckGrants.deckId }).from(flashcardDeckGrants).where(eq(flashcardDeckGrants.userId, userId));
    return rows.map((r) => r.d);
  }

  async requireActive(userId: string): Promise<void> {
    const access = await this.users.currentAccess(userId);
    if (!access.active) {
      throw new ApiError(HttpStatus.PAYMENT_REQUIRED, 'SUBSCRIPTION_REQUIRED', 'برای استفاده از این بخش اشتراک فعال لازم است');
    }
  }
}
