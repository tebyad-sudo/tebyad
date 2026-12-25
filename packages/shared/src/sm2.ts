/**
 * SM-2 spaced repetition (DEC-035). Pure function so the same code runs on the
 * server and offline in the browser (flashcard review is offline-first).
 *
 * Grade scale is the classic 0..5:
 *   5 perfect, 4 correct after hesitation, 3 correct with difficulty,
 *   2 wrong but easy to recall, 1 wrong, 0 blackout.
 */

export interface Sm2State {
  /** Number of consecutive successful reviews. */
  repetitions: number;
  /** Current interval in days. */
  intervalDays: number;
  /** Easiness factor, never below 1.3. */
  easeFactor: number;
}

export type Sm2Grade = 0 | 1 | 2 | 3 | 4 | 5;

export const SM2_INITIAL: Sm2State = { repetitions: 0, intervalDays: 0, easeFactor: 2.5 };

const MIN_EASE = 1.3;

export function sm2Review(state: Sm2State, grade: Sm2Grade): Sm2State {
  if (!Number.isInteger(grade) || grade < 0 || grade > 5) throw new RangeError('grade must be 0..5');

  const ease = Math.max(
    MIN_EASE,
    state.easeFactor + (0.1 - (5 - grade) * (0.08 + (5 - grade) * 0.02)),
  );

  if (grade < 3) {
    return { repetitions: 0, intervalDays: 1, easeFactor: round2(ease) };
  }

  const repetitions = state.repetitions + 1;
  let intervalDays: number;
  if (repetitions === 1) intervalDays = 1;
  else if (repetitions === 2) intervalDays = 6;
  else intervalDays = Math.ceil(state.intervalDays * ease);

  return { repetitions, intervalDays, easeFactor: round2(ease) };
}

/** Next due date for a review done at `reviewedAt`. */
export function sm2DueDate(reviewedAt: Date, state: Sm2State): Date {
  return new Date(reviewedAt.getTime() + state.intervalDays * 24 * 60 * 60 * 1000);
}

const round2 = (n: number) => Math.round(n * 100) / 100;

// ---------------------------------------------------------------------------
// Full card scheduler (reference spec §5.3, FLSH-01; DEC-035, DEC-072)
// ---------------------------------------------------------------------------

/**
 * Learning phase of a card:
 * 0 new, 1 after the 1-minute step, 2 after the 10-minute step, 3 graduated (daily SM-2).
 */
export type LearningStep = 0 | 1 | 2 | 3;

export interface CardSchedule extends Sm2State {
  learningStep: LearningStep;
  dueAt: Date;
  /** Consolidated: interval of 21 days or more after at least 4 successful reviews. */
  mastered: boolean;
}

/** The four buttons: دوباره، سخت، خوب، آسان. */
export const UI_GRADES = { again: 1, hard: 3, good: 4, easy: 5 } as const;

export const LEARNING_STEPS_MINUTES = [1, 10] as const;
export const MASTERED_MIN_INTERVAL = 21;
export const MASTERED_MIN_REPETITIONS = 4;
const DAY_MS = 86_400_000;
const MIN_MS = 60_000;

export const newCardSchedule = (now: Date): CardSchedule => ({ ...SM2_INITIAL, learningStep: 0, dueAt: now, mastered: false });

/**
 * Deterministic number in [0, 1) from a string (FNV-1a). Fuzz must not use
 * Math.random: the server rebuilds states by replaying review logs, and every
 * replay (and every offline device) has to reach the same due date.
 */
export function fuzzUnit(seed: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0) / 0x1_0000_0000;
}

/** ±5% (at least ±1 day) on intervals above 6 days, so reviews do not pile up on one day. */
export function fuzzInterval(days: number, unit: number): number {
  if (days <= 6) return days;
  const range = Math.max(1, Math.round(days * 0.05));
  return days + Math.floor(unit * (2 * range + 1)) - range;
}

/**
 * Next schedule of a card after one review.
 * - New cards pass two same-day steps (1 and 10 minutes); «آسان» graduates at once.
 *   «دوباره» during learning restarts at the 1-minute step.
 * - Graduated cards follow SM-2 (ease floor 1.3; 1, 6, then interval × ease) with fuzz.
 * `fuzzSeed` should identify the review (card id + review time).
 */
export function scheduleCard(current: CardSchedule, grade: Sm2Grade, reviewedAt: Date, fuzzSeed = ''): CardSchedule {
  if (!Number.isInteger(grade) || grade < 0 || grade > 5) throw new RangeError('grade must be 0..5');
  const at = reviewedAt.getTime();
  const base = { repetitions: current.repetitions, intervalDays: current.intervalDays, easeFactor: current.easeFactor };

  if (current.learningStep < 3) {
    if (grade < 3) {
      return { ...base, repetitions: 0, intervalDays: 0, learningStep: 1, dueAt: new Date(at + LEARNING_STEPS_MINUTES[0] * MIN_MS), mastered: false };
    }
    if (current.learningStep < 2 && grade < 5) {
      return { ...base, repetitions: 0, intervalDays: 0, learningStep: 2, dueAt: new Date(at + LEARNING_STEPS_MINUTES[1] * MIN_MS), mastered: false };
    }
    // Graduates now: step 2 passed, or «آسان» on a new/1-minute card. Falls through to SM-2.
  }

  const next = sm2Review(base, grade);
  const intervalDays = grade >= 3 ? fuzzInterval(next.intervalDays, fuzzUnit(fuzzSeed)) : next.intervalDays;
  return {
    ...next,
    intervalDays,
    learningStep: 3,
    dueAt: new Date(at + intervalDays * DAY_MS),
    mastered: intervalDays >= MASTERED_MIN_INTERVAL && next.repetitions >= MASTERED_MIN_REPETITIONS,
  };
}
