import { HttpStatus, Injectable } from '@nestjs/common';
import { ApiError } from '../common/errors.js';
import { UsersService } from './users/users.service.js';

/**
 * Paid-content gate. Today every paid module requires an active period
 * (trial, purchase, legacy or admin grant). Which parts are free is open (Q-016);
 * when decided, change it here only.
 */
@Injectable()
export class AccessService {
  constructor(private readonly users: UsersService) {}

  async requireActive(userId: string): Promise<void> {
    const access = await this.users.currentAccess(userId);
    if (!access.active) {
      throw new ApiError(HttpStatus.PAYMENT_REQUIRED, 'SUBSCRIPTION_REQUIRED', 'برای استفاده از این بخش اشتراک فعال لازم است');
    }
  }
}
