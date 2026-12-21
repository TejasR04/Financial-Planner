"use client";

import { useEffect, useSyncExternalStore } from "react";
import { api, ApiError, type ApiUncategorizedBudgetTransaction } from "@/lib/api-client";

type Snapshot = {
  rows: ApiUncategorizedBudgetTransaction[] | null;
  loading: boolean;
  error: string | null;
};

const initial: Snapshot = { rows: null, loading: true, error: null };
const listeners = new Set<() => void>();
let snapshot = initial;
let generation: number | undefined;
let request: AbortController | undefined;

function publish(next: Snapshot) {
  snapshot = next;
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size > 0) return;
    request?.abort();
    request = undefined;
    snapshot = initial;
    generation = undefined;
  };
}

async function reload() {
  request?.abort();
  const controller = new AbortController();
  request = controller;
  publish({ ...snapshot, loading: true, error: null });
  try {
    const rows = await api.budgets.reviewQueue(controller.signal);
    if (!controller.signal.aborted) publish({ rows, loading: false, error: null });
  } catch (error) {
    if (!controller.signal.aborted) publish({
      ...snapshot,
      loading: false,
      error: error instanceof ApiError ? error.message : "Couldn't load the review queue.",
    });
  }
}

function remove(id: string) {
  publish({ ...snapshot, rows: snapshot.rows?.filter((row) => row.id !== id) ?? null });
}

export function useReviewQueue(dataGeneration: number) {
  const state = useSyncExternalStore(subscribe, () => snapshot, () => initial);
  useEffect(() => {
    if (generation === dataGeneration) return;
    generation = dataGeneration;
    void reload();
  }, [dataGeneration]);
  return { ...state, reload, remove };
}
