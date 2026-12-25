import {
  discountFor,
  evaluateCertificate,
  maskMobile,
  normalizeIranMobile,
  normalizePersian,
  scoreExam,
  sm2Review,
  scheduleCard,
  newCardSchedule,
  fuzzInterval,
  fuzzUnit,
  SM2_INITIAL,
  toEnglishDigits,
  formatToman,
  tomanToRial,
} from './index.js';

describe('normalizePersian', () => {
  it('maps Arabic letter variants to Persian', () => {
    expect(normalizePersian('كيك')).toBe('کیک');
    expect(normalizePersian('ي')).toBe(normalizePersian('ی'));
  });

  it('removes diacritics and tatweel', () => {
    expect(normalizePersian('مُحَمَّد')).toBe('محمد');
    expect(normalizePersian('بـــیمار')).toBe('بیمار');
  });

  it('turns ZWNJ into a space and collapses whitespace', () => {
    expect(normalizePersian('می\u200Cشود')).toBe('می شود');
    expect(normalizePersian('  فشار   خون  ')).toBe('فشار خون');
  });

  it('converts digits and lower-cases latin', () => {
    expect(normalizePersian('ACE ۱۲۳ ٤٥')).toBe('ace 123 45');
  });

  it('handles empty input', () => {
    expect(normalizePersian(null)).toBe('');
    expect(normalizePersian('')).toBe('');
  });

  it('is idempotent', () => {
    const once = normalizePersian('دارو‌های ضدّ فشارِ خون ۲');
    expect(normalizePersian(once)).toBe(once);
  });
});

describe('toEnglishDigits', () => {
  it('converts both digit systems', () => {
    expect(toEnglishDigits('۰۹۱۲٣٤')).toBe('091234');
  });
});

describe('normalizeIranMobile', () => {
  it.each([
    ['09121234567', '09121234567'],
    ['۰۹۱۲۱۲۳۴۵۶۷', '09121234567'],
    ['+98 912 123 4567', '09121234567'],
    ['00989121234567', '09121234567'],
    ['989121234567', '09121234567'],
    ['9121234567', '09121234567'],
  ])('%s -> %s', (input, expected) => {
    expect(normalizeIranMobile(input)).toBe(expected);
  });

  it.each(['', '0912123456', '08121234567', 'abc', '+1 555 1234567'])('rejects %s', (input) => {
    expect(normalizeIranMobile(input)).toBeNull();
  });

  it('masks', () => {
    expect(maskMobile('09121234567')).toBe('0912***4567');
  });
});

describe('scoreExam (DEC-033)', () => {
  const rules = { pointsPerQuestion: 3, passScore: 150 };

  it("matches the owner's example: 200 questions, +3/-1, pass when > 150", () => {
    // 60 correct, 30 wrong, 110 unanswered -> 180 - 30 = 150 -> NOT passed (must be > 150)
    const answers = [
      ...Array.from({ length: 60 }, () => ({ lessonId: 'a', isCorrect: true })),
      ...Array.from({ length: 30 }, () => ({ lessonId: 'a', isCorrect: false })),
      ...Array.from({ length: 110 }, () => ({ lessonId: 'b', isCorrect: null })),
    ];
    const r = scoreExam(answers, rules);
    expect(r.maxScore).toBe(600);
    expect(r.negativePoints).toBe(30);
    expect(r.score).toBe(150);
    expect(r.passed).toBe(false);
    expect(r.unanswered).toBe(110);
    expect(r.percentCorrect).toBe(30);

    const one = scoreExam([...answers.slice(0, 89), { lessonId: 'a', isCorrect: true }, ...answers.slice(90)], rules);
    expect(one.score).toBe(154);
    expect(one.passed).toBe(true);
  });

  it('breaks down by lesson', () => {
    const r = scoreExam(
      [
        { lessonId: 'cardio', isCorrect: true },
        { lessonId: 'cardio', isCorrect: false },
        { lessonId: 'neuro', isCorrect: null },
      ],
      { pointsPerQuestion: 3, passScore: null },
    );
    expect(r.passed).toBeNull();
    expect(r.byLesson.find((l) => l.lessonId === 'cardio')).toMatchObject({ correct: 1, wrong: 1, percentCorrect: 50 });
    expect(r.byLesson.find((l) => l.lessonId === 'neuro')).toMatchObject({ unanswered: 1, percentCorrect: 0 });
  });
});

describe('sm2Review', () => {
  it('follows 1, 6, then interval × ease', () => {
    let s = sm2Review(SM2_INITIAL, 5);
    expect(s).toMatchObject({ repetitions: 1, intervalDays: 1 });
    s = sm2Review(s, 5);
    expect(s).toMatchObject({ repetitions: 2, intervalDays: 6 });
    s = sm2Review(s, 4);
    expect(s.repetitions).toBe(3);
    expect(s.intervalDays).toBe(Math.ceil(6 * s.easeFactor));
  });

  it('resets on failure and never drops ease below 1.3', () => {
    let s = { repetitions: 5, intervalDays: 40, easeFactor: 1.35 };
    s = sm2Review(s, 0);
    expect(s).toEqual({ repetitions: 0, intervalDays: 1, easeFactor: 1.3 });
  });

  it('rejects invalid grades', () => {
    expect(() => sm2Review(SM2_INITIAL, 6 as never)).toThrow(RangeError);
  });
});

describe('scheduleCard (reference §5.3, DEC-072)', () => {
  const t0 = new Date('2027-01-01T08:00:00Z');
  const min = (d: Date) => (d.getTime() - t0.getTime()) / 60_000;
  const days = (d: Date, from: Date) => Math.round((d.getTime() - from.getTime()) / 86_400_000);

  it('runs a new card through the 1- and 10-minute steps before day 1', () => {
    let s = scheduleCard(newCardSchedule(t0), 1, t0);
    expect(s).toMatchObject({ learningStep: 1, repetitions: 0 });
    expect(min(s.dueAt)).toBe(1);
    s = scheduleCard(s, 4, t0);
    expect(s.learningStep).toBe(2);
    expect(min(s.dueAt)).toBe(10);
    s = scheduleCard(s, 4, t0);
    expect(s).toMatchObject({ learningStep: 3, repetitions: 1, intervalDays: 1 });
  });

  it('graduates a new card at once on «آسان»', () => {
    const s = scheduleCard(newCardSchedule(t0), 5, t0);
    expect(s).toMatchObject({ learningStep: 3, repetitions: 1, intervalDays: 1 });
  });

  it('restarts learning on «دوباره» at the 10-minute step', () => {
    let s = scheduleCard(newCardSchedule(t0), 3, t0);
    expect(s.learningStep).toBe(2);
    s = scheduleCard(s, 1, t0);
    expect(s.learningStep).toBe(1);
    expect(min(s.dueAt)).toBe(1);
  });

  it('applies the Wozniak ease formula with floor 1.3 and resets a lapsed card to 1 day', () => {
    const graduated = { repetitions: 5, intervalDays: 40, easeFactor: 1.35, learningStep: 3 as const, dueAt: t0, mastered: true };
    const s = scheduleCard(graduated, 1, t0);
    expect(s).toMatchObject({ repetitions: 0, intervalDays: 1, easeFactor: 1.3, learningStep: 3, mastered: false });
    expect(days(s.dueAt, t0)).toBe(1);
  });

  it('marks a card mastered at 21+ days after 4 reviews', () => {
    let s = scheduleCard(newCardSchedule(t0), 5, t0, 'a');
    let at = t0;
    for (const seed of ['b', 'c', 'd']) {
      at = s.dueAt;
      s = scheduleCard(s, 5, at, seed);
    }
    expect(s.repetitions).toBe(4);
    expect(s.intervalDays).toBeGreaterThanOrEqual(21);
    expect(s.mastered).toBe(true);
  });

  it('is deterministic for the same seed (offline devices and server replay agree)', () => {
    const g = { repetitions: 3, intervalDays: 30, easeFactor: 2.5, learningStep: 3 as const, dueAt: t0, mastered: true };
    expect(scheduleCard(g, 4, t0, 'card-1|2027').dueAt).toEqual(scheduleCard(g, 4, t0, 'card-1|2027').dueAt);
  });

  it('fuzzes only above 6 days, within ±5% (at least ±1 day)', () => {
    expect(fuzzInterval(6, 0.99)).toBe(6);
    expect(fuzzInterval(100, 0)).toBe(95);
    expect(fuzzInterval(100, 0.9999)).toBe(105);
    expect(fuzzInterval(10, 0)).toBe(9);
    const u = fuzzUnit('x');
    expect(u).toBeGreaterThanOrEqual(0);
    expect(u).toBeLessThan(1);
  });

  it('rejects invalid grades', () => {
    expect(() => scheduleCard(newCardSchedule(t0), 7 as never, t0)).toThrow(RangeError);
  });
});

describe('evaluateCertificate (DEC-042)', () => {
  const quizzes = [
    { quizId: 'q1', maxScore: 10 },
    { quizId: 'q2', maxScore: 10 },
  ];
  const t = (d: number) => new Date(2026, 0, d);

  it('requires >= 50% and all videos watched', () => {
    const attempts = [
      { quizId: 'q1', score: 6, maxScore: 10, submittedAt: t(1) },
      { quizId: 'q2', score: 5, maxScore: 10, submittedAt: t(1) },
    ];
    expect(evaluateCertificate({ quizzes, attempts, totalVideos: 3, completedVideos: 3 })).toEqual({
      eligible: true,
      scorePercent: 55,
      allVideosWatched: true,
    });
    expect(evaluateCertificate({ quizzes, attempts, totalVideos: 3, completedVideos: 2 }).eligible).toBe(false);
  });

  it('exactly 50% is enough (owner 12-25), just under is not', () => {
    const attempts = [{ quizId: 'q1', score: 10, maxScore: 10, submittedAt: t(1) }];
    expect(evaluateCertificate({ quizzes, attempts, totalVideos: 1, completedVideos: 1 }).eligible).toBe(true);
    const under = [{ quizId: 'q1', score: 9, maxScore: 10, submittedAt: t(1) }, { quizId: 'q2', score: 0.9, maxScore: 10, submittedAt: t(1) }];
    expect(evaluateCertificate({ quizzes, attempts: under, totalVideos: 1, completedVideos: 1 }).eligible).toBe(false);
  });

  it('supports best vs last attempt policy', () => {
    const attempts = [
      { quizId: 'q1', score: 10, maxScore: 10, submittedAt: t(1) },
      { quizId: 'q1', score: 2, maxScore: 10, submittedAt: t(2) },
      { quizId: 'q2', score: 4, maxScore: 10, submittedAt: t(1) },
    ];
    const base = { quizzes, attempts, totalVideos: 1, completedVideos: 1 };
    expect(evaluateCertificate({ ...base, policy: 'best' }).scorePercent).toBe(70);
    expect(evaluateCertificate({ ...base, policy: 'last' }).scorePercent).toBe(30);
  });
});

describe('money', () => {
  it('converts toman to rial and formats', () => {
    expect(tomanToRial(1000)).toBe(10000n);
    expect(formatToman(10000n)).toContain('تومان');
  });
});

describe('discountFor', () => {
  it('percent rounds down', () => {
    expect(discountFor(999n, { percentOff: 10, amountOffRial: null })).toBe(99n);
    expect(discountFor(1_000_000n, { percentOff: 100, amountOffRial: null })).toBe(1_000_000n);
  });
  it('fixed amount is capped at the price', () => {
    expect(discountFor(500n, { percentOff: null, amountOffRial: 200n })).toBe(200n);
    expect(discountFor(500n, { percentOff: null, amountOffRial: 900n })).toBe(500n);
  });
  it('rejects invalid rules', () => {
    expect(() => discountFor(500n, { percentOff: 0, amountOffRial: null })).toThrow(RangeError);
    expect(() => discountFor(500n, { percentOff: null, amountOffRial: null })).toThrow(RangeError);
  });
});
