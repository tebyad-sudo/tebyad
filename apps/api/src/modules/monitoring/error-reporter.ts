import { randomUUID } from 'node:crypto';
import { Logger } from '@nestjs/common';

/**
 * Error tracking behind an interface (architecture row 22: GlitchTip).
 * GlitchTip speaks the Sentry ingest protocol, so SentryEnvelopeReporter posts
 * envelopes straight to the DSN: no SDK, no auto-instrumentation, and full
 * control over what leaves the server.
 *
 * Privacy (DEC-061): events carry the error type/message/stack, route, method,
 * release and environment only. Never request bodies, headers, cookies, IPs,
 * mobile numbers or user ids.
 */
export interface ErrorContext {
  route?: string;
  method?: string;
  source?: 'api' | 'worker' | 'web';
  job?: string;
  extra?: Record<string, string | number | boolean>;
}

export abstract class ErrorReporter {
  abstract report(err: unknown, ctx?: ErrorContext): void;
}

export class LogOnlyReporter extends ErrorReporter {
  report() {
    /* errors are already in the container log */
  }
}

interface Dsn {
  url: string;
  publicKey: string;
}

export function parseDsn(dsn: string): Dsn {
  const u = new URL(dsn);
  const projectId = u.pathname.split('/').filter(Boolean).pop();
  if (!u.username || !projectId) throw new Error('invalid DSN');
  const path = u.pathname.replace(/\/[^/]+\/?$/, '');
  return { url: `${u.protocol}//${u.host}${path}/api/${projectId}/envelope/`, publicKey: u.username };
}

/** Mobile numbers and long digit runs are masked in messages before sending. */
export function scrub(text: string): string {
  return text.replace(/\d{12,}/g, '[number]').replace(/(?:\+98|0)?9\d{9}/g, '[mobile]').replace(/\d{10,}/g, '[number]').slice(0, 2000);
}

function frames(stack: string | undefined) {
  if (!stack) return undefined;
  return stack
    .split('\n')
    .slice(1, 40)
    .map((l) => /at (?:(.+?) \()?(.+?):(\d+):(\d+)\)?$/.exec(l.trim()))
    .filter((m): m is RegExpExecArray => !!m)
    .map((m) => ({ function: m[1] ?? '?', filename: m[2]!.replace(/^file:\/\//, '').replace(/.*\/(apps|node_modules)\//, '$1/'), lineno: Number(m[3]), colno: Number(m[4]), in_app: !m[2]!.includes('node_modules') }))
    .reverse();
}

export class SentryEnvelopeReporter extends ErrorReporter {
  private readonly log = new Logger('ErrorReporter');
  private readonly dsn: Dsn;
  private sentThisMinute = 0;
  private minute = 0;

  constructor(
    dsn: string,
    private readonly environment: string,
    private readonly release: string,
    private readonly maxPerMinute = 60,
  ) {
    super();
    this.dsn = parseDsn(dsn);
  }

  /** Builds the event (exported shape is tested). */
  buildEvent(err: unknown, ctx: ErrorContext = {}) {
    const e = err instanceof Error ? err : new Error(typeof err === 'string' ? err : 'non-error thrown');
    return {
      event_id: randomUUID().replace(/-/g, ''),
      timestamp: Date.now() / 1000,
      platform: ctx.source === 'web' ? 'javascript' : 'node',
      level: 'error',
      environment: this.environment,
      release: this.release,
      server_name: undefined,
      transaction: ctx.route ? `${ctx.method ?? ''} ${ctx.route}`.trim() : ctx.job,
      tags: { source: ctx.source ?? 'api', ...(ctx.job ? { job: ctx.job } : {}) },
      extra: ctx.extra,
      exception: { values: [{ type: e.name, value: scrub(e.message), stacktrace: { frames: frames(e.stack) } }] },
    };
  }

  report(err: unknown, ctx?: ErrorContext) {
    const m = Math.floor(Date.now() / 60_000);
    if (m !== this.minute) {
      this.minute = m;
      this.sentThisMinute = 0;
    }
    if (++this.sentThisMinute > this.maxPerMinute) return; // error storm: keep the tracker and the network alive
    const event = this.buildEvent(err, ctx);
    const body = [JSON.stringify({ event_id: event.event_id, sent_at: new Date().toISOString() }), JSON.stringify({ type: 'event' }), JSON.stringify(event)].join('\n');
    void fetch(this.dsn.url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-sentry-envelope',
        'X-Sentry-Auth': `Sentry sentry_version=7, sentry_key=${this.dsn.publicKey}, sentry_client=tebyad/1.0`,
      },
      body,
      signal: AbortSignal.timeout(5000),
    }).catch((x: unknown) => this.log.warn(`error report not sent: ${String(x)}`));
  }
}
