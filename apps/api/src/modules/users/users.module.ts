import { Module } from '@nestjs/common';
import { UsersController } from './users.controller.js';
import { UsersService } from './users.service.js';
import { AccessService } from '../common-access.js';
import { WalletModule } from '../wallet/wallet.module.js';

@Module({
  imports: [WalletModule],
  controllers: [UsersController],
  providers: [UsersService, AccessService],
  exports: [UsersService, AccessService],
})
export class UsersModule {}
