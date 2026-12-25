import { Controller, Get, HttpStatus, Inject, Module } from '@nestjs/common';
import { Pool } from 'pg';
import { ApiError } from '../../common/errors.js';
import { PG_POOL } from '../../db/database.module.js';
import { Public } from '../auth/auth.guard.js';
import { ENV, type Env } from '../../config/env.js';
import { JobsService } from '../jobs/jobs.service.js';

/** Used by Docker healthcheck, Nginx and Uptime Kuma (architecture row 22). */
@Controller('health')
export class HealthController {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(ENV) private readonly env: Env,
    private readonly jobs: JobsService,
  ) {}

  /** Liveness: process up and database reachable. Cheap; Docker/Nginx call it often. */
  @Public()
  @Get()
  async check() {
    try {
      await this.pool.query('SELECT 1');
    } catch {
      throw new ApiError(HttpStatus.SERVICE_UNAVAILABLE, 'DB_DOWN', 'database unavailable');
    }
    return { status: 'ok', db: 'up', release: this.env.APP_RELEASE, time: new Date().toISOString() };
  }

  /**
   * Readiness/detail for Uptime Kuma: DB latency, connection pool use and job backlog.
   * 503 when the DB is down or the backlog passes HEALTH_MAX_QUEUE_BACKLOG.
   */
  @Public()
  @Get('ready')
  async ready() {
    const t = Date.now();
    try {
      await this.pool.query('SELECT 1');
    } catch {
      throw new ApiError(HttpStatus.SERVICE_UNAVAILABLE, 'DB_DOWN', 'database unavailable');
    }
    const dbLatencyMs = Date.now() - t;
    const backlog = await this.jobs.backlog().catch(() => null);
    const queued = backlog ? Object.values(backlog).reduce((a, b) => a + b, 0) : 0;
    const body = {
      status: queued > this.env.HEALTH_MAX_QUEUE_BACKLOG ? 'degraded' : 'ok',
      release: this.env.APP_RELEASE,
      dbLatencyMs,
      pool: { total: this.pool.totalCount, idle: this.pool.idleCount, waiting: this.pool.waitingCount },
      queues: backlog,
    };
    if (body.status !== 'ok') throw new ApiError(HttpStatus.SERVICE_UNAVAILABLE, 'DEGRADED', 'job backlog too large', body);
    return body;
  }
}

@Module({ controllers: [HealthController] })
export class HealthModule {}
