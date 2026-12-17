"use client";

import { useCallback, useEffect, useState } from "react";
import { api, ApiError } from "./api";

const toApiError = (e: unknown) => (e instanceof ApiError ? e : new ApiError(0, "NETWORK", "ارتباط با سرور برقرار نشد"));

/** Loads `path` on mount and when it changes. `reload()` fetches again. */
export function useApi<T>(path: string | null) {
  const [state, setState] = useState<{ data: T | null; error: ApiError | null; path: string | null }>({ data: null, error: null, path: null });
  const [tick, setTick] = useState(0);

  useEffect(() => {
    if (!path) return;
    let cancelled = false;
    api<T>(path).then(
      (data) => !cancelled && setState({ data, error: null, path }),
      (e: unknown) => !cancelled && setState({ data: null, error: toApiError(e), path }),
    );
    return () => {
      cancelled = true;
    };
  }, [path, tick]);

  const reload = useCallback(() => setTick((t) => t + 1), []);
  const loading = path !== null && state.path !== path;
  return { data: state.path === path ? state.data : null, error: state.path === path ? state.error : null, loading, reload };
}

export { toApiError };

/** Unique key for one purchase attempt (Idempotency-Key header). */
export const newIdempotencyKey = () => crypto.randomUUID();
