import { execFileSync } from 'node:child_process';
import { createDecipheriv } from 'node:crypto';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import request from 'supertest';
import { DB, type Db } from '../src/db/database.module.js';
import { VideoTranscoder } from '../src/modules/courses/video-transcoder.js';
import { bearer, createTestApp, fakeMobile, login, loginAsAdmin } from './helpers.js';

/** A 4-second synthetic test pattern with a tone (generated, nothing real). */
function makeVideo(): string {
  const dir = mkdtempSync(join(tmpdir(), 'tebyad-vid-'));
  const file = join(dir, 'sample.mp4');
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=duration=4:size=320x240:rate=24', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=4', '-shortest', '-c:v', 'libx264', '-c:a', 'aac', '-pix_fmt', 'yuv420p', file]);
  return file;
}

describe('courses (e2e)', () => {
  let app: INestApplication;
  let admin: string;
  let courseId: string;
  let chapterId: string;
  let videoId: string;
  let quizId: string;
  const slug = `sample-course-${Date.now()}`;
  const http = () => request(app.getHttpServer());

  beforeAll(async () => {
    app = await createTestApp();
    admin = (await loginAsAdmin(app, ['content_admin'])).token;
  });
  afterAll(async () => app.close());

  it('admin builds a course; video is transcoded to encrypted HLS', async () => {
    const c = await http()
      .post('/api/admin/courses')
      .set(bearer(admin))
      .send({ slug, title: 'دوره نمونه', description: '<p>توضیح</p><img src=x onerror=alert(1)>', isPublished: true })
      .expect(201);
    courseId = c.body.id;
    expect(c.body.description).not.toContain('onerror');
    chapterId = (await http().post(`/api/admin/courses/${courseId}/chapters`).set(bearer(admin)).send({ title: 'فصل ۱' }).expect(201)).body.id;

    const v = await http()
      .post('/api/admin/courses/videos')
      .set(bearer(admin))
      .field('chapterId', chapterId)
      .field('title', 'ویدیو نمونه')
      .attach('file', readFileSync(makeVideo()), { filename: 'sample.mp4', contentType: 'video/mp4' })
      .expect(201);
    videoId = v.body.id;
    expect(v.body.status).toBe('uploaded');

    // JOBS_MODE=off in tests: run the worker's job inline.
    await app.get(VideoTranscoder).transcode(videoId);
    const tree = await http().get(`/api/admin/courses/${courseId}`).set(bearer(admin)).expect(200);
    expect(tree.body.chapters[0].videos[0]).toMatchObject({ status: 'ready', durationSeconds: 4 });

    const q = await http()
      .post(`/api/admin/courses/${courseId}/quizzes`)
      .set(bearer(admin))
      .send({
        chapterId,
        title: 'آزمونک فصل ۱',
        questions: [
          { stemHtml: '<p>سؤال ۱</p>', options: ['الف', 'ب'], correctIndex: 0 },
          { stemHtml: '<p>سؤال ۲</p>', options: ['الف', 'ب', 'ج'], correctIndex: 2 },
        ],
      })
      .expect(201);
    quizId = q.body.id;
    await http().post(`/api/admin/courses/${courseId}/quizzes`).set(bearer(admin)).send({ title: 'بدون جا', questions: q.body.questions ?? [{ stemHtml: 'x', options: ['a', 'b'], correctIndex: 0 }] }).expect(400);
  });

  it('playback: signed short-lived link, AES key served only with a valid token', async () => {
    const user = (await login(app, fakeMobile())).body;
    const pb = await http().post(`/api/videos/${videoId}/playback`).set(bearer(user.token)).expect(200);
    expect(pb.body.watermark).toBe(user.user.mobile);
    const master = await http().get(pb.body.url).expect(200);
    expect(master.text).toContain('#EXTM3U');
    const variant = master.text.split('\n').find((l: string) => l.endsWith('.m3u8'))!;
    const base = pb.body.url.replace(/master\.m3u8$/, '');
    const playlist = await http().get(base + variant).expect(200);
    expect(playlist.text).toContain('#EXT-X-KEY:METHOD=AES-128,URI="enc.key"');
    const seg = playlist.text.split('\n').find((l: string) => l.endsWith('.ts'))!;
    const segment = await http().get(base + seg).buffer(true).parse((res, cb) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => cb(null, Buffer.concat(chunks)));
    }).expect(200);
    const key = await http().get(`${base}enc.key`).buffer(true).parse((res, cb) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => cb(null, Buffer.concat(chunks)));
    }).expect(200);
    expect((key.body as Buffer).length).toBe(16);
    // the segment really is encrypted: it is not an MPEG-TS packet (0x47) until decrypted
    const iv = Buffer.from(/IV=0x([0-9a-f]+)/i.exec(playlist.text)![1]!, 'hex');
    const plain = Buffer.concat([createDecipheriv('aes-128-cbc', key.body as Buffer, iv).update(segment.body as Buffer)]);
    expect(plain[0]).toBe(0x47);

    // tampered or foreign tokens are refused
    const forged = pb.body.url.replace(/\.[A-Za-z0-9_-]{22}\//, `.${'A'.repeat(22)}/`);
    expect(forged).not.toBe(pb.body.url);
    await http().get(forged).expect(403);
    // the signature is bound to the video: same token on another video id is refused
    await http().get(pb.body.url.replace(videoId, '00000000-0000-4000-8000-000000000000')).expect(403);
    await http().get(pb.body.url.replace(/master\.m3u8$/, '..%2Fsource.mp4')).expect(400);
  });

  it('no subscription → 402; enrollment gives access', async () => {
    const res = await login(app, fakeMobile());
    const token = res.body.token as string;
    await app.get<Db>(DB).execute(sql`UPDATE subscription_periods SET revoked_at = now() WHERE user_id = ${res.body.user.id}`);
    await http().post(`/api/videos/${videoId}/playback`).set(bearer(token)).expect(402);
    await http().post(`/api/admin/courses/${courseId}/enrollments`).set(bearer(admin)).send({ userId: res.body.user.id }).expect(201);
    await http().post(`/api/videos/${videoId}/playback`).set(bearer(token)).expect(200);
  });

  it('progress cannot be faked by skipping; quiz + full watch → certificate, verifiable by serial', async () => {
    const res = await login(app, fakeMobile());
    const token = res.body.token as string;
    await http().patch('/api/me').set(bearer(token)).send({ firstName: 'کاربر', lastName: 'نمونه', academicLevel: 'دانشجو' }).expect(200);

    // claims 4 s watched immediately: capped by wall clock (+5 s slack) on the first report only
    const first = await http().post(`/api/videos/${videoId}/progress`).set(bearer(token)).send({ positionSeconds: 4, secondsWatched: 600 }).expect(200);
    expect(first.body.watchedSeconds).toBeLessThanOrEqual(4);
    const second = await http().post(`/api/videos/${videoId}/progress`).set(bearer(token)).send({ positionSeconds: 4, secondsWatched: 600 }).expect(200);
    expect(second.body.completed).toBe(true);

    let status = await http().get(`/api/courses/${courseId}/certificate`).set(bearer(token)).expect(200);
    expect(status.body).toMatchObject({ allVideosWatched: true, eligible: false, scorePercent: 0 });
    await http().post(`/api/courses/${courseId}/certificate`).set(bearer(token)).expect(422);

    const quiz = await http().get(`/api/quizzes/${quizId}`).set(bearer(token)).expect(200);
    expect(JSON.stringify(quiz.body)).not.toContain('correctIndex');
    const half = await http().post(`/api/quizzes/${quizId}/attempts`).set(bearer(token)).send({ answers: [0, 0] }).expect(201);
    expect(half.body).toMatchObject({ score: 1, maxScore: 2 });
    status = await http().get(`/api/courses/${courseId}/certificate`).set(bearer(token)).expect(200);
    expect(status.body).toMatchObject({ scorePercent: 50, eligible: true }); // owner 12-25 (DEC-082): 50% or more passes, best score counts
    await http().post(`/api/quizzes/${quizId}/attempts`).set(bearer(token)).send({ answers: [0, 2] }).expect(201);

    const cert = await http().post(`/api/courses/${courseId}/certificate`).set(bearer(token)).expect(201);
    expect(cert.body.serial).toMatch(/^TB-\d{4}-[A-F0-9]{10}$/);
    const again = await http().post(`/api/courses/${courseId}/certificate`).set(bearer(token)).expect(201);
    expect(again.body.id).toBe(cert.body.id);
    const verify = await http().get(`/api/certificates/verify/${cert.body.serial}`).expect(200);
    expect(verify.body).toMatchObject({ holder: 'کاربر نمونه', course: 'دوره نمونه', scorePercent: '100.0' });

    const detail = await http().get(`/api/courses/${slug}`).set(bearer(token)).expect(200);
    expect(detail.body.chapters[0].videos[0].completed).toBe(true);
    expect(detail.body.chapters[0].quizzes[0].id).toBe(quizId);
  });

  it('quiz attempt limit: the third submit of a 2-attempt quiz is refused; no limit = unlimited', async () => {
    const limited = await http()
      .post(`/api/admin/courses/${courseId}/quizzes`)
      .set(bearer(admin))
      .send({ chapterId, title: 'آزمونک محدود', maxAttempts: 2, questions: [{ stemHtml: '<p>س</p>', options: ['الف', 'ب'], correctIndex: 0 }] })
      .expect(201);
    expect(limited.body.maxAttempts).toBe(2);
    const token = (await login(app, fakeMobile())).body.token as string; // trial covers the course
    const submit = () => http().post(`/api/quizzes/${limited.body.id}/attempts`).set(bearer(token)).send({ answers: [1] });
    await submit().expect(201);
    await submit().expect(201);
    expect((await submit().expect(409)).body.code).toBe('ATTEMPTS_EXHAUSTED');
    for (let i = 0; i < 4; i++) await http().post(`/api/quizzes/${quizId}/attempts`).set(bearer(token)).send({ answers: [0, 2] }).expect(201);
  });
});
