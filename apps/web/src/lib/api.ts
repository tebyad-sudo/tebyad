/**
 * Minimal typed client for the NestJS API. Same-origin `/api/*` (proxied), so the
 * httpOnly session cookie is sent automatically.
 */
export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly body: Record<string, unknown> = {},
  ) {
    super(message);
  }
}

/** Send data with `json`; a string `body` would go out as text/plain, which the API refuses, so it is not accepted. */
export async function api<T>(path: string, init: Omit<RequestInit, "body"> & { json?: unknown } = {}): Promise<T> {
  const { json, headers, ...rest } = init;
  const res = await fetch(`/api${path}`, {
    credentials: "include",
    ...rest,
    headers: { ...(json !== undefined ? { "Content-Type": "application/json" } : {}), ...headers },
    body: json !== undefined ? JSON.stringify(json) : undefined,
  });
  if (res.status === 204) return undefined as T;
  const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    const message = typeof body.message === "string" ? body.message : "خطایی رخ داد. دوباره تلاش کنید";
    throw new ApiError(res.status, String(body.code ?? "UNKNOWN"), message, body);
  }
  return body as T;
}

export interface Profile {
  id: string;
  mobile: string;
  firstName: string | null;
  lastName: string | null;
  academicLevel: string | null;
  university: string | null;
  profileCompleted: boolean;
  onboardingCompleted: boolean;
  access: { active: boolean; source: string | null; endsAt: string | null; grace?: boolean };
  roles: string[];
}

export interface SessionView {
  id: string;
  deviceLabel: string | null;
  createdAt: string;
  lastSeenAt: string;
  current?: boolean;
}

export type VerifyResult =
  | { status: "logged_in"; isNewUser: boolean; user: Profile }
  | { status: "session_limit"; ticket: string; sessions: SessionView[] };

export interface CategoryNode {
  id: string;
  title: string;
  slug: string;
  children: CategoryNode[];
}

export interface SearchItem {
  id: string;
  title: string;
  summary: string | null;
  categoryId: string;
}

export interface Plan {
  id: string;
  code: string;
  title: string;
  durationDays: number;
  priceRial: string;
}

/** Fired after login/logout/profile change so the header refreshes. */
export const AUTH_CHANGED_EVENT = "tebyad:auth-changed";
export const notifyAuthChanged = () => window.dispatchEvent(new Event(AUTH_CHANGED_EVENT));
