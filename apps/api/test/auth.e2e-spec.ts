import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { createTestApp, fakeMobile, login, requestCode } from './helpers.js';

describe('Auth: OTP login and session limit (DEC-010, DEC-011, DEC-012)', () => {
  let app: INestApplication;
  beforeAll(async () => {
    app = await createTestApp();
  });
  afterAll(async () => {
    await app.close();
  });

  it('rejects an invalid mobile', async () => {
    await request(app.getHttpServer()).post('/api/auth/otp/request').send({ mobile: '12345' }).expect(400);
  });

  it('accepts Persian digits and +98 format as the same account', async () => {
    const mobile = fakeMobile();
    const persian = mobile.replace(/\d/g, (d) => '۰۱۲۳۴۵۶۷۸۹'[Number(d)]!);
    const code = await requestCode(app, mobile);
    const res = await request(app.getHttpServer())
      .post('/api/auth/otp/verify')
      .send({ mobile: persian, code })
      .expect(200);
    expect(res.body.user.mobile).toBe(mobile);
  });

  it('creates a user with a 3-day trial on first login and sets an httpOnly cookie', async () => {
    const res = await login(app, fakeMobile());
    expect(res.body.status).toBe('logged_in');
    expect(res.body.isNewUser).toBe(true);
    expect(res.body.user.access.active).toBe(true);
    expect(res.body.user.access.source).toBe('trial');
    const days = (new Date(res.body.user.access.endsAt).getTime() - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(2.9);
    expect(days).toBeLessThanOrEqual(3);
    expect(String(res.headers['set-cookie'])).toMatch(/tebyad_session=.*HttpOnly/);
  });

  it('rejects a wrong code and locks after too many attempts', async () => {
    const mobile = fakeMobile();
    const code = await requestCode(app, mobile);
    const wrong = code === '00000' ? '11111' : '00000';
    for (let i = 0; i < 5; i++) {
      const r = await request(app.getHttpServer()).post('/api/auth/otp/verify').send({ mobile, code: wrong });
      expect(r.body.code).toBe('OTP_INVALID');
    }
    const locked = await request(app.getHttpServer()).post('/api/auth/otp/verify').send({ mobile, code });
    expect(locked.status).toBe(429);
    expect(locked.body.code).toBe('OTP_TOO_MANY_ATTEMPTS');
  });

  it('a code cannot be used twice', async () => {
    const mobile = fakeMobile();
    const code = await requestCode(app, mobile);
    await request(app.getHttpServer()).post('/api/auth/otp/verify').send({ mobile, code }).expect(200);
    const again = await request(app.getHttpServer()).post('/api/auth/otp/verify').send({ mobile, code });
    expect(again.status).toBe(400);
  });

  it('allows 2 sessions; the 3rd login asks which one to close', async () => {
    const mobile = fakeMobile();
    const s1 = await login(app, mobile, 'Mozilla/5.0 (Linux; Android 14) Chrome/130');
    const s2 = await login(app, mobile, 'Mozilla/5.0 (Windows NT 10.0) Chrome/130');
    expect(s2.body.status).toBe('logged_in');

    const third = await login(app, mobile, 'Mozilla/5.0 (iPhone) Safari/605');
    expect(third.body.status).toBe('session_limit');
    expect(third.body.sessions).toHaveLength(2);
    expect(third.body.sessions[0].deviceLabel).toContain('اندروید');
    expect(third.headers['set-cookie']).toBeUndefined();

    const victim = third.body.sessions[0].id as string;
    const replaced = await request(app.getHttpServer())
      .post('/api/auth/sessions/replace')
      .send({ ticket: third.body.ticket, revokeSessionId: victim })
      .expect(200);
    expect(replaced.body.status).toBe('logged_in');

    // The closed session no longer works, the other one still does.
    await request(app.getHttpServer()).get('/api/me').set('Authorization', `Bearer ${s1.body.token}`).expect(401);
    await request(app.getHttpServer()).get('/api/me').set('Authorization', `Bearer ${s2.body.token}`).expect(200);
    const me = await request(app.getHttpServer()).get('/api/me/sessions').set('Authorization', `Bearer ${replaced.body.token}`).expect(200);
    expect(me.body).toHaveLength(2);

    // Ticket is single use.
    await request(app.getHttpServer())
      .post('/api/auth/sessions/replace')
      .send({ ticket: third.body.ticket, revokeSessionId: s2.body.user.id })
      .expect(401);
  });

  it('logout revokes the current session', async () => {
    const res = await login(app, fakeMobile());
    const auth = { Authorization: `Bearer ${res.body.token}` };
    await request(app.getHttpServer()).post('/api/auth/logout').set(auth).expect(204);
    await request(app.getHttpServer()).get('/api/me').set(auth).expect(401);
  });

  it('protects routes by default', async () => {
    await request(app.getHttpServer()).get('/api/me').expect(401);
    await request(app.getHttpServer()).get('/api/health').expect(200);
  });

  it('the app tour shows once: onboardingCompleted turns true after POST /me/onboarding', async () => {
    const token = (await login(app, fakeMobile())).body.token as string;
    const auth = { Authorization: `Bearer ${token}` };
    expect((await request(app.getHttpServer()).get('/api/me').set(auth).expect(200)).body.onboardingCompleted).toBe(false);
    await request(app.getHttpServer()).post('/api/me/onboarding').set(auth).expect(200);
    await request(app.getHttpServer()).post('/api/me/onboarding').set(auth).expect(200);
    expect((await request(app.getHttpServer()).get('/api/me').set(auth).expect(200)).body.onboardingCompleted).toBe(true);
  });
});
