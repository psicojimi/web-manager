import { PlusIcon, TrashIcon } from "@phosphor-icons/react";
import { memo, useCallback, useEffect, useRef, useState } from "react";
import { meterFrac, parseLvb } from "../fw/fwLevels";
import { CHAIN_MAX, instBlock, ROW_MAX, rowOk, type InstId } from "../fw/fwParams";
import { chainAction, num, setBlockOn, setBlockOpen, setSelectedBlock, useFwField, useFwStore } from "../store/fwStore";
import { blockSummary, laneList, laneOf, withLane, without, type Chain, type Lane, type Lanes } from "../ui/chain";
import BlockIcon from "./BlockIcon";
import Sheet, { ConfirmSheet } from "./Sheet";

const DRAG_THRESHOLD = 6;
const HOLD_MS = 280;
const EDGE = 36;

interface Drop {
  lanes: Lanes;
  lane: Lane;
  /** Where the block would go: before or after this one (none: an empty row). */
  mark: { id: InstId; after: boolean } | null;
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

function TileLevel({ id }: { id: InstId }) {
  const out = parseLvb(useFwField("lvb"))?.get(id)?.[1];
  if (out == null) return null;
  return (
    <span className="tile-level" aria-hidden="true">
      <span style={{ width: `${meterFrac(out) * 100}%` }} />
    </span>
  );
}

interface TileProps {
  id: InstId;
  name: string;
  caption: string;
  on: boolean;
  active: boolean;
  movable: boolean;
  /** While a block is dragged: this one, or where it would go. */
  drag: string;
  onPress: (id: InstId, e: React.PointerEvent) => void;
  onOpen: (id: InstId) => void;
}

/** A block in the chain. (memo: turning a knob draws only the tile it changes) */
const Tile = memo(function Tile({ id, name, caption, on, active, movable, drag, onPress, onOpen }: TileProps) {
  const b = instBlock(id);
  return (
    <div
      data-id={id}
      data-module={b.module}
      className={`node ${on ? "node-on" : ""} ${active ? "node-active" : ""} ${movable ? "node-movable" : ""} ${drag}`}
      onPointerDown={(e) => onPress(id, e)}
    >
      <button className="tile" aria-pressed={active} aria-label={`${name}, ${on ? "on" : "off"}`} onClick={() => onOpen(id)}>
        <BlockIcon module={b.module} />
        <span className="tile-name">{name}</span>
        <TileLevel id={id} />
      </button>
      {b.on && (
        <button
          className="tile-led"
          aria-label={`Turn ${name} ${on ? "off" : "on"}`}
          title={on ? "Turn off" : "Turn on"}
          onPointerDown={(e) => e.stopPropagation()}
          onClick={() => setBlockOn(b.on, !on)}
        />
      )}
      <span className="node-caption">{caption}</span>
    </div>
  );
});

export default function SignalChain({ chain }: { chain: Chain }) {
  const { f, free, lanes, order, names, activeId } = chain;
  const nam = useFwStore((s) => s.namSlots);
  const ir = useFwStore((s) => s.irSlots);
  const fxModules = useFwStore((s) => s.fxModules);
  const fxLoaded = useFwStore((s) => s.fxLoaded);
  const connected = useFwStore((s) => s.connected);

  const root = useRef<HTMLDivElement>(null);
  const [adding, setAdding] = useState<Lane | null>(null);
  const [clearing, setClearing] = useState(false);
  const [drag, setDrag] = useState<{ id: InstId; x: number; y: number; drop: Drop } | null>(null);
  const dragging = useRef(false);
  const swallowClick = useRef(false);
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
  }, []);

  // keep the block being edited in sight
  useEffect(() => {
    const el = root.current!;
    const tile = el.querySelector<HTMLElement>(`[data-id="${activeId}"]`);
    if (!tile) return;
    const a = el.getBoundingClientRect();
    const b = tile.getBoundingClientRect();
    if (b.left < a.left + 24 || b.right > a.right - 24)
      el.scrollBy({ left: b.left + b.width / 2 - a.left - a.width / 2, behavior: "smooth" });
  }, [activeId, order.length]);

  /** A mouse drags at once; a finger holds the block first, so a swipe still scrolls. */
  const press = useCallback((id: InstId, e: React.PointerEvent) => {
    swallowClick.current = false;
    if (!latest.current.free || e.button !== 0) return;
    stop.current?.();
    const touch = e.pointerType !== "mouse";
    const pointer = e.pointerId;
    const start = { x: e.clientX, y: e.clientY };
    let at = start;
    let raf = 0;

    const show = () => setDrag({ id, ...at, drop: dropAt(root.current!, latest.current, id, at.x, at.y) });
    const begin = () => {
      dragging.current = true;
      swallowClick.current = true;
      if (touch) navigator.vibrate?.(12);
      show();
      const scroll = () => {
        const r = root.current!.getBoundingClientRect();
        const by = at.x < r.left + EDGE ? -4 : at.x > r.right - EDGE ? 4 : 0;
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
  }, []);
  const open = useCallback((id: InstId) => {
    if (swallowClick.current) return;
    setSelectedBlock(id);
    setBlockOpen(true);
  }, []);

  const tile = (id: InstId) => {
    const b = instBlock(id);
    const mark = drag?.drop.mark?.id === id ? (drag.drop.mark.after ? "drop-after" : "drop-before") : "";
    return (
      <Tile
        key={id}
        id={id}
        name={names[id]}
        caption={blockSummary(id, f, nam, ir, fxModules, fxLoaded)}
        on={b.on ? (num(f, b.on) ?? 1) > 0.5 : true}
        active={id === activeId}
        movable={free}
        drag={`${drag?.id === id ? "node-held" : ""} ${mark}`}
        onPress={press}
        onOpen={open}
      />
    );
  };

  const addButton = (lane: Lane) => (
    <button
      className="add-tile"
      disabled={!connected || chain.full}
      title={chain.full ? `A chain holds ${CHAIN_MAX} blocks at most` : "Add a block"}
      aria-label={lane ? `Add a block to row ${lane === 1 ? "A" : "B"}` : "Add a block"}
      onClick={() => setAdding(lane)}
    >
      <PlusIcon size={18} weight="bold" />
    </button>
  );

  const at = lanes.main.indexOf("split");
  const before = at < 0 ? lanes.main : lanes.main.slice(0, at + 1);
  const after = at < 0 ? [] : lanes.main.slice(at + 1);

  return (
    <section className={`chain ${chain.split ? "chain-split" : ""}`} aria-label="Signal chain">
      <header className="chain-head">
        <h2>Signal chain</h2>
        {free && (
          <span className="chain-hint">
            {order.length}/{CHAIN_MAX}
            <span className="for-mouse"> · Drag to reorder</span>
            <span className="for-touch"> · Hold to move</span>
          </span>
        )}
        <div className="chain-tools">
          {free && order.length > 0 && (
            <button className="icon-btn" aria-label="Clear the chain" title="Clear the chain" disabled={!connected} onClick={() => setClearing(true)}>
              <TrashIcon size={17} />
            </button>
          )}
          <div className="segmented" role="radiogroup" aria-label="Chain mode">
            {(["fixed", "free"] as const).map((m) => (
              <button
                key={m}
                role="radio"
                aria-checked={free === (m === "free")}
                disabled={!connected}
                title={m === "free" ? "Any blocks, in any order" : "The pedal's eight blocks in their usual order"}
                onClick={() => free !== (m === "free") && chainAction(m)}
              >
                {m === "free" ? "Free" : "Fixed"}
              </button>
            ))}
          </div>
        </div>
      </header>

      <div className="chain-scroll" ref={root}>
        <div className={`chain-row ${drag ? "chain-dragging" : ""}`}>
          <span className="jack">IN</span>
          {before.map(tile)}
          {at >= 0 && (
            <div className="lanes">
              {([1, 2] as const).map((l) => (
                <div key={l} data-lane={l} className={`lane ${drag && drag.drop.lane === l ? "lane-target" : ""}`}>
                  <span className="lane-name">{l === 1 ? "A" : "B"}</span>
                  {laneList(lanes, l).map(tile)}
                  {free && laneList(lanes, l).length < ROW_MAX && addButton(l)}
                </div>
              ))}
            </div>
          )}
          {after.map(tile)}
          {free && addButton(0)}
          <span className="jack">OUT</span>
        </div>
      </div>

      {drag && (
        <div className="drag-ghost tile" data-module={instBlock(drag.id).module} style={{ left: drag.x, top: drag.y }} aria-hidden="true">
          <BlockIcon module={instBlock(drag.id).module} />
          <span className="tile-name">{names[drag.id]}</span>
        </div>
      )}

      {adding != null && (
        <Sheet title={adding ? `Add to row ${adding === 1 ? "A" : "B"}` : "Add a block"} onClose={() => setAdding(null)}>
          <div className="add-grid">
            {chain.addOptions(adding).map((o) => (
              <button
                key={o.kind}
                className="add-option"
                data-module={o.module}
                disabled={o.disabled}
                onClick={() => {
                  chain.add(o.kind, adding);
                  setAdding(null);
                }}
              >
                <span className="badge">
                  <BlockIcon module={o.module} />
                </span>
                <span>{o.name}</span>
                <small>{o.disabled ? "In use" : o.max > 1 ? `${o.used} of ${o.max}` : "One per chain"}</small>
              </button>
            ))}
          </div>
        </Sheet>
      )}
      {clearing && (
        <ConfirmSheet
          title="Clear the chain?"
          text="Every block is taken out of this preset's chain. The saved preset stays as it is until you save."
          yes="Clear chain"
          onYes={() => chainAction("clear")}
          onClose={() => setClearing(false)}
        />
      )}
    </section>
  );
}
