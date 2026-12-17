"use client";

import { useCallback, useEffect, useEffectEvent, useState } from "react";

interface PollState<T> {
  key: string;
  data: T | undefined;
  error: unknown;
  /** Client clock at the last successful fetch; used as "now" for relative times. */
  fetchedAt: number;
}

export interface PollResult<T> {
  data: T | undefined;
  error: unknown;
  fetchedAt: number;
  loading: boolean;
  refresh: () => void;
}

/**
 * Fetches on mount and every `intervalMs` while the tab is visible (SC-P6: 2 s polling).
 * Polling stops while the tab is hidden and when Next hides the route (Activity cleans up effects),
 * and restarts with an immediate fetch when it becomes visible again.
 */
export function usePolling<T>(
  key: string,
  fetcher: (signal: AbortSignal) => Promise<T>,
  intervalMs = 2000,
): PollResult<T> {
  const [state, setState] = useState<PollState<T>>({
    key,
    data: undefined,
    error: undefined,
    fetchedAt: 0,
  });
  const [nonce, setNonce] = useState(0);

  const runFetch = useEffectEvent((signal: AbortSignal) => fetcher(signal));

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let controller: AbortController | undefined;
    let stopped = false;

    const tick = async () => {
      clearTimeout(timer);
      controller?.abort();
      const c = new AbortController();
      controller = c;
      try {
        const data = await runFetch(c.signal);
        if (stopped || c.signal.aborted) return;
        setState({ key, data, error: undefined, fetchedAt: Date.now() });
      } catch (error) {
        if (stopped || c.signal.aborted) return;
        setState((prev) => ({
          key,
          data: prev.key === key ? prev.data : undefined,
          error,
          fetchedAt: prev.key === key ? prev.fetchedAt : Date.now(),
        }));
      }
      if (!stopped && document.visibilityState === "visible") {
        timer = setTimeout(tick, intervalMs);
      }
    };

    const onVisibility = () => {
      if (document.visibilityState === "visible") void tick();
      else {
        clearTimeout(timer);
        controller?.abort();
      }
    };

    void tick();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      stopped = true;
      clearTimeout(timer);
      controller?.abort();
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [key, intervalMs, nonce]);

  const refresh = useCallback(() => setNonce((n) => n + 1), []);
  const current = state.key === key;
  return {
    data: current ? state.data : undefined,
    error: current ? state.error : undefined,
    fetchedAt: state.fetchedAt,
    loading: !current || (state.data === undefined && state.error === undefined),
    refresh,
  };
}
