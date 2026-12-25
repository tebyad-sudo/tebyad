import { Controller, Get, Module } from '@nestjs/common';
import { type AuthContext, CurrentAuth } from '../auth/auth.guard.js';
import { LedgerService } from './ledger.service.js';

@Controller('me/wallet')
export class WalletController {
  constructor(private readonly ledger: LedgerService) {}

  @Get()
  async balance(@CurrentAuth() auth: AuthContext) {
    return { balanceRial: (await this.ledger.balanceRial(auth.userId)).toString() };
  }
}

@Module({
  controllers: [WalletController],
  providers: [LedgerService],
  exports: [LedgerService],
})
export class WalletModule {}
