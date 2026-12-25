#!/usr/bin/env node
/**
 * Browser test of the whole web app (docs/engineering/test-matrix.md §3).
 *
 * Starts the built API (apps/api/dist) and the built web app (apps/web/.next) against a
 * throw-away database that already has migrations and `pnpm db:seed` (fake data only),
 * signs in through the real login page (the OTP is read from the API's console SMS log),
 * then opens every page on a phone and on a desktop screen and checks:
 *   - the page answers below 400 and shows no error screen,
 *   - no uncaught JavaScript error, no failed /api call other than expected 401/402/403/404,
 *   - nothing overflows sideways on the phone (RTL layout),
 *   - the main interactions: clinical search, starting an exam and answering, the study
 *     desk, the profile sections, theme switch, admin panel tabs.
 *
 * Usage (from the repo root, after `pnpm build:shared && pnpm --filter api build && pnpm --filter web build`):
 *   SMOKE_DATABASE_URL=postgres://tebyad:tebyad@localhost:5432/tebyad_smoke node scripts/web-smoke.mjs
 * Screenshots go to SMOKE_OUT (default /tmp/tebyad-smoke).
 */
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { cpSync, mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { setTimeout as sleep } from 'node:timers/promises';

const require = createRequire(import.meta.url);
const { chromium, devices } = require('playwright');

const DB = process.env.SMOKE_DATABASE_URL;
if (!DB) {
  console.error('SMOKE_DATABASE_URL is required (a migrated and seeded throw-away database)');
  process.exit(2);
}
const OUT = process.env.SMOKE_OUT ?? '/tmp/tebyad-smoke';
// next.config rewrites /api to API_ORIGIN at build time (default http://localhost:4000), so the API listens there.
const API_PORT = Number(process.env.SMOKE_API_PORT ?? 4000);
const WEB_PORT = Number(process.env.SMOKE_WEB_PORT ?? 3100);
const BASE = `http://localhost:${WEB_PORT}`;
mkdirSync(OUT, { recursive: true });

const procs = [];
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { for (const p of procs) p.kill('SIGTERM'); process.exit(130); });
const apiLog = [];
function start(name, cmd, args, env, cwd) {
  const p = spawn(cmd, args, { cwd, env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  const keep = (b) => {
    const s = b.toString();
    if (name === 'api') apiLog.push(s);
    if (process.env.SMOKE_VERBOSE) process.stdout.write(`[${name}] ${s}`);
  };
  p.stdout.on('data', keep);
  p.stderr.on('data', keep);
  procs.push(p);
  return p;
}
async function waitFor(url, ms = 60_000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    try {
      const r = await fetch(url);
      if (r.status < 500) return;
    } catch {
      /* not up yet */
    }
    await sleep(500);
  }
  throw new Error(`${url} did not start`);
}

const failures = [];
const fail = (where, what) => {
  failures.push(`${where}: ${what}`);
  console.log(`  ✗ ${where}: ${what}`);
};
let checks = 0;
const ok = (where) => {
  checks += 1;
  if (process.env.SMOKE_VERBOSE) console.log(`  ✓ ${where}`);
};

/** OTP codes appear in the API log as "OTP for 0999****123: 12345"; take the newest. */
async function lastOtp(after) {
  for (let i = 0; i < 40; i++) {
    const text = apiLog.slice(after).join('');
    const m = [...text.matchAll(/OTP for [^:]+: (\d{5})/g)].at(-1);
    if (m) return m[1];
    await sleep(250);
  }
  throw new Error('no OTP in API log');
}

async function signIn(page, mobile) {
  await page.goto(`${BASE}/login`);
  const mark = apiLog.length;
  await page.getByLabel(/شماره موبایل/).fill(mobile);
  await page.locator('form button[type=submit]').first().click();
  let code = await lastOtp(mark).catch(() => null);
  if (!code) {
    // a code was sent to this number less than 60 s ago (earlier run): wait out the cool-down
    await sleep(62_000);
    const again = apiLog.length;
    await page.goto(`${BASE}/login`);
    await page.getByLabel(/شماره موبایل/).fill(mobile);
    await page.locator('form button[type=submit]').first().click();
    code = await lastOtp(again);
  }
  await page.getByLabel('کد تأیید').fill(code);
  await page.locator('form button[type=submit]').first().click();
  await page.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 20_000 });
  // first-run tour, if shown
  await page.waitForLoadState('networkidle');
  const skip = page.getByRole('button', { name: /رد شدن/ });
  if (await skip.first().isVisible().catch(() => false)) await skip.first().click();
}

const USER_PAGES = ['/', '/clinical', '/calculators', '/assistant', '/exams', '/flashcards', '/flashcards/desk', '/library', '/library?kind=book', '/library?kind=mine', '/courses', '/desk', '/account', '/plans', '/support', '/certificates/verify', '/offline'];
const GUEST_PAGES = ['/', '/login', '/plans', '/library', '/certificates/verify'];
const ERROR_TEXT = /خطایی رخ داد|Application error|Unhandled Runtime Error|This page could not be found/;

async function visit(page, path, label, { mobile }) {
  const where = `${label} ${path}`;
  const apiErrors = [];
  const onResp = (r) => {
    const u = new URL(r.url());
    if (u.pathname.startsWith('/api/') && r.status() >= 400 && ![401, 402, 403, 404, 409].includes(r.status())) apiErrors.push(`${r.status()} ${u.pathname}`);
  };
  page.on('response', onResp);
  const res = await page.goto(`${BASE}${path}`, { waitUntil: 'networkidle' }).catch((e) => fail(where, String(e)));
  page.off('response', onResp);
  if (!res) return;
  if (res.status() >= 400) fail(where, `HTTP ${res.status()}`);
  const body = await page.locator('body').innerText();
  if (ERROR_TEXT.test(body)) fail(where, 'error screen shown');
  if (apiErrors.length) fail(where, `API errors: ${apiErrors.join(', ')}`);
  if (mobile) {
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    if (overflow > 2) fail(where, `page is ${overflow}px wider than the phone screen`);
  }
  await page.screenshot({ path: `${OUT}/${label}-${path.replace(/[^a-z0-9]+/gi, '_') || 'home'}.jpg`, type: 'jpeg', quality: 60, fullPage: false });
  ok(where);
}

/** A small published exam (fake questions) so the learner can take one. */
async function seedExam(page) {
  const post = async (path, data) => {
    const r = await page.request.post(`${BASE}/api${path}`, { data });
    if (!r.ok()) throw new Error(`POST ${path} → ${r.status()} ${await r.text()}`);
    return r.json();
  };
  const tag = Date.now().toString(36);
  const lesson = await post('/admin/lessons', { title: `مبحث آزمایشی ${tag}` });
  const exam = await post('/admin/exams', { title: `آزمون آزمایشی ${tag}`, source: 'authored', category: 'residency', topicLessonId: lesson.id, isPublished: true });
  for (let i = 1; i <= 3; i++) {
    await post('/admin/questions', {
      source: 'authored',
      examId: exam.id,
      positionInExam: i,
      lessonId: lesson.id,
      stemHtml: `<p>سؤال آزمایشی ${i}</p>`,
      explanationHtml: `<p>توضیح ${i}</p>`,
      isPublished: true,
      options: ['الف', 'ب', 'ج', 'د'].map((o, j) => ({ bodyHtml: `گزینه ${o}`, isCorrect: j === 0 })),
    });
  }
  ok('admin creates an exam');
}

async function scenario(browser, label, contextOptions, adminState) {
  const mobile = label === 'phone';
  console.log(`\n▶ ${label}`);
  const ctx = await browser.newContext({ ...contextOptions, locale: 'fa-IR' });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => fail(`${label} ${page.url()}`, `JS error: ${e.message}`));

  for (const p of GUEST_PAGES) await visit(page, p, `${label}-guest`, { mobile });

  // a new learner (fake number) through the real login page
  const learner = `0999${String(Date.now()).slice(-7)}`;
  await signIn(page, learner);
  ok(`${label} sign in`);
  for (const p of USER_PAGES) await visit(page, p, `${label}-user`, { mobile });

  // clinical search
  await page.goto(`${BASE}/`);
  const search = page.getByRole('searchbox').or(page.getByPlaceholder(/جستجو/)).first();
  if (await search.isVisible().catch(() => false)) {
    await search.fill('فشار');
    await search.press('Enter');
    await page.waitForLoadState('networkidle');
    ok(`${label} clinical search`);
  } else fail(`${label} /`, 'no search box on the home page');

  // start the first exam and answer one question
  await page.goto(`${BASE}/exams`, { waitUntil: 'networkidle' });
  const start = page.getByRole('button', { name: /شروع|ادامه/ }).first();
  if (await start.isVisible().catch(() => false)) {
    const examCalls = [];
    page.on('response', (r) => r.url().includes('/api/exam') && examCalls.push(`${r.request().method()} ${r.status()} ${new URL(r.url()).pathname}`));
    await start.click();
    await page.waitForURL(/\/exams\/attempt\//, { timeout: 15_000 }).catch(() => fail(`${label} exam`, 'did not open the exam'));
    // the question streams in after the client navigation; give it time
    const header = page.getByText(/سؤال ۱ از/).first();
    if (!(await header.waitFor({ timeout: 15_000 }).then(() => true).catch(() => false))) fail(`${label} exam`, `question header missing (${examCalls.join(', ')})`);
    await page.screenshot({ path: `${OUT}/${label}-exam-question.jpg`, type: 'jpeg', quality: 60 });
    const option = page.locator('ol button').first();
    if (await option.isVisible().catch(() => false)) {
      await option.click();
      await page.getByRole('button', { name: /ثبت و مشاهده پاسخ/ }).click();
      // free for everyone (EXAM-01): right/wrong and the correct option show at once
      if (!(await page.locator('ol button[disabled]').first().waitFor({ timeout: 10_000 }).then(() => true).catch(() => false))) fail(`${label} exam`, 'answer not revealed');
      await page.screenshot({ path: `${OUT}/${label}-exam-answer.jpg`, type: 'jpeg', quality: 60 });
      ok(`${label} exam answer`);
    }
  } else console.log(`  · ${label}: no published exam in the seed; exam run skipped`);

  // theme switch in the profile
  await page.goto(`${BASE}/account`, { waitUntil: 'networkidle' });
  const dark = page.getByRole('radio', { name: /تیره|تاریک/ }).or(page.getByRole('button', { name: /تیره|تاریک/ })).first();
  if (await dark.isVisible().catch(() => false)) {
    await dark.click();
    const theme = await page.evaluate(() => document.documentElement.dataset.theme);
    if (theme !== 'dark') fail(`${label} theme`, `data-theme is ${theme}`);
    else ok(`${label} dark mode`);
    await page.screenshot({ path: `${OUT}/${label}-account-dark.jpg`, type: 'jpeg', quality: 60 });
  } else fail(`${label} /account`, 'no theme switch');
  if (!(await page.getByText(/TB-[0-9A-F]{4}-/).first().isVisible().catch(() => false))) fail(`${label} /account`, 'unique code not shown');
  await page.request.post(`${BASE}/api/auth/logout`); // keeps the two-session limit free for the next run
  await ctx.close();

  // the admin panel as the seeded super admin (MFA is switched off for this run)
  const actx = await browser.newContext({ ...contextOptions, locale: 'fa-IR', storageState: adminState });
  const admin = await actx.newPage();
  admin.on('pageerror', (e) => fail(`${label}-admin ${admin.url()}`, `JS error: ${e.message}`));
  await visit(admin, '/admin', `${label}-admin`, { mobile });
  const tabs = admin.getByRole('tab');
  const n = await tabs.count();
  if (n < 5) fail(`${label} /admin`, `only ${n} tabs for the super admin`);
  for (let i = 0; i < n; i++) {
    const name = (await tabs.nth(i).innerText()).trim();
    await tabs.nth(i).click();
    await admin.waitForLoadState('networkidle');
    const text = await admin.locator('main').innerText().catch(() => '');
    if (ERROR_TEXT.test(text)) fail(`${label} admin tab ${name}`, 'error screen shown');
    else ok(`${label} admin tab ${name}`);
    await admin.screenshot({ path: `${OUT}/${label}-admin-tab-${i}.jpg`, type: 'jpeg', quality: 60 });
  }
  await actx.close();
}

try {
  const env = { AUTH_PEPPER: process.env.AUTH_PEPPER ?? randomBytes(32).toString('hex'), DATABASE_URL: DB, PORT: String(API_PORT), NODE_ENV: 'development', SMS_PROVIDERS: 'console', ADMIN_MFA_ROLES: '', PAYMENT_GATEWAY: 'fake', LLM_BASE_URL: '', EMBEDDING_URL: '' };
  start('api', 'node', ['dist/main.js'], env, 'apps/api');
  await waitFor(`http://localhost:${API_PORT}/api/health`);
  // the production server, laid out as in apps/web/Dockerfile (standalone + static + public)
  const root = mkdtempSync(join(tmpdir(), 'tebyad-web-'));
  cpSync('apps/web/.next/standalone', root, { recursive: true });
  cpSync('apps/web/.next/static', join(root, 'apps/web/.next/static'), { recursive: true });
  cpSync('apps/web/public', join(root, 'apps/web/public'), { recursive: true });
  start('web', 'node', ['apps/web/server.js'], { PORT: String(WEB_PORT), HOSTNAME: 'localhost', NODE_ENV: 'production' }, root);
  await waitFor(`${BASE}/login`);
  const browser = await chromium.launch();
  // One admin sign-in (OTP resend has a 60 s cool-down); its cookie is reused on both screens.
  const setup = await browser.newContext({ locale: 'fa-IR' });
  const adminPage = await setup.newPage();
  // a fresh fake super admin per run (OTP allows 5 codes per number per hour)
  const adminMobile = `0999${String(Date.now() + 1).slice(-7)}`;
  const { Client } = createRequire(join(process.cwd(), 'apps/api/package.json'))('pg');
  const pg = new Client({ connectionString: DB });
  await pg.connect();
  const u = await pg.query("INSERT INTO users (mobile, first_name, last_name, academic_level, profile_completed_at) VALUES ($1, 'ادمین', 'آزمایشی', 'سایر', now()) RETURNING id", [adminMobile]);
  await pg.query("INSERT INTO user_roles (user_id, role) VALUES ($1, 'super_admin')", [u.rows[0].id]);
  await pg.end();
  await signIn(adminPage, adminMobile);
  ok('admin sign in');
  await seedExam(adminPage);
  const adminState = await setup.storageState();
  await scenario(browser, 'phone', { ...devices['Pixel 7'] }, adminState);
  await scenario(browser, 'desktop', { viewport: { width: 1366, height: 820 } }, adminState);
  await adminPage.request.post(`${BASE}/api/auth/logout`);
  await browser.close();
} catch (e) {
  fail('setup', e instanceof Error ? e.message : String(e));
} finally {
  for (const p of procs) p.kill('SIGTERM');
}

console.log(`\n${checks} checks passed, ${failures.length} failed. Screenshots: ${OUT}`);
if (failures.length) {
  console.log(failures.map((f) => ` - ${f}`).join('\n'));
  process.exit(1);
}
