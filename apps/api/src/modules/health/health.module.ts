import { Controller, Get, HttpStatus, Inject, Module } from '@nestjs/common';
import { Pool } from 'pg';
import { ApiError } from '../../common/errors.js';
import { PG_POOL } from '../../db/database.module.js';
import { Public } from '../auth/auth.guard.js';

/** Used by Docker healthcheck, Nginx and Uptime Kuma (architecture row 22). */
@Controller('health')
export class HealthController {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  @Public()
  @Get()
  async check() {
    try {
      await this.pool.query('SELECT 1');
    } catch {
      throw new ApiError(HttpStatus.SERVICE_UNAVAILABLE, 'DB_DOWN', 'database unavailable');
    }
    return { status: 'ok', db: 'up', time: new Date().toISOString() };
  }
}

@Module({ controllers: [HealthController] })
export class HealthModule {}
