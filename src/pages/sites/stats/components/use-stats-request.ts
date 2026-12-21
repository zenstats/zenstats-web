import { useEffect, useState } from "react";
import type { BaseResponse } from "@utils/axios";
import type { StatsRequest } from "@/pages/sites/types/interfaces";

export type StatsApi<T> = (query: StatsRequest, signal?: AbortSignal) => Promise<BaseResponse<T>>;

export function useStatsRequest<T>(api: StatsApi<T>, query: StatsRequest, enabled = true) {
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{
    api: StatsApi<T>;
    query: StatsRequest;
    attempt: number;
    data: T | null;
  }>();

  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    const { signal } = controller;
    const finish = (data: T | null) => {
      if (!signal.aborted) setResult({ api, query, attempt, data });
    };
    api(query, signal).then(
      (res) => finish(res.code === 200 ? res.data : null),
      () => finish(null),
    );
    return () => controller.abort();
  }, [api, query, enabled, attempt]);

  // Never render a previous response under a new date range or domain.
  const current = enabled && result?.query === query && result.api === api && result.attempt === attempt;
  return {
    data: current ? result.data : null,
    loading: enabled && !current,
    failed: current && result.data == null,
    retry: () => setAttempt((n) => n + 1),
  };
}
