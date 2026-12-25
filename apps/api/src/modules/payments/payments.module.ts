import { Module } from '@nestjs/common';
import { WalletModule } from '../wallet/wallet.module.js';
import { AdminBillingService } from './admin-billing.service.js';
import { gatewayProvider } from './gateway-provider.js';
import { AdminBillingController, PaymentsController } from './payments.controller.js';
import { PaymentsService } from './payments.service.js';
import { ReconcileService } from './reconcile.service.js';

@Module({
  imports: [WalletModule],
  controllers: [PaymentsController, AdminBillingController],
  providers: [gatewayProvider, PaymentsService, AdminBillingService, ReconcileService],
  exports: [PaymentsService],
})
export class PaymentsModule {}
