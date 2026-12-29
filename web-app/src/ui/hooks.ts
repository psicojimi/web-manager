import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { formatValue, fromPosition, positions, toPosition, type FwParam } from "../fw/fwParams";

/** Whether a media query matches now. */
export function useMedia(query: string): boolean {
  return useSyncExternalStore(
    (cb) => {
      const m = matchMedia(query);
      m.addEventListener("change", cb);
      return () => m.removeEventListener("change", cb);
    },
    () => matchMedia(query).matches
  );
}

/** A phone, upright or on its side. The same queries as in global.css. */
export const PHONE = "(max-width: 819px), (max-height: 500px)";
/** The phone on its side. */
export const SIDEWAYS = "(max-height: 500px) and (min-width: 560px)";
export const WIDE = "(min-width: 820px) and (min-height: 501px)";

const SEND_MS = 45;

/**
 * A control's position while it is being moved. The position is held locally during the gesture (so status lines
 * don't fight the finger) and drawn at every frame; values go out, and through the whole page, less often.
 */
export function usePosition(param: FwParam, value: number | null, onChange: (v: number) => void, home?: number | null) {
  const max = Math.max(1, positions(param));
  const [local, setLocal] = useState<number | null>(null);
  const timer = useRef<number | null>(null);
  const sentAt = useRef(0);
  const pending = useRef<number | null>(null);
  const send = useRef(onChange);
  useEffect(() => {
    send.current = onChange;
  });

  const clamp = (p: number) => Math.max(0, Math.min(max, Math.round(p)));
  const cur = value ?? param.def ?? home ?? param.lo;
  const pos = clamp(local ?? toPosition(param, cur));
  const shown = local != null ? fromPosition(param, pos) : cur;

  const flush = () => {
    if (timer.current != null) clearTimeout(timer.current);
    timer.current = null;
    if (pending.current != null) {
      const p = pending.current;
      pending.current = null;
      sentAt.current = performance.now();
      send.current(fromPosition(param, p));
    }
  };

  return {
    max,
    pos,
    frac: pos / max,
    active: local != null,
    text: value == null && local == null ? "—" : formatValue(param, shown),
    hold: () => setLocal(pos),
    move: (p: number) => {
      const next = clamp(p);
      if (next === pos && local != null) return;
      setLocal(next);
      pending.current = next;
      timer.current ??= window.setTimeout(flush, Math.max(0, sentAt.current + SEND_MS - performance.now()));
    },
    release: () => {
      flush();
      setLocal(null);
    },
    reset: () => {
      if (home != null) send.current(home);
    },
    onKeyDown: (e: React.KeyboardEvent) => {
      const by = { ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1, PageUp: 10, PageDown: -10 }[e.key];
      if (!by) return;
      e.preventDefault();
      send.current(fromPosition(param, clamp(pos + by)));
    },
    aria: {
      role: "slider" as const,
      "aria-label": param.label,
      "aria-valuemin": 0,
      "aria-valuemax": max,
      "aria-valuenow": pos,
      "aria-valuetext": formatValue(param, shown),
    },
  };
}

/** Whether a control's bar grows from its zero, in the middle, and not from its low end. */
export const isCentred = (p: FwParam) => p.lo < 0 && p.hi > 0 && -p.lo < p.hi * 2;

/** Two taps in a row on the same control (touch browsers don't all send dblclick). */
export function useDoubleTap(action: () => void) {
  const last = useRef(0);
  return () => {
    const now = performance.now();
    if (now - last.current < 320) {
      last.current = 0;
      action();
    } else last.current = now;
  };
}
/** Wide enough for the preset list beside the page. */
export const SIDEBAR = "(min-width: 1000px) and (min-height: 501px)";
