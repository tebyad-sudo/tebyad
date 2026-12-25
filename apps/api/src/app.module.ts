import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { ConfigModule } from './config/config.module.js';
import { ENV, type Env } from './config/env.js';
import { DatabaseModule, PG_POOL } from './db/database.module.js';
import { PgThrottlerStorage } from './modules/ratelimit/pg-throttler-storage.js';
import type { Pool } from 'pg';
import { AuditModule } from './modules/audit/audit.service.js';
import { AdminModule } from './modules/admin/admin.module.js';
import { AssistantModule } from './modules/assistant/assistant.module.js';
import { CatalogModule } from './modules/catalog/catalog.module.js';
import { CalculatorsModule } from './modules/calculators/calculators.module.js';
import { MonitoringModule } from './modules/monitoring/monitoring.module.js';
import { JobsModule } from './modules/jobs/jobs.service.js';
import { AuthGuard } from './modules/auth/auth.guard.js';
import { AuthModule } from './modules/auth/auth.module.js';
import { RolesGuard } from './modules/auth/roles.js';
import { BillingModule } from './modules/billing/billing.module.js';
import { ClinicalModule } from './modules/clinical/clinical.module.js';
import { ExamsModule } from './modules/exams/exams.module.js';
import { FlashcardsModule } from './modules/flashcards/flashcards.module.js';
import { CoursesModule } from './modules/courses/courses.module.js';
import { NotificationsModule } from './modules/notifications/notifications.module.js';
import { SupportModule } from './modules/support/support.module.js';
import { KpiModule } from './modules/kpi/kpi.module.js';
import { LoyaltyModule } from './modules/loyalty/loyalty.module.js';
import { DeskModule } from './modules/desk/desk.module.js';
import { ChangeMobileModule } from './modules/account/change-mobile.module.js';
import { MaintenanceModule } from './modules/maintenance/maintenance.module.js';
import { PaymentsModule } from './modules/payments/payments.module.js';
import { LegacyModule } from './modules/legacy/legacy-media.controller.js';
import { SettingsAdminModule } from './modules/settings/settings.controller.js';
import { SettingsModule } from './modules/settings/settings.service.js';
import { StorageModule } from './modules/storage/storage.js';
import { HealthModule } from './modules/health/health.module.js';
import { UsersModule } from './modules/users/users.module.js';
import { WalletModule } from './modules/wallet/wallet.module.js';

@Module({
  imports: [
    ConfigModule,
    DatabaseModule,
    AuditModule,
    MonitoringModule,
    JobsModule,
    StorageModule,
    SettingsModule,
    SettingsAdminModule,
    ThrottlerModule.forRootAsync({
      inject: [ENV, PG_POOL],
      useFactory: (env: Env, pool: Pool) => ({
        // Per-IP limit for every route; OTP has its own per-mobile limits in the DB.
        // "postgres" shares counters between API instances (TASK-016); "memory" is per process.
        throttlers: [{ name: 'default', ttl: 60_000, limit: env.RATE_LIMIT_PER_MINUTE }],
        ...(env.RATE_LIMIT_STORE === 'postgres' ? { storage: new PgThrottlerStorage(pool) } : {}),
      }),
    }),
    HealthModule,
    LegacyModule,
    AuthModule,
    UsersModule,
    ClinicalModule,
    BillingModule,
    WalletModule,
    ExamsModule,
    FlashcardsModule,
    PaymentsModule,
    CoursesModule,
    CatalogModule,
    NotificationsModule,
    SupportModule,
    KpiModule,
    LoyaltyModule,
    DeskModule,
    ChangeMobileModule,
    MaintenanceModule,
    AdminModule,
    AssistantModule,
    CalculatorsModule,
  ],
  providers: [
    // Order matters: rate limit -> authentication -> role check.
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_GUARD, useExisting: AuthGuard },
    { provide: APP_GUARD, useExisting: RolesGuard },
  ],
})
export class AppModule {}
