// Moving blocks by hand, along the chain and between the Split's rows (as web-app/src/components/chainDrag.tsx). The
// listeners are on the window and nothing moves until the block is let go, so no redraw can cut a drag short.

import { useEffect, useRef, useState, type RefObject } from "react";
import { DRAG_START } from "../controls";
import { ROW_MAX, rowOk, type InstId } from "../fwParams";

export type Lanes = { main: InstId[]; a: InstId[]; b: InstId[] };
type Lane = 0 | 1 | 2;
const KEYS = ["main", "a", "b"] as const;
const laneOf = (l: Lanes, id: InstId): Lane => (l.a.includes(id) ? 1 : l.b.includes(id) ? 2 : 0);

interface Drop {
  lanes: Lanes;
  lane: Lane;
  /** Where the block would go: before or after this one (none: an empty row). */
  mark: { id: InstId; after: boolean } | null;
}

function dropAt(root: HTMLElement, lanes: Lanes, split: boolean, build: number, id: InstId, x: number, y: number): Drop {
  const base: Lanes = { main: lanes.main.filter((m) => m !== id), a: lanes.a.filter((m) => m !== id), b: lanes.b.filter((m) => m !== id) };
  const from = laneOf(lanes, id);
  let lane: Lane = 0;
  if (split && rowOk(id, build)) {
    for (const l of [1, 2] as const) {
      const r = root.querySelector(`[data-lane="${l}"]`)?.getBoundingClientRect();
      if (r && x >= r.left && x <= r.right && y >= r.top - 5 && y <= r.bottom + 5 && (from === l || base[KEYS[l]].length < ROW_MAX)) lane = l;
    }
  }
  const list = base[KEYS[lane]];
  let mark: Drop["mark"] = null;
  let best = Infinity;
  for (const other of list) {
    const r = root.querySelector(`[data-id="${other}"]`)?.getBoundingClientRect();
    if (!r) continue;
    const mid = r.left + r.width / 2;
    if (Math.abs(x - mid) < best) {
      best = Math.abs(x - mid);
      mark = { id: other, after: x > mid };
    }
  }
  const at = mark ? list.indexOf(mark.id) + (mark.after ? 1 : 0) : 0;
  return { lanes: { ...base, [KEYS[lane]]: [...list.slice(0, at), id, ...list.slice(at)] }, lane, mark };
}

export function useChainDrag(root: RefObject<HTMLElement | null>, lanes: Lanes, split: boolean, build: number, onDrop: (next: Lanes, id: InstId) => void) {
  const [drag, setDrag] = useState<(Drop & { id: InstId; x: number; y: number }) | null>(null);
  const dragged = useRef(false);
  const stop = useRef<(() => void) | null>(null);
  const latest = useRef({ lanes, split, build, onDrop });
  useEffect(() => {
    latest.current = { lanes, split, build, onDrop };
  });
  useEffect(() => () => stop.current?.(), []);

  const press = (id: InstId, e: React.PointerEvent) => {
    dragged.current = false;
    if (e.button !== 0 || (e.target as HTMLElement).closest("button")) return;
    stop.current?.();
    const pointer = e.pointerId;
    const start = { x: e.clientX, y: e.clientY };
    let moving = false;
    const at = (ev: PointerEvent) => {
      const { lanes, split, build } = latest.current;
      return dropAt(root.current!, lanes, split, build, id, ev.clientX, ev.clientY);
    };
    const move = (ev: PointerEvent) => {
      if (ev.pointerId !== pointer) return;
      // the button was let go where no pointerup reached the page (outside the window)
      if (!(ev.buttons & 1)) return end();
      if (!moving && Math.hypot(ev.clientX - start.x, ev.clientY - start.y) < DRAG_START) return;
      moving = dragged.current = true;
      window.getSelection()?.removeAllRanges();
      // a long chain scrolls when the block is held by an end
      const el = root.current!;
      const r = el.getBoundingClientRect();
      if (ev.clientX < r.left + 36) el.scrollLeft -= 12;
      else if (ev.clientX > r.right - 36) el.scrollLeft += 12;
      setDrag({ id, x: ev.clientX, y: ev.clientY, ...at(ev) });
    };
    const up = (ev: PointerEvent) => {
      if (ev.pointerId !== pointer) return;
      if (moving) latest.current.onDrop(at(ev).lanes, id);
      end();
    };
    const cancel = (ev: PointerEvent | KeyboardEvent) => {
      if ("key" in ev && ev.key !== "Escape") return;
      end();
    };
    const end = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel);
      window.removeEventListener("keydown", cancel);
      window.removeEventListener("blur", end);
      stop.current = null;
      setDrag(null);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancel);
    window.addEventListener("keydown", cancel);
    window.addEventListener("blur", end);
    stop.current = end;
  };

  /** The class of a block meanwhile: the one held, or the one it would go next to. */
  const mark = (id: InstId) => {
    if (!drag) return "";
    if (drag.id === id) return "fw-held";
    return drag.mark?.id !== id ? "" : drag.mark.after ? "fw-drop-after" : "fw-drop-before";
  };

  // dragged: the press just over moved a block, so its click isn't one
  return { drag, press, dragged, mark };
}
