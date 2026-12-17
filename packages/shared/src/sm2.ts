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
  else intervalDays = Math.round(state.intervalDays * ease);

  return { repetitions, intervalDays, easeFactor: round2(ease) };
}

/** Next due date for a review done at `reviewedAt`. */
export function sm2DueDate(reviewedAt: Date, state: Sm2State): Date {
  return new Date(reviewedAt.getTime() + state.intervalDays * 24 * 60 * 60 * 1000);
}

const round2 = (n: number) => Math.round(n * 100) / 100;
