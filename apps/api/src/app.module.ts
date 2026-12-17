import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { ConfigModule } from './config/config.module.js';
import { ENV, type Env } from './config/env.js';
import { DatabaseModule } from './db/database.module.js';
import { AuditModule } from './modules/audit/audit.service.js';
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
import { MaintenanceModule } from './modules/maintenance/maintenance.module.js';
import { PaymentsModule } from './modules/payments/payments.module.js';
import { StorageModule } from './modules/storage/storage.js';
import { HealthModule } from './modules/health/health.module.js';
import { UsersModule } from './modules/users/users.module.js';
import { WalletModule } from './modules/wallet/wallet.module.js';

@Module({
  imports: [
    ConfigModule,
    DatabaseModule,
    AuditModule,
    JobsModule,
    StorageModule,
    ThrottlerModule.forRootAsync({
      inject: [ENV],
      useFactory: (env: Env) => ({
        // Per-IP limit for every route; OTP has its own per-mobile limits in the DB.
        // In-memory store: fine for one API instance; switch to a shared store before scaling out.
        throttlers: [{ name: 'default', ttl: 60_000, limit: env.RATE_LIMIT_PER_MINUTE }],
      }),
    }),
    HealthModule,
    AuthModule,
    UsersModule,
    ClinicalModule,
    BillingModule,
    WalletModule,
    ExamsModule,
    FlashcardsModule,
    PaymentsModule,
    CoursesModule,
    NotificationsModule,
    SupportModule,
    MaintenanceModule,
  ],
  providers: [
    // Order matters: rate limit -> authentication -> role check.
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_GUARD, useExisting: AuthGuard },
    { provide: APP_GUARD, useExisting: RolesGuard },
  ],
})
export class AppModule {}
