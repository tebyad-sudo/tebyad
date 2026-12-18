import { type ArgumentsHost, Body, Catch, Controller, Global, HttpCode, HttpException, HttpStatus, Module, Post } from '@nestjs/common';
import { APP_FILTER, BaseExceptionFilter, HttpAdapterHost } from '@nestjs/core';
import { Throttle } from '@nestjs/throttler';
import type { Request } from 'express';
import { z } from 'zod';
import { ENV, type Env } from '../../config/env.js';
import { Public } from '../auth/auth.guard.js';
import { ErrorReporter, LogOnlyReporter, SentryEnvelopeReporter } from './error-reporter.js';

/**
 * Reports unexpected errors (5xx and non-HTTP exceptions) to the error tracker, then
 * lets Nest answer as usual. 4xx are expected business outcomes and are not reported.
 */
@Catch()
export class ReportingExceptionFilter extends BaseExceptionFilter {
  constructor(
    private readonly reporter: ErrorReporter,
    private readonly adapterHost: HttpAdapterHost,
  ) {
    // The HTTP adapter is attached to the host after providers are built, so it is read lazily.
    super();
  }

  override catch(exception: unknown, host: ArgumentsHost) {
    const status = exception instanceof HttpException ? exception.getStatus() : 500;
    if (status >= 500 && host.getType() === 'http') {
      const req = host.switchToHttp().getRequest<Request>();
      // Route pattern (e.g. /api/courses/:slug), never the concrete URL with ids or query strings.
      const route = (req.route as { path?: string } | undefined)?.path ?? 'unknown';
      this.reporter.report(exception, { source: 'api', route: `${req.baseUrl ?? ''}${route}`, method: req.method });
    }
    (this as unknown as { applicationRef?: unknown }).applicationRef ??= this.adapterHost.httpAdapter;
    super.catch(exception, host);
  }
}

const clientErrorSchema = z.object({
  message: z.string().max(1000),
  stack: z.string().max(8000).optional(),
  /** Path only; the web app strips query strings. */
  path: z.string().max(300).regex(/^\/[^?#]*$/).optional(),
  digest: z.string().max(100).optional(),
});

/** Browser errors (window.onerror, React error boundaries) forwarded to the tracker. */
@Controller('telemetry')
export class TelemetryController {
  constructor(private readonly reporter: ErrorReporter) {}

  @Public()
  @Post('client-error')
  @HttpCode(HttpStatus.NO_CONTENT)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  clientError(@Body({ schema: clientErrorSchema }) dto: z.infer<typeof clientErrorSchema>) {
    const err = new Error(dto.message);
    err.name = 'ClientError';
    err.stack = `ClientError: ${dto.message}\n${dto.stack ?? ''}`;
    this.reporter.report(err, { source: 'web', route: dto.path, extra: dto.digest ? { digest: dto.digest } : undefined });
  }
}

@Global()
@Module({
  controllers: [TelemetryController],
  providers: [
    {
      provide: ErrorReporter,
      inject: [ENV],
      useFactory: (env: Env): ErrorReporter =>
        env.ERROR_TRACKER_DSN ? new SentryEnvelopeReporter(env.ERROR_TRACKER_DSN, env.NODE_ENV, env.APP_RELEASE) : new LogOnlyReporter(),
    },
    {
      provide: APP_FILTER,
      inject: [ErrorReporter, HttpAdapterHost],
      useFactory: (r: ErrorReporter, h: HttpAdapterHost) => new ReportingExceptionFilter(r, h),
    },
  ],
  exports: [ErrorReporter],
})
export class MonitoringModule {}
