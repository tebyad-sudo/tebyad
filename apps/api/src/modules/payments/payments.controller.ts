import { Body, Controller, Get, Headers, HttpCode, HttpStatus, Param, Post, Put, Query, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { ApiError } from '../../common/errors.js';
import { clientIp } from '../../common/request-info.js';
import { InjectDb, type Db } from '../../db/database.module.js';
import { utmTouches } from '../../db/schema/index.js';
import { type AuthContext, CurrentAuth, Public } from '../auth/auth.guard.js';
import { Roles } from '../auth/roles.js';
import { AdminBillingService } from './admin-billing.service.js';
import {
  type CheckoutDto,
  checkoutSchema,
  type DiscountInput,
  discountSchema,
  grantSchema,
  paymentsQuerySchema,
  planCreateSchema,
  planUpdateSchema,
  priceSchema,
  utmSchema,
} from './payments.schemas.js';
import { PaymentsService } from './payments.service.js';
import { ReconcileService } from './reconcile.service.js';

/** First-party cookie that links pre-login UTM touches to the later purchase (DEC-054). */
export const ANON_COOKIE = 'tebyad_aid';

@Controller()
export class PaymentsController {
  constructor(
    private readonly svc: PaymentsService,
    @InjectDb() private readonly db: Db,
  ) {}

  /**
   * Starts a purchase. Send a unique `Idempotency-Key` header per purchase attempt;
   * retrying with the same key returns the same payment instead of creating another.
   */
  @Post('payments/checkout')
  checkout(
    @CurrentAuth() auth: AuthContext,
    @Req() req: Request,
    @Headers('idempotency-key') key: string | undefined,
    @Body({ schema: checkoutSchema }) dto: CheckoutDto,
  ) {
    if (!key || !/^[A-Za-z0-9_-]{8,64}$/.test(key)) {
      throw new ApiError(HttpStatus.BAD_REQUEST, 'IDEMPOTENCY_KEY_REQUIRED', 'شناسه یکتای درخواست (Idempotency-Key) لازم است');
    }
    const anon = (req.cookies as Record<string, string> | undefined)?.[ANON_COOKIE] ?? null;
    return this.svc.checkout(auth.userId, dto, { idempotencyKey: key, anonymousId: anon });
  }

  /** The gateway sends the user's browser here (GET or POST depending on provider). */
  @Public()
  @Get('payments/callback')
  async callbackGet(@Query() query: Record<string, string>, @Res() res: Response) {
    res.redirect(303, this.svc.resultUrl(await this.svc.handleCallback(query)));
  }

  @Public()
  @Post('payments/callback')
  async callbackPost(@Query() query: Record<string, string>, @Body() body: Record<string, string>, @Res() res: Response) {
    res.redirect(303, this.svc.resultUrl(await this.svc.handleCallback({ ...query, ...body })));
  }

  @Get('payments/:id')
  get(@CurrentAuth() auth: AuthContext, @Param('id', { schema: z.uuid() }) id: string) {
    return this.svc.getOwn(auth.userId, id);
  }

  @Get('me/payments')
  mine(@CurrentAuth() auth: AuthContext) {
    return this.svc.listOwn(auth.userId);
  }

  /** Records a marketing touch (landing page with utm_* params). Works before login. */
  @Public()
  @Post('utm')
  @HttpCode(HttpStatus.NO_CONTENT)
  async utm(@Req() req: Request, @Body({ schema: utmSchema }) dto: z.infer<typeof utmSchema>) {
    const userId = req.auth?.userId ?? null;
    await this.db.insert(utmTouches).values({ ...dto, userId });
  }
}

@Controller('admin')
@Roles('finance_admin')
export class AdminBillingController {
  constructor(
    private readonly svc: AdminBillingService,
    private readonly reconcile: ReconcileService,
  ) {}

  private actor(auth: AuthContext, req: Request) {
    return { userId: auth.userId, ip: clientIp(req) };
  }

  @Get('plans')
  plans() {
    return this.svc.listPlans();
  }

  @Post('plans')
  createPlan(@CurrentAuth() auth: AuthContext, @Req() req: Request, @Body({ schema: planCreateSchema }) dto: z.infer<typeof planCreateSchema>) {
    return this.svc.createPlan(dto, this.actor(auth, req));
  }

  @Put('plans/:id')
  updatePlan(
    @CurrentAuth() auth: AuthContext,
    @Req() req: Request,
    @Param('id', { schema: z.uuid() }) id: string,
    @Body({ schema: planUpdateSchema }) dto: z.infer<typeof planUpdateSchema>,
  ) {
    return this.svc.updatePlan(id, dto, this.actor(auth, req));
  }

  @Post('plans/:id/prices')
  price(@CurrentAuth() auth: AuthContext, @Req() req: Request, @Param('id', { schema: z.uuid() }) id: string, @Body({ schema: priceSchema }) dto: z.infer<typeof priceSchema>) {
    return this.svc.setPrice(id, dto.priceRial, this.actor(auth, req));
  }

  @Get('renewal-funnel')
  renewalFunnel(@Query({ schema: z.object({ days: z.coerce.number().int().min(1).max(365).default(30) }) }) q: { days: number }) {
    return this.svc.renewalFunnelStats(q.days);
  }

  @Get('discount-codes')
  discounts() {
    return this.svc.listDiscounts();
  }

  @Post('discount-codes')
  createDiscount(@CurrentAuth() auth: AuthContext, @Req() req: Request, @Body({ schema: discountSchema }) dto: DiscountInput) {
    return this.svc.createDiscount(dto, this.actor(auth, req));
  }

  @Put('discount-codes/:id')
  updateDiscount(@CurrentAuth() auth: AuthContext, @Req() req: Request, @Param('id', { schema: z.uuid() }) id: string, @Body({ schema: discountSchema }) dto: DiscountInput) {
    return this.svc.updateDiscount(id, dto, this.actor(auth, req));
  }

  @Get('payments')
  payments(@Query({ schema: paymentsQuerySchema }) q: z.infer<typeof paymentsQuerySchema>) {
    return this.svc.listPayments(q);
  }

  @Post('users/:id/grants')
  grant(@CurrentAuth() auth: AuthContext, @Req() req: Request, @Param('id', { schema: z.uuid() }) id: string, @Body({ schema: grantSchema }) dto: z.infer<typeof grantSchema>) {
    return this.svc.grant(id, dto.days, dto.note, this.actor(auth, req));
  }

  @Post('finance/reconcile')
  @HttpCode(HttpStatus.OK)
  runReconcile() {
    return this.reconcile.run();
  }
}
