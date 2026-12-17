import { Body, Controller, Get, HttpCode, HttpStatus, Module, Param, Post, Query } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { z } from 'zod';
import { ENV, type Env } from '../../config/env.js';
import { type AuthContext, CurrentAuth } from '../auth/auth.guard.js';
import { Roles } from '../auth/roles.js';
import { ClinicalModule } from '../clinical/clinical.module.js';
import { UsersModule } from '../users/users.module.js';
import { AssistantService, LLM_CLIENT } from './assistant.service.js';
import { OpenAiCompatibleClient } from './llm.js';

const askSchema = z.object({ question: z.string().trim().min(5).max(1000), categoryId: z.uuid().optional() });
const feedbackSchema = z.object({ helpful: z.boolean(), comment: z.string().trim().max(1000).optional() });
const reviewSchema = z.object({ filter: z.enum(['no_sources', 'not_grounded', 'unhelpful']).default('no_sources'), limit: z.coerce.number().int().min(1).max(200).default(50) });

@Controller('assistant')
export class AssistantController {
  constructor(private readonly svc: AssistantService) {}

  @Get('status')
  status(@CurrentAuth() a: AuthContext) {
    return this.svc.status(a.userId);
  }

  /** Extra per-IP burst limit on top of the daily quota: LLM calls cost money. */
  @Post('ask')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  ask(@CurrentAuth() a: AuthContext, @Body({ schema: askSchema }) dto: z.infer<typeof askSchema>) {
    return this.svc.ask(a.userId, dto.question, dto.categoryId);
  }

  @Post('queries/:id/feedback')
  @HttpCode(HttpStatus.OK)
  feedback(@CurrentAuth() a: AuthContext, @Param('id', { schema: z.uuid() }) id: string, @Body({ schema: feedbackSchema }) dto: z.infer<typeof feedbackSchema>) {
    return this.svc.feedback(a.userId, id, dto.helpful, dto.comment);
  }

  @Get('queries')
  history(@CurrentAuth() a: AuthContext) {
    return this.svc.history(a.userId);
  }
}

@Controller('admin/assistant')
@Roles('content_admin')
export class AdminAssistantController {
  constructor(private readonly svc: AssistantService) {}

  @Get('review')
  review(@Query({ schema: reviewSchema }) q: z.infer<typeof reviewSchema>) {
    return this.svc.review(q.filter, q.limit);
  }
}

@Module({
  imports: [ClinicalModule, UsersModule],
  controllers: [AssistantController, AdminAssistantController],
  providers: [
    AssistantService,
    {
      provide: LLM_CLIENT,
      inject: [ENV],
      useFactory: (env: Env) => (env.LLM_BASE_URL ? new OpenAiCompatibleClient(env.LLM_BASE_URL, env.LLM_API_KEY, env.LLM_MODEL, env.LLM_TIMEOUT_MS) : null),
    },
  ],
})
export class AssistantModule {}
