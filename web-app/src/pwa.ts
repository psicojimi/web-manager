import { useSyncExternalStore } from "react";

export interface PwaState {
  isOffline: boolean;
  offlineReady: boolean;
  updateReady: boolean;
}

let state: PwaState = {
  isOffline: typeof navigator !== "undefined" ? !navigator.onLine : false,
  offlineReady: false,
  updateReady: false,
};

let waitingWorker: ServiceWorker | null = null;
const listeners = new Set<() => void>();

function emit(patch: Partial<PwaState>) {
  state = { ...state, ...patch };
  for (const fn of listeners) fn();
}

export function usePwaState(): PwaState {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => state,
    () => state
  );
}

export function applyPwaUpdate(): void {
  if (waitingWorker) {
    waitingWorker.postMessage({ type: "SKIP_WAITING" });
  } else {
    window.location.reload();
  }
}

export function registerPwa(): void {
  if (typeof window === "undefined") return;

  window.addEventListener("online", () => emit({ isOffline: false }));
  window.addEventListener("offline", () => emit({ isOffline: true }));

  if (!("serviceWorker" in navigator) || !import.meta.env.PROD) return;

  window.addEventListener("load", () => {
    let refreshing = false;
    // (the first visit: the worker takes over a page that is already the newest)
    let first = !navigator.serviceWorker.controller;
    navigator.serviceWorker.addEventListener("controllerchange", () => {
      if (first) {
        first = false;
        return;
      }
      if (refreshing) return;
      refreshing = true;
      window.location.reload();
    });

    navigator.serviceWorker
      .register("./sw.js", { scope: "./" })
      .then((reg) => {
        if (reg.waiting) {
          waitingWorker = reg.waiting;
          emit({ updateReady: true });
        } else if (reg.active) {
          emit({ offlineReady: true });
        }

        reg.addEventListener("updatefound", () => {
          const worker = reg.installing;
          if (!worker) return;
          worker.addEventListener("statechange", () => {
            if (worker.state === "installed") {
              if (navigator.serviceWorker.controller) {
                waitingWorker = worker;
                emit({ updateReady: true });
              } else {
                emit({ offlineReady: true });
              }
            }
          });
        });
      })
      .catch(() => {
        // Ignore SW registration failures in restricted webviews (e.g. non-HTTPS)
      });
  });
}
