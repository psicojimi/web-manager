import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { instBlock, ROW_MAX, rowOk, type InstId } from "../fw/fwParams";
import { laneList, laneOf, withLane, without, type Chain, type Lane, type Lanes } from "../ui/chain";
import { inEngine } from "../engine/engineLink";
import { useFwField } from "../store/fwStore";
import BlockIcon from "./BlockIcon";
import { BlockPedal } from "./Pedal";

const DRAG_THRESHOLD = 6;
const HOLD_MS = 280;
const EDGE = 36;

interface Drop {
  lanes: Lanes;
  lane: Lane;
  /** Where the block would go: before or after this one (none: an empty row). */
  mark: { id: InstId; after: boolean } | null;
}

export interface Drag {
  id: InstId;
  x: number;
  y: number;
  drop: Drop;
  /** How the block held is drawn where it was, so that what follows the finger is the same. */
  look?: Look;
}

interface Look {
  width: number;
  height: number;
  /** The pedal's scale (`--ps`), when it is drawn as one. */
  ps?: string;
}

function lookOf(root: HTMLElement, id: InstId): Look | undefined {
  const el = root.querySelector<HTMLElement>(`[data-id="${id}"]`);
  const box = el?.querySelector<HTMLElement>(".tile") ?? el;
  if (!box) return;
  const pedal = box.querySelector(".pedal");
  return { width: box.offsetWidth, height: box.offsetHeight, ps: pedal ? getComputedStyle(pedal).getPropertyValue("--ps") : undefined };
}

/** Where a block let go at x, y would land. */
function dropAt(root: HTMLElement, chain: Chain, id: InstId, x: number, y: number): Drop {
  const base = without(chain.lanes, id);
  const from = laneOf(chain.lanes, id);

  let lane: Lane = 0;
  if (chain.split && rowOk(id)) {
    for (const l of [1, 2] as const) {
      const r = root.querySelector(`[data-lane="${l}"]`)?.getBoundingClientRect();
      if (r && x >= r.left && x <= r.right && y >= r.top - 8 && y <= r.bottom + 8 && (from === l || laneList(base, l).length < ROW_MAX)) lane = l;
    }
  }
  const list = laneList(base, lane);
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
  return { lanes: withLane(base, lane, [...list.slice(0, at), id, ...list.slice(at)]), lane, mark };
}

/**
 * Moving blocks by hand, along a chain and between the Split's rows. `root` scrolls sideways; its blocks carry
 * `data-id` and its rows `data-lane`.
 */
export function useChainDrag(chain: Chain, root: RefObject<HTMLElement | null>) {
  const [drag, setDrag] = useState<Drag | null>(null);
  const dragging = useRef(false);
  const dragged = useRef(false);
  const stop = useRef<(() => void) | null>(null);
  const latest = useRef(chain);
  useEffect(() => {
    latest.current = chain;
  });

  // a held block follows the finger instead of scrolling the chain (React's own touch listeners are passive)
  useEffect(() => {
    const el = root.current!;
    const hold = (e: TouchEvent) => dragging.current && e.preventDefault();
    el.addEventListener("touchmove", hold, { passive: false });
    return () => {
      el.removeEventListener("touchmove", hold);
      stop.current?.();
    };
  }, [root]);

  /** A mouse drags at once; a finger holds the block first, so a swipe still scrolls. */
  const press = useCallback((id: InstId, e: React.PointerEvent) => {
    dragged.current = false;
    if (!latest.current.free || e.button !== 0) return;
    stop.current?.();
    const touch = e.pointerType !== "mouse";
    const pointer = e.pointerId;
    const start = { x: e.clientX, y: e.clientY };
    let at = start;
    let raf = 0;

    let look: Look | undefined;
    const show = () => setDrag({ id, ...at, look, drop: dropAt(root.current!, latest.current, id, at.x, at.y) });
    const begin = () => {
      dragging.current = true;
      dragged.current = true;
      look = inEngine ? lookOf(root.current!, id) : undefined;
      if (touch) navigator.vibrate?.(12);
      show();
      const scroll = () => {
        const r = root.current!.getBoundingClientRect();
        // only once dragged that way: a block picked up near an edge stays put
        const dx = at.x - start.x;
        const by = at.x < r.left + EDGE && dx < -DRAG_THRESHOLD ? -4 : at.x > r.right - EDGE && dx > DRAG_THRESHOLD ? 4 : 0;
        if (by) {
          root.current!.scrollLeft += by;
          show();
        }
        raf = requestAnimationFrame(scroll);
      };
      raf = requestAnimationFrame(scroll);
    };
    const timer = touch ? window.setTimeout(begin, HOLD_MS) : 0;
    const end = () => {
      clearTimeout(timer);
      cancelAnimationFrame(raf);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel);
      dragging.current = false;
      stop.current = null;
      setDrag(null);
    };
    const move = (ev: PointerEvent) => {
      if (ev.pointerId !== pointer) return;
      at = { x: ev.clientX, y: ev.clientY };
      if (dragging.current) return show();
      if (Math.hypot(at.x - start.x, at.y - start.y) < DRAG_THRESHOLD) return;
      if (touch) end();
      else begin();
    };
    const up = (ev: PointerEvent) => {
      if (ev.pointerId !== pointer) return;
      if (dragging.current) {
        const drop = dropAt(root.current!, latest.current, id, at.x, at.y);
        latest.current.commit(drop.lanes, { id, lane: drop.lane });
      }
      end();
    };
    const cancel = (ev: PointerEvent) => ev.pointerId === pointer && end();
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancel);
    stop.current = end;
  }, [root]);

  /** The class of a block meanwhile: the one held, or the one it would go next to. */
  const mark = (id: InstId) => {
    if (!drag) return "";
    if (drag.id === id) return "node-held";
    return drag.drop.mark?.id !== id ? "" : drag.drop.mark.after ? "drop-after" : "drop-before";
  };

  // dragged: the press just over moved a block, so its click isn't one
  return { drag, press, dragged, mark };
}

/** The block under the finger. */
export function DragGhost({ drag, name }: { drag: Drag | null; name: string }) {
  if (!drag) return null;
  if (inEngine) return <HeldBlock drag={drag} name={name} />;
  const { module } = instBlock(drag.id);
  return (
    <div className="drag-ghost tile" data-module={module} style={{ left: drag.x, top: drag.y }} aria-hidden="true">
      <BlockIcon module={module} />
      <span className="tile-name">{name}</span>
    </div>
  );
}

/** The single app: as the block is drawn where it was, its pedal (or its tile), on or off, the same size. */
function HeldBlock({ drag, name }: { drag: Drag; name: string }) {
  const { module, on: key } = instBlock(drag.id);
  const value = useFwField(key ?? "");
  const on = !key || Number(value ?? 1) > 0.5;
  const { width, height, ps } = drag.look ?? {};
  return (
    <div
      className={`drag-ghost tile ${ps ? "drag-pedal" : ""} ${on ? "" : "drag-off"}`}
      data-module={module}
      style={{ left: drag.x, top: drag.y, width, height, ["--ps" as string]: ps }}
      aria-hidden="true"
    >
      <BlockPedal
        id={drag.id}
        name={name}
        on={on}
        full
        fallback={
          <>
            <BlockIcon module={module} />
            <span className="tile-name">{name}</span>
          </>
        }
      />
    </div>
  );
}
