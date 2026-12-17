import { Module } from '@nestjs/common';
import { ConfigModule } from './config/config.module.js';
import { DatabaseModule } from './db/database.module.js';
import { AuthModule } from './modules/auth/auth.module.js';
import { BillingModule } from './modules/billing/billing.module.js';
import { ClinicalModule } from './modules/clinical/clinical.module.js';
import { HealthModule } from './modules/health/health.module.js';
import { UsersModule } from './modules/users/users.module.js';
import { WalletModule } from './modules/wallet/wallet.module.js';

@Module({
  imports: [ConfigModule, DatabaseModule, HealthModule, AuthModule, UsersModule, ClinicalModule, BillingModule, WalletModule],
})
export class AppModule {}
