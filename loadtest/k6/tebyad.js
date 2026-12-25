/**
 * Tebyad load test (TASK-018). Run against a staging copy, never production.
 *
 *   pnpm --filter api loadtest:seed -- 300        # fake users + sessions -> loadtest/.tokens.json
 *   k6 run -e BASE_URL=http://localhost:8080 -e PROFILE=smoke loadtest/k6/tebyad.js
 *   k6 run -e BASE_URL=... -e PROFILE=target -e VIDEO_ID=<uuid> loadtest/k6/tebyad.js
 *
 * All requests come from one IP, so raise RATE_LIMIT_PER_MINUTE on the test server
 * (otherwise most requests are 429 and the numbers mean nothing).
 *
 * Scenarios (weights follow the expected mix: reading > exams > video):
 *   browse   public pages: health, category tree
 *   clinical signed-in search + open article (the main daily use)
 *   exams    exam list, start a 20-question custom exam, answer, submit
 *   video    playback link + master playlist + first segments (needs VIDEO_ID)
 *   library  catalog list (public, cached 30 s), product page with access, «مال من»
 * Targets (thresholds): p95 < 500 ms for reads, < 400 ms for catalog pages,
 * < 1500 ms for exam submit, errors < 1%.
 *
 * Profile "peak" is the owner's target (DEC-071): about 1,000 users at the same
 * time (sum of the scenario VUs below) on one API node with DB_POOL_MAX=20.
 */
import http from 'k6/http';
import { check, group, sleep } from 'k6';
import { SharedArray } from 'k6/data';
import { Counter } from 'k6/metrics';

const BASE = __ENV.BASE_URL || 'http://localhost:8080';
const PROFILE = __ENV.PROFILE || 'smoke';
const VIDEO_ID = __ENV.VIDEO_ID || '';
const QUERIES = ['فشار خون', 'دیابت', 'آنتی بیوتیک', 'سردرد', 'pneumonia', 'درد قفسه سینه'];

const tokens = new SharedArray('tokens', () => JSON.parse(open(__ENV.TOKENS_FILE || '../.tokens.json')));
const rateLimited = new Counter('rate_limited');

// Virtual users per scenario for each profile. "target" is the planned peak; "stress" looks for the limit.
const PROFILES = {
  smoke: { browse: 1, clinical: 2, exams: 1, video: 1, library: 1, rampUp: '5s', duration: '30s', rampDown: '5s' },
  quick: { browse: 5, clinical: 60, exams: 20, video: 10, library: 20, rampUp: '20s', duration: '1m', rampDown: '10s' },
  target: { browse: 20, clinical: 150, exams: 60, video: 40, library: 60, rampUp: '2m', duration: '10m', rampDown: '1m' },
  peak: { browse: 50, clinical: 450, exams: 200, video: 150, library: 150, rampUp: '3m', duration: '10m', rampDown: '1m' },
  stress: { browse: 80, clinical: 700, exams: 300, video: 250, library: 300, rampUp: '3m', duration: '15m', rampDown: '1m' },
};
const base = PROFILES[PROFILE];
if (!base) throw new Error(`unknown PROFILE ${PROFILE}`);
// RAMP_UP / DURATION shorten a profile for a quick local check of the same VU mix.
const p = { ...base, rampUp: __ENV.RAMP_UP || base.rampUp, duration: __ENV.DURATION || base.duration };

const ramp = (vus) => ({
  executor: 'ramping-vus',
  startVUs: 0,
  stages: [
    { duration: p.rampUp, target: vus },
    { duration: p.duration, target: vus },
    { duration: p.rampDown, target: 0 },
  ],
  gracefulRampDown: '30s',
});

export const options = {
  noUsageReport: true,
  scenarios: {
    browse: { ...ramp(p.browse), exec: 'browse' },
    clinical: { ...ramp(p.clinical), exec: 'clinical' },
    exams: { ...ramp(p.exams), exec: 'exams' },
    library: { ...ramp(p.library), exec: 'library' },
    ...(VIDEO_ID ? { video: { ...ramp(p.video), exec: 'video' } } : {}),
  },
  thresholds: {
    http_req_failed: ['rate<0.01'],
    'http_req_duration{kind:read}': ['p(95)<500'],
    'http_req_duration{kind:write}': ['p(95)<800'],
    'http_req_duration{kind:submit}': ['p(95)<1500'],
    'http_req_duration{kind:media}': ['p(95)<300'],
    'http_req_duration{kind:catalog}': ['p(95)<400'],
    rate_limited: ['count==0'],
  },
  summaryTrendStats: ['avg', 'p(50)', 'p(95)', 'p(99)', 'max'],
};

function auth() {
  const token = tokens[(__VU - 1) % tokens.length];
  return { headers: { Cookie: `tebyad_session=${token}`, 'Content-Type': 'application/json' } };
}
function tagged(params, kind, name) {
  return { ...params, tags: { kind, name } };
}
function ok(res, label) {
  if (res.status === 429) rateLimited.add(1);
  return check(res, { [`${label} 2xx`]: (r) => r.status >= 200 && r.status < 300 });
}
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];

export function browse() {
  ok(http.get(`${BASE}/api/health`, tagged({}, 'read', 'health')), 'health');
  ok(http.get(`${BASE}/api/clinical/categories`, tagged({}, 'read', 'categories')), 'categories');
  sleep(2 + Math.random() * 3);
}

export function clinical() {
  const a = auth();
  group('search and read', () => {
    const res = http.get(`${BASE}/api/clinical/search?q=${encodeURIComponent(pick(QUERIES))}`, tagged(a, 'read', 'search'));
    if (!ok(res, 'search')) return;
    const items = res.json('items') || [];
    sleep(1 + Math.random() * 2);
    if (items.length) ok(http.get(`${BASE}/api/clinical/articles/${pick(items).id}`, tagged(a, 'read', 'article')), 'article');
  });
  sleep(5 + Math.random() * 10); // reading time
}

export function exams() {
  const a = auth();
  ok(http.get(`${BASE}/api/exams`, tagged(a, 'read', 'exam list')), 'exam list');
  const start = http.post(`${BASE}/api/exam-attempts`, JSON.stringify({ kind: 'custom', count: 20 }), tagged(a, 'write', 'exam start'));
  if (!ok(start, 'exam start')) return sleep(5);
  const attemptId = start.json('id');
  const total = start.json('questionCount') || 0;
  for (let i = 0; i < total; i++) {
    const q = http.get(`${BASE}/api/exam-attempts/${attemptId}/questions/${i}`, tagged(a, 'read', 'question'));
    if (!ok(q, 'question')) break;
    const options = q.json('options') || [];
    if (options.length) {
      const body = JSON.stringify({ questionId: q.json('questionId'), optionId: pick(options).id, reveal: false });
      ok(http.post(`${BASE}/api/exam-attempts/${attemptId}/answers`, body, tagged(a, 'write', 'answer')), 'answer');
    }
    sleep(2 + Math.random() * 6); // thinking time
  }
  ok(http.post(`${BASE}/api/exam-attempts/${attemptId}/submit`, null, tagged(a, 'submit', 'exam submit')), 'exam submit');
  sleep(5);
}

export function video() {
  const a = auth();
  const link = http.post(`${BASE}/api/videos/${VIDEO_ID}/playback`, null, tagged(a, 'write', 'playback'));
  if (!ok(link, 'playback')) return sleep(5);
  const master = `${BASE}${link.json('url')}`;
  const dir = master.slice(0, master.lastIndexOf('/') + 1);
  ok(http.get(master, tagged({}, 'media', 'master')), 'master');
  const variant = http.get(`${dir}v0.m3u8`, tagged({}, 'media', 'variant'));
  ok(variant, 'variant');
  const segments = (variant.body || '').split('\n').filter((l) => l.endsWith('.ts'));
  for (const seg of segments.slice(0, 5)) {
    ok(http.get(`${dir}${seg}`, tagged({}, 'media', 'segment')), 'segment');
    sleep(6); // one HLS segment = 6 s of video
  }
}

const KINDS = ['course', 'channel', 'podcast', 'book', 'flashcard_deck'];

export function library() {
  const a = auth();
  const list = http.get(`${BASE}/api/catalog/${pick(KINDS)}?limit=20`, tagged({}, 'catalog', 'catalog list'));
  if (!ok(list, 'catalog list')) return sleep(5);
  const items = list.json('items') || [];
  sleep(1 + Math.random() * 3);
  if (items.length) ok(http.get(`${BASE}/api/catalog/item/${pick(items).slug}`, tagged(a, 'catalog', 'product page')), 'product page');
  if (Math.random() < 0.2) ok(http.get(`${BASE}/api/catalog/mine`, tagged(a, 'catalog', 'mine')), 'mine');
  sleep(5 + Math.random() * 10);
}
