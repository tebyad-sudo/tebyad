import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module.js';
import { JobsService } from './modules/jobs/jobs.service.js';

/**
 * Background worker (run with JOBS_MODE=worker): video transcoding, search
 * indexing, notifications, question stats, payment expiry, reconcile, cleanup.
 * Same code and modules as the API, but no HTTP server, so heavy jobs never slow
 * down user requests. Scale by running more worker containers.
 */
const app = await NestFactory.createApplicationContext(AppModule);
app.enableShutdownHooks();
await app.get(JobsService).startWorkers();
