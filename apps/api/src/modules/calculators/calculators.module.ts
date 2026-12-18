import { Body, Controller, Get, HttpCode, HttpStatus, Injectable, Module, Param, Post, Put, Req } from '@nestjs/common';
import {
  type CalculatorDefinition,
  CalculatorError,
  type CalculatorTestCase,
  runCalculator,
  runTestCases,
  validateCalculator,
} from '@tebyad/shared';
import { and, asc, eq } from 'drizzle-orm';
import type { Request } from 'express';
import { z } from 'zod';
import { ApiError } from '../../common/errors.js';
import { clientIp } from '../../common/request-info.js';
import { InjectDb, type Db } from '../../db/database.module.js';
import { medicalCalculators } from '../../db/schema/index.js';
import { AuditService } from '../audit/audit.service.js';
import { type AuthContext, CurrentAuth } from '../auth/auth.guard.js';
import { Roles } from '../auth/roles.js';
import { AccessService } from '../common-access.js';
import { UsersModule } from '../users/users.module.js';

const slugSchema = z.string().regex(/^[a-z0-9][a-z0-9-]{1,79}$/);
const definitionSchema = z.custom<CalculatorDefinition>((v) => typeof v === 'object' && v !== null && !Array.isArray(v), 'definition must be an object');
const testCasesSchema = z
  .array(
    z.object({
      inputs: z.record(z.string(), z.number()),
      expected: z.record(z.string(), z.number()),
      tolerance: z.number().min(0).max(1000).optional(),
      expectedBands: z.record(z.string(), z.string()).optional(),
    }),
  )
  .max(100);
const upsertSchema = z.object({
  slug: slugSchema,
  title: z.string().trim().min(2).max(200),
  categoryId: z.uuid().nullable().optional(),
  definition: definitionSchema,
  testCases: testCasesSchema,
  expectedUpdatedAt: z.iso.datetime().optional(),
});
const statusSchema = z.object({ status: z.enum(['draft', 'published', 'archived']) });
const computeSchema = z.object({ inputs: z.record(z.string(), z.number()) });

/**
 * Declarative medical calculators (architecture row 18). The formula engine is in
 * @tebyad/shared so the browser computes results instantly and offline; the server
 * validates definitions and refuses to publish unless every test case passes.
 */
@Injectable()
export class CalculatorsService {
  constructor(
    @InjectDb() private readonly db: Db,
    private readonly audit: AuditService,
  ) {}

  /** Published calculators with full definitions (small; cached by the offline library). */
  async listPublished() {
    return this.db
      .select({ id: medicalCalculators.id, slug: medicalCalculators.slug, title: medicalCalculators.title, categoryId: medicalCalculators.categoryId, definition: medicalCalculators.definition, updatedAt: medicalCalculators.updatedAt })
      .from(medicalCalculators)
      .where(eq(medicalCalculators.status, 'published'))
      .orderBy(asc(medicalCalculators.title));
  }

  async getPublished(slug: string) {
    const [c] = await this.db
      .select()
      .from(medicalCalculators)
      .where(and(eq(medicalCalculators.slug, slug), eq(medicalCalculators.status, 'published')))
      .limit(1);
    if (!c) throw new ApiError(HttpStatus.NOT_FOUND, 'CALCULATOR_NOT_FOUND', 'ماشین‌حساب پیدا نشد');
    return c;
  }

  /** Server-side compute (API clients, and to cross-check the browser engine in tests). */
  async compute(slug: string, inputs: Record<string, number>) {
    const c = await this.getPublished(slug);
    try {
      return { results: runCalculator(c.definition as CalculatorDefinition, inputs) };
    } catch (e) {
      if (e instanceof CalculatorError) throw new ApiError(HttpStatus.BAD_REQUEST, 'CALCULATOR_INPUT', e.message);
      throw e;
    }
  }

  // -------------------------------------------------------------- admin

  async adminList() {
    return this.db
      .select({ id: medicalCalculators.id, slug: medicalCalculators.slug, title: medicalCalculators.title, status: medicalCalculators.status, updatedAt: medicalCalculators.updatedAt, reviewedAt: medicalCalculators.reviewedAt })
      .from(medicalCalculators)
      .orderBy(asc(medicalCalculators.title));
  }

  async adminGet(id: string) {
    const [c] = await this.db.select().from(medicalCalculators).where(eq(medicalCalculators.id, id)).limit(1);
    if (!c) throw new ApiError(HttpStatus.NOT_FOUND, 'CALCULATOR_NOT_FOUND', 'ماشین‌حساب پیدا نشد');
    return c;
  }

  private check(definition: CalculatorDefinition, testCases: CalculatorTestCase[]) {
    const errors = validateCalculator(definition);
    if (errors.length) throw new ApiError(HttpStatus.BAD_REQUEST, 'CALCULATOR_INVALID', 'تعریف ماشین‌حساب ایراد دارد', { errors });
    return runTestCases(definition, testCases);
  }

  /** Dry run for the editor: validation errors and test-case results, nothing saved. */
  preview(definition: CalculatorDefinition, testCases: CalculatorTestCase[]) {
    const errors = validateCalculator(definition);
    return { errors, tests: errors.length ? [] : runTestCases(definition, testCases) };
  }

  async create(actorId: string, dto: z.infer<typeof upsertSchema>, ip: string | null) {
    const tests = this.check(dto.definition, dto.testCases);
    try {
      const [row] = await this.db
        .insert(medicalCalculators)
        .values({ slug: dto.slug, title: dto.title, categoryId: dto.categoryId ?? null, definition: dto.definition, testCases: dto.testCases })
        .returning();
      await this.audit.log({ actorUserId: actorId, action: 'calculator.create', entityType: 'calculator', entityId: row!.id, after: dto, ip });
      return { ...row!, tests };
    } catch (e) {
      if ((e as { cause?: { code?: string } }).cause?.code === '23505' || (e as { code?: string }).code === '23505') {
        throw new ApiError(HttpStatus.CONFLICT, 'SLUG_TAKEN', 'این نامک قبلاً استفاده شده است');
      }
      throw e;
    }
  }

  /**
   * Editing a published calculator sends it back to draft: the changed formula
   * must pass its tests and be published again (clinical safety).
   */
  async update(actorId: string, id: string, dto: z.infer<typeof upsertSchema>, ip: string | null) {
    const before = await this.adminGet(id);
    if (dto.expectedUpdatedAt && before.updatedAt.toISOString() !== new Date(dto.expectedUpdatedAt).toISOString()) {
      throw new ApiError(HttpStatus.CONFLICT, 'EDIT_CONFLICT', 'این ماشین‌حساب هم‌زمان توسط شخص دیگری ویرایش شده است');
    }
    const tests = this.check(dto.definition, dto.testCases);
    const [row] = await this.db
      .update(medicalCalculators)
      .set({ slug: dto.slug, title: dto.title, categoryId: dto.categoryId ?? null, definition: dto.definition, testCases: dto.testCases, status: 'draft', reviewedAt: null, reviewedBy: null })
      .where(eq(medicalCalculators.id, id))
      .returning();
    await this.audit.log({ actorUserId: actorId, action: 'calculator.update', entityType: 'calculator', entityId: id, before, after: dto, ip });
    return { ...row!, tests };
  }

  async setStatus(actorId: string, id: string, status: 'draft' | 'published' | 'archived', ip: string | null) {
    const c = await this.adminGet(id);
    if (status === 'published') {
      const cases = c.testCases as CalculatorTestCase[];
      if (cases.length === 0) throw new ApiError(HttpStatus.BAD_REQUEST, 'TESTS_REQUIRED', 'برای انتشار دست‌کم یک نمونه آزمون لازم است');
      const tests = this.check(c.definition as CalculatorDefinition, cases);
      if (tests.some((t) => !t.passed)) {
        throw new ApiError(HttpStatus.BAD_REQUEST, 'TESTS_FAILED', 'همه نمونه‌های آزمون باید درست باشند', { tests });
      }
    }
    const [row] = await this.db
      .update(medicalCalculators)
      .set({ status, ...(status === 'published' ? { reviewedBy: actorId, reviewedAt: new Date() } : {}) })
      .where(eq(medicalCalculators.id, id))
      .returning();
    await this.audit.log({ actorUserId: actorId, action: `calculator.${status}`, entityType: 'calculator', entityId: id, ip });
    return row;
  }
}

@Controller('calculators')
export class CalculatorsController {
  constructor(
    private readonly svc: CalculatorsService,
    private readonly access: AccessService,
  ) {}

  @Get()
  async list(@CurrentAuth() a: AuthContext) {
    await this.access.requireActive(a.userId);
    return this.svc.listPublished();
  }

  @Get(':slug')
  async get(@CurrentAuth() a: AuthContext, @Param('slug', { schema: slugSchema }) slug: string) {
    await this.access.requireActive(a.userId);
    const c = await this.svc.getPublished(slug);
    return { id: c.id, slug: c.slug, title: c.title, categoryId: c.categoryId, definition: c.definition, updatedAt: c.updatedAt };
  }

  @Post(':slug/compute')
  @HttpCode(HttpStatus.OK)
  async compute(@CurrentAuth() a: AuthContext, @Param('slug', { schema: slugSchema }) slug: string, @Body({ schema: computeSchema }) dto: z.infer<typeof computeSchema>) {
    await this.access.requireActive(a.userId);
    return this.svc.compute(slug, dto.inputs);
  }
}

@Controller('admin/calculators')
@Roles('content_admin')
export class AdminCalculatorsController {
  constructor(private readonly svc: CalculatorsService) {}

  @Get()
  list() {
    return this.svc.adminList();
  }

  @Get(':id')
  get(@Param('id', { schema: z.uuid() }) id: string) {
    return this.svc.adminGet(id);
  }

  @Post('preview')
  @HttpCode(HttpStatus.OK)
  preview(@Body({ schema: upsertSchema.pick({ definition: true, testCases: true }) }) dto: { definition: CalculatorDefinition; testCases: CalculatorTestCase[] }) {
    return this.svc.preview(dto.definition, dto.testCases);
  }

  @Post()
  create(@CurrentAuth() a: AuthContext, @Body({ schema: upsertSchema }) dto: z.infer<typeof upsertSchema>, @Req() req: Request) {
    return this.svc.create(a.userId, dto, clientIp(req));
  }

  @Put(':id')
  update(@CurrentAuth() a: AuthContext, @Param('id', { schema: z.uuid() }) id: string, @Body({ schema: upsertSchema }) dto: z.infer<typeof upsertSchema>, @Req() req: Request) {
    return this.svc.update(a.userId, id, dto, clientIp(req));
  }

  @Post(':id/status')
  @HttpCode(HttpStatus.OK)
  status(@CurrentAuth() a: AuthContext, @Param('id', { schema: z.uuid() }) id: string, @Body({ schema: statusSchema }) dto: z.infer<typeof statusSchema>, @Req() req: Request) {
    return this.svc.setStatus(a.userId, id, dto.status, clientIp(req));
  }
}

@Module({
  imports: [UsersModule],
  controllers: [CalculatorsController, AdminCalculatorsController],
  providers: [CalculatorsService],
})
export class CalculatorsModule {}
