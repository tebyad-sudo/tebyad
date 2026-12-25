import { Body, Controller, Get, HttpStatus, Injectable, Module, Param, Post, Put, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
import { and, asc, desc, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { ApiError } from '../../common/errors.js';
import { clientIp } from '../../common/request-info.js';
import { sanitizePlain } from '../../common/sanitize.js';
import { InjectDb, type Db } from '../../db/database.module.js';
import { supportTickets, ticketMessages, users } from '../../db/schema/index.js';
import { AuditService } from '../audit/audit.service.js';
import { type AuthContext, CurrentAuth } from '../auth/auth.guard.js';
import { Roles } from '../auth/roles.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { SettingsService } from '../settings/settings.service.js';

const body = z.string().trim().min(2).max(5000);
const createSchema = z.object({ subject: z.string().trim().min(3).max(150), category: z.enum(['account', 'payment', 'content', 'technical', 'other']).default('other'), body });
const messageSchema = z.object({ body });
const ratingSchema = z.object({ rating: z.number().int().min(1).max(5) });
const staffUpdateSchema = z.object({ status: z.enum(['open', 'waiting_user', 'waiting_staff', 'closed']), assignedTo: z.uuid().nullable().optional() });
const listSchema = z.object({
  status: z.enum(['open', 'waiting_user', 'waiting_staff', 'closed']).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(30),
});
/** Open tickets per user, to stop flooding. */
const MAX_OPEN_TICKETS = 5;

/** Support tickets: plain text only (sanitized), conversation per ticket, SMS on staff reply. */
@Injectable()
export class SupportService {
  constructor(
    @InjectDb() private readonly db: Db,
    private readonly notifications: NotificationsService,
    private readonly audit: AuditService,
    private readonly settings: SettingsService,
  ) {}

  async create(userId: string, dto: z.infer<typeof createSchema>) {
    const [open] = await this.db
      .select({ n: sql<number>`count(*)::int` })
      .from(supportTickets)
      .where(and(eq(supportTickets.userId, userId), sql`${supportTickets.status} <> 'closed'`));
    if (open!.n >= MAX_OPEN_TICKETS) throw new ApiError(HttpStatus.TOO_MANY_REQUESTS, 'TOO_MANY_TICKETS', 'تعداد تیکت‌های باز شما زیاد است؛ لطفاً منتظر پاسخ بمانید');
    const ticket = await this.db.transaction(async (tx) => {
      const [t] = await tx.insert(supportTickets).values({ userId, subject: sanitizePlain(dto.subject), category: dto.category, status: 'waiting_staff' }).returning();
      await tx.insert(ticketMessages).values({ ticketId: t!.id, authorUserId: userId, body: sanitizePlain(dto.body) });
      return t!;
    });
    // Instant alert to support agents (reference spec §8); in-app always, SMS when switched on.
    const channels = (await this.settings.get()).supportNewTicketSms ? (['in_app', 'sms'] as const) : (['in_app'] as const);
    await this.notifications.alertStaff(['support_agent'], 'support_new_ticket', { key: `ticket:${ticket.id}`, subject: ticket.subject, ticketId: ticket.id }, [...channels]);
    return ticket;
  }

  listOwn(userId: string) {
    return this.db.select().from(supportTickets).where(eq(supportTickets.userId, userId)).orderBy(desc(supportTickets.updatedAt)).limit(100);
  }

  private async ticket(id: string, ownerId?: string) {
    const [t] = await this.db
      .select()
      .from(supportTickets)
      .where(ownerId ? and(eq(supportTickets.id, id), eq(supportTickets.userId, ownerId)) : eq(supportTickets.id, id));
    if (!t) throw new ApiError(HttpStatus.NOT_FOUND, 'TICKET_NOT_FOUND', 'تیکت پیدا نشد');
    return t;
  }

  async get(id: string, ownerId?: string) {
    const t = await this.ticket(id, ownerId);
    const messages = await this.db
      .select({ id: ticketMessages.id, body: ticketMessages.body, isStaff: ticketMessages.isStaff, createdAt: ticketMessages.createdAt })
      .from(ticketMessages)
      .where(eq(ticketMessages.ticketId, id))
      .orderBy(asc(ticketMessages.createdAt));
    return { ...t, messages };
  }

  async userReply(userId: string, id: string, text: string) {
    const t = await this.ticket(id, userId);
    if (t.status === 'closed') throw new ApiError(HttpStatus.CONFLICT, 'TICKET_CLOSED', 'این تیکت بسته شده است؛ تیکت جدید ثبت کنید');
    await this.db.insert(ticketMessages).values({ ticketId: id, authorUserId: userId, body: sanitizePlain(text) });
    await this.db.update(supportTickets).set({ status: 'waiting_staff' }).where(eq(supportTickets.id, id));
    return this.get(id, userId);
  }

  async close(userId: string, id: string) {
    await this.ticket(id, userId);
    await this.db.update(supportTickets).set({ status: 'closed' }).where(eq(supportTickets.id, id));
    return { ok: true };
  }

  /**
   * CSAT (reference spec §8.2): the user rates the answer 1-5, once, after support
   * has replied. Feeds the support KPI "rating".
   */
  async rate(userId: string, id: string, rating: number) {
    const t = await this.ticket(id, userId);
    if (t.rating !== null) throw new ApiError(HttpStatus.CONFLICT, 'TICKET_ALREADY_RATED', 'به این تیکت قبلاً امتیاز داده‌اید');
    const [staff] = await this.db
      .select({ id: ticketMessages.id })
      .from(ticketMessages)
      .where(and(eq(ticketMessages.ticketId, id), eq(ticketMessages.isStaff, true)))
      .limit(1);
    if (!staff) throw new ApiError(HttpStatus.CONFLICT, 'TICKET_NOT_ANSWERED', 'پس از پاسخ پشتیبانی می‌توانید امتیاز بدهید');
    await this.db.update(supportTickets).set({ rating, ratedAt: new Date() }).where(eq(supportTickets.id, id));
    return { ok: true, rating };
  }

  // staff
  async list(q: z.infer<typeof listSchema>) {
    return this.db
      .select({ t: supportTickets, mobile: users.mobile })
      .from(supportTickets)
      .innerJoin(users, eq(users.id, supportTickets.userId))
      .where(q.status ? eq(supportTickets.status, q.status) : undefined)
      .orderBy(asc(supportTickets.updatedAt))
      .limit(q.pageSize)
      .offset((q.page - 1) * q.pageSize)
      .then((rows) => rows.map((r) => ({ ...r.t, mobile: r.mobile })));
  }

  async staffReply(staffId: string, id: string, text: string) {
    const t = await this.ticket(id);
    await this.db.insert(ticketMessages).values({ ticketId: id, authorUserId: staffId, isStaff: true, body: sanitizePlain(text) });
    await this.db.update(supportTickets).set({ status: 'waiting_user', assignedTo: t.assignedTo ?? staffId }).where(eq(supportTickets.id, id));
    await this.notifications.notify(t.userId, 'ticket_reply', { ticketId: id, subject: t.subject });
    return this.get(id);
  }

  async staffUpdate(actor: { userId: string; ip: string | null }, id: string, dto: z.infer<typeof staffUpdateSchema>) {
    const before = await this.ticket(id);
    const [after] = await this.db
      .update(supportTickets)
      .set({ status: dto.status, ...(dto.assignedTo !== undefined ? { assignedTo: dto.assignedTo } : {}) })
      .where(eq(supportTickets.id, id))
      .returning();
    await this.audit.log({ actorUserId: actor.userId, ip: actor.ip, action: 'ticket.update', entityType: 'support_ticket', entityId: id, before, after });
    return after!;
  }
}

@Controller('support/tickets')
export class SupportController {
  constructor(private readonly svc: SupportService) {}

  @Post()
  create(@CurrentAuth() auth: AuthContext, @Body({ schema: createSchema }) dto: z.infer<typeof createSchema>) {
    return this.svc.create(auth.userId, dto);
  }

  @Get()
  list(@CurrentAuth() auth: AuthContext) {
    return this.svc.listOwn(auth.userId);
  }

  @Get(':id')
  get(@CurrentAuth() auth: AuthContext, @Param('id', { schema: z.uuid() }) id: string) {
    return this.svc.get(id, auth.userId);
  }

  @Post(':id/messages')
  reply(@CurrentAuth() auth: AuthContext, @Param('id', { schema: z.uuid() }) id: string, @Body({ schema: messageSchema }) dto: { body: string }) {
    return this.svc.userReply(auth.userId, id, dto.body);
  }

  @Post(':id/close')
  close(@CurrentAuth() auth: AuthContext, @Param('id', { schema: z.uuid() }) id: string) {
    return this.svc.close(auth.userId, id);
  }

  @Post(':id/rating')
  rate(@CurrentAuth() auth: AuthContext, @Param('id', { schema: z.uuid() }) id: string, @Body({ schema: ratingSchema }) dto: z.infer<typeof ratingSchema>) {
    return this.svc.rate(auth.userId, id, dto.rating);
  }
}

@Controller('admin/support/tickets')
@Roles('support_agent')
export class AdminSupportController {
  constructor(private readonly svc: SupportService) {}

  @Get()
  list(@Query({ schema: listSchema }) q: z.infer<typeof listSchema>) {
    return this.svc.list(q);
  }

  @Get(':id')
  get(@Param('id', { schema: z.uuid() }) id: string) {
    return this.svc.get(id);
  }

  @Post(':id/messages')
  reply(@CurrentAuth() auth: AuthContext, @Param('id', { schema: z.uuid() }) id: string, @Body({ schema: messageSchema }) dto: { body: string }) {
    return this.svc.staffReply(auth.userId, id, dto.body);
  }

  @Put(':id')
  update(@CurrentAuth() auth: AuthContext, @Req() req: Request, @Param('id', { schema: z.uuid() }) id: string, @Body({ schema: staffUpdateSchema }) dto: z.infer<typeof staffUpdateSchema>) {
    return this.svc.staffUpdate({ userId: auth.userId, ip: clientIp(req) }, id, dto);
  }
}

@Module({ controllers: [SupportController, AdminSupportController], providers: [SupportService] })
export class SupportModule {}
