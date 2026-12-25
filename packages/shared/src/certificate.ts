/**
 * Course certificate eligibility (DEC-042):
 *   total course quiz score > 50%  AND  every video watched completely.
 * Quiz results never block watching (only the certificate).
 *
 * OPEN (Q in 04-open-questions.md): when a quiz is retaken, does the best or
 * the last attempt count? Default here is "best"; the policy is a parameter so
 * the owner's answer only changes configuration.
 */

export type AttemptPolicy = 'best' | 'last';

export interface QuizAttemptResult {
  quizId: string;
  score: number;
  maxScore: number;
  /** ISO time or Date, used for the "last" policy. */
  submittedAt: Date;
}

export interface CertificateInput {
  /** All quizzes of the course with their max score (unattempted quizzes count as 0). */
  quizzes: { quizId: string; maxScore: number }[];
  attempts: QuizAttemptResult[];
  totalVideos: number;
  completedVideos: number;
  policy?: AttemptPolicy;
  /** Reaching it is enough (owner 12-25, DEC-082: "50% passes"). Default 50 (percent). */
  thresholdPercent?: number;
}

export interface CertificateDecision {
  eligible: boolean;
  scorePercent: number;
  allVideosWatched: boolean;
}

export function evaluateCertificate(input: CertificateInput): CertificateDecision {
  const policy = input.policy ?? 'best';
  const threshold = input.thresholdPercent ?? 50;

  let earned = 0;
  let max = 0;
  for (const q of input.quizzes) {
    max += q.maxScore;
    const tries = input.attempts.filter((a) => a.quizId === q.quizId);
    if (tries.length === 0) continue;
    const chosen =
      policy === 'best'
        ? tries.reduce((a, b) => (b.score > a.score ? b : a))
        : tries.reduce((a, b) => (b.submittedAt > a.submittedAt ? b : a));
    earned += Math.min(chosen.score, q.maxScore);
  }

  const scorePercent = max > 0 ? Math.round((earned / max) * 1000) / 10 : 0;
  const allVideosWatched = input.totalVideos > 0 && input.completedVideos >= input.totalVideos;
  return {
    eligible: max > 0 && scorePercent >= threshold && allVideosWatched,
    scorePercent,
    allVideosWatched,
  };
}
