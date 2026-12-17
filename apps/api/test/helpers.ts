import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import request, { type Response } from 'supertest';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/app.setup.js';
import { ConsoleSmsProvider } from '../src/modules/auth/sms.js';

export async function createTestApp(): Promise<INestApplication> {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
  const app = moduleRef.createNestApplication();
  configureApp(app);
  await app.init();
  return app;
}

/** Random fake mobile in the 0999 range so tests never collide. */
export function fakeMobile(): string {
  return `0999${String(Math.floor(Math.random() * 1e7)).padStart(7, '0')}`;
}

export async function requestCode(app: INestApplication, mobile: string): Promise<string> {
  await request(app.getHttpServer()).post('/api/auth/otp/request').send({ mobile }).expect(202);
  const code = ConsoleSmsProvider.outbox.get(mobile);
  if (!code) throw new Error('no OTP captured');
  return code;
}

export async function login(app: INestApplication, mobile: string, userAgent = 'Mozilla/5.0 (Linux; Android 14) Chrome/130'): Promise<Response> {
  const code = await requestCode(app, mobile);
  return request(app.getHttpServer()).post('/api/auth/otp/verify').set('User-Agent', userAgent).send({ mobile, code }).expect(200);
}
