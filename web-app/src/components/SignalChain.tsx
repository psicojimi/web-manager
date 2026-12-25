import { CaretLeftIcon, CaretRightIcon, PlusIcon, XCircleIcon, XIcon } from "@phosphor-icons/react";
import { useEffect, useRef, useState } from "react";
import { meterFrac } from "../fw/fwLevels";
import {
  ADD_KINDS,
  CHAIN_MAX,
  instBlock,
  instNames,
  isSlotBlock,
  kindMax,
  kindOf,
  nextOfKind,
  ROW_MAX,
  rowKey,
  rowOk,
  SLOT_LOADED,
  SLOT_PICKERS,
  type InstId,
  type KindId,
} from "../fw/fwParams";
import {
  chainAction,
  chainOrder,
  chainRows,
  fwSet,
  isFreeChain,
  num,
  setChainOrder,
  setSelectedBlock,
  useFwStatus,
  useFwStore,
} from "../store/fwStore";

type Lanes = { main: InstId[]; a: InstId[]; b: InstId[] };
const LANE_KEYS = ["main", "a", "b"] as const;
const DRAG_THRESHOLD = 6;

function lanesOf(order: InstId[], rows: Partial<Record<InstId, 0 | 1 | 2>>): Lanes {
  return {
    main: order.filter((x) => !rows[x]),
    a: order.filter((x) => rows[x] === 1),
    b: order.filter((x) => rows[x] === 2),
  };
}

function joinLanes(l: Lanes): InstId[] {
  const i = l.main.indexOf("split");
  return i < 0
    ? [...l.main, ...l.a, ...l.b]
    : [...l.main.slice(0, i + 1), ...l.a, ...l.b, ...l.main.slice(i + 1)];
}

const laneOf = (l: Lanes, id: InstId): 0 | 1 | 2 =>
  l.a.includes(id) ? 1 : l.b.includes(id) ? 2 : 0;

const laneList = (l: Lanes, n: 0 | 1 | 2) => l[LANE_KEYS[n]];

const withLane = (l: Lanes, n: 0 | 1 | 2, list: InstId[]): Lanes => ({
  ...l,
  [LANE_KEYS[n]]: list,
});

const without = (l: Lanes, id: InstId): Lanes => ({
  main: l.main.filter((x) => x !== id),
  a: l.a.filter((x) => x !== id),
  b: l.b.filter((x) => x !== id),
});

const lanesKey = (l: Lanes) => `${l.main.join()}|${l.a.join()}|${l.b.join()}`;

function moveTo(list: InstId[], id: InstId, to: number): InstId[] {
  const out = list.filter((m) => m !== id);
  out.splice(Math.max(0, Math.min(to, out.length)), 0, id);
  return out;
}

import { resolveTypeLabel, type FxModuleInfo } from "../fw/fwFx";

function blockSummary(
  id: InstId,
  f: Record<string, string>,
  nam: (string | null)[],
  ir: (string | null)[],
  fxModules: FxModuleInfo[],
  fxLoaded: boolean
): string {
  const b = instBlock(id);
  if (b.type) {
    const t = num(f, b.type.key);
    if (t == null) return "—";
    return resolveTypeLabel(kindOf(id), b.type.labels, fxModules, Math.round(t), fxLoaded);
  }
  if (isSlotBlock(id)) {
    const loaded = f[SLOT_LOADED[id]];
    if (loaded === "LOADFAIL") return "Load failed";
    if (loaded === "none") return "None";
    const i = num(f, SLOT_PICKERS[id]);
    if (i == null) return "—";
    const n = Math.round(i);
    const slots = kindOf(id) === "amp" ? nam : ir;
    if (slots.length > 0 && n === slots.length) {
      return `USB: ${loaded?.replace(/_/g, " ") ?? ""}`;
    }
    return slots[n] ?? loaded?.replace(/_/g, " ") ?? "—";
  }
  if (id === "gate") {
    const t = num(f, "gate_thresh");
    return t == null ? "—" : `${Math.round(t)} dB`;
  }
  return "";
}

function addOptions(order: InstId[], inRow: boolean, tenOd: boolean) {
  return ADD_KINDS.map((b) => {
    const n = order.filter((x) => kindOf(x) === b.kind).length;
    const m = kindMax(b.kind, Infinity, tenOd);
    const label =
      n === 0
        ? b.name
        : m === 1
          ? `${b.name} (in chain)`
          : `${b.name} (${n} of ${m})`;
    return {
      kind: b.kind,
      label,
      disabled: n >= m || (inRow && !rowOk(b.id)),
    };
  }).filter((x) => !inRow || rowOk(x.kind === "drive" ? "drive" : x.kind));
}

export default function SignalChain({
  lvb,
}: {
  lvb: Map<string, [number, number]> | null;
}) {
  const f = useFwStatus();
  const nam = useFwStore((s) => s.namSlots);
  const ir = useFwStore((s) => s.irSlots);
  const fxModules = useFwStore((s) => s.fxModules);
  const fxLoaded = useFwStore((s) => s.fxLoaded);
  const selected = useFwStore((s) => s.selectedBlock);
  const connected = useFwStore((s) => s.connected);

  const tenOd = "pos_drive4" in f;   // the firmware with up to 10 OD/FX
  const liveOrder = chainOrder(f);
  const live = lanesOf(liveOrder, chainRows(f, liveOrder));
  const free = isFreeChain(f);

  const [drag, setDrag] = useState<{ id: InstId; lanes: Lanes; hoverLane: 0 | 1 | 2 } | null>(null);
  const [optimistic, setOptimistic] = useState<Lanes | null>(null);
  const press = useRef<{ id: InstId; x: number; y: number } | null>(null);
  const dragged = useRef(false);
  const gridRef = useRef<HTMLDivElement>(null);
  const rowARef = useRef<HTMLDivElement>(null);
  const rowBRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setOptimistic(null);
  }, [lanesKey(live)]);

  useEffect(() => {
    if (!optimistic) return;
    const t = setTimeout(() => setOptimistic(null), 2000);
    return () => clearTimeout(t);
  }, [optimistic]);

  const lanes = drag?.lanes ?? optimistic ?? live;
  const order = joinLanes(lanes);
  const split = lanes.main.includes("split");
  const names = instNames(order);
  const activeId: InstId = order.includes(selected) ? selected : (order[0] ?? "amp");
  const activeLane = laneOf(lanes, activeId);
  const activeList = laneList(lanes, activeLane);
  const activeIdx = activeList.indexOf(activeId);

  /**
   * Exact commit protocol from FwSound.tsx:458–466:
   * - Changing rows on an existing block: set row_<id> FIRST, then chain order.
   * - Adding a block into Row A/B: set chain order FIRST, then row_<id>.
   */
  const commit = (
    next: Lanes,
    row?: { id: InstId; lane: 0 | 1 | 2; added?: boolean }
  ) => {
    const nextOrder = joinLanes(next);
    const moved = row && !row.added && row.lane !== laneOf(live, row.id);
    if (!moved && !row?.added && nextOrder.join() === liveOrder.join()) return;
    if (moved) fwSet(rowKey(row.id), row.lane);
    if (nextOrder.join() !== liveOrder.join()) setChainOrder(nextOrder);
    if (row?.added && row.lane) fwSet(rowKey(row.id), row.lane);
    setOptimistic(next);
  };

  const add = (kind: KindId, to: 0 | 1 | 2 = 0) => {
    const id = nextOfKind(kind, order, Infinity, tenOd);
    if (!id || order.length >= CHAIN_MAX) return;
    commit(withLane(lanes, to, [...laneList(lanes, to), id]), {
      id,
      lane: to,
      added: true,
    });
    const onKey = instBlock(id).on;
    if (onKey) fwSet(onKey, 1);
    setSelectedBlock(id);
  };

  const remove = (id: InstId) => {
    // Removing Split keeps its rows' blocks in the main chain (FwSound.tsx:476)
    const next =
      id === "split"
        ? { main: order.filter((x) => x !== id), a: [], b: [] }
        : without(lanes, id);
    commit(next);
  };

  const moveToLane = (id: InstId, to: 0 | 1 | 2) => {
    const from = laneOf(lanes, id);
    if (from === to) return;
    if (to !== 0 && (!split || !rowOk(id) || laneList(lanes, to).length >= ROW_MAX)) return;
    const base = without(lanes, id);
    commit(withLane(base, to, [...laneList(base, to), id]), { id, lane: to });
  };

  const nudge = (id: InstId, by: number) => {
    const l = laneOf(lanes, id);
    const list = laneList(lanes, l);
    const at = Math.max(0, Math.min(list.length - 1, list.indexOf(id) + by));
    commit(withLane(lanes, l, moveTo(list, id, at)));
  };

  const dropAt = (id: InstId, x: number, y: number): { lanes: Lanes; hoverLane: 0 | 1 | 2 } => {
    const base = without(lanes, id);
    const from = laneOf(lanes, id);

    const insertInList = (list: InstId[], els: Element[]) => {
      let at = list.length;
      for (const el of els) {
        const r = el.getBoundingClientRect();
        const k = list.indexOf((el as HTMLElement).dataset.id as InstId);
        if (k >= 0 && (y < r.top - 6 || (y <= r.bottom + 6 && x < r.left + r.width / 2))) {
          at = k;
          break;
        }
      }
      return [...list.slice(0, at), id, ...list.slice(at)];
    };

    if (split && rowOk(id)) {
      const refs = [rowARef, rowBRef];
      for (const l of [1, 2] as const) {
        const box = refs[l - 1].current?.getBoundingClientRect();
        const list = laneList(base, l);
        if (!box || x < box.left || x > box.right || y < box.top - 6 || y > box.bottom + 6) continue;
        if (list.length >= ROW_MAX && from !== l) break;
        const els = Array.from(refs[l - 1].current!.querySelectorAll("[data-id]")).filter(
          (e) => (e as HTMLElement).dataset.id !== id
        );
        return { lanes: withLane(base, l, insertInList(list, els)), hoverLane: l };
      }
    }

    const els = Array.from(gridRef.current?.querySelectorAll("[data-main]") ?? []).filter(
      (e) => (e as HTMLElement).dataset.id !== id
    );
    let best: { k: number; after: boolean } | null = null;
    let dist = Infinity;
    for (const el of els) {
      const r = el.getBoundingClientRect();
      const d = Math.hypot(x - (r.left + r.width / 2), y - (r.top + r.height / 2));
      const k = base.main.indexOf((el as HTMLElement).dataset.id as InstId);
      if (k >= 0 && d < dist) {
        best = { k, after: x > r.left + r.width / 2 };
        dist = d;
      }
    }
    const at = best ? best.k + (best.after ? 1 : 0) : base.main.length;
    return {
      lanes: { ...base, main: [...base.main.slice(0, at), id, ...base.main.slice(at)] },
      hoverLane: 0,
    };
  };

  const pointerHandlers = (id: InstId) => ({
    onPointerDown: (e: React.PointerEvent) => {
      dragged.current = false;
      if (!free || (e.button !== 0 && e.pointerType === "mouse")) return;
      if ((e.target as HTMLElement).closest("button, select")) return;
      press.current = { id, x: e.clientX, y: e.clientY };
    },
    onPointerMove: (e: React.PointerEvent) => {
      const p = press.current;
      if (!p || (!drag && Math.hypot(e.clientX - p.x, e.clientY - p.y) < DRAG_THRESHOLD)) return;
      if (!drag) {
        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
        window.getSelection()?.removeAllRanges();
      }
      const res = dropAt(p.id, e.clientX, e.clientY);
      if (!drag || lanesKey(res.lanes) !== lanesKey(drag.lanes) || res.hoverLane !== drag.hoverLane) {
        setDrag({ id: p.id, lanes: res.lanes, hoverLane: res.hoverLane });
      }
    },
    onPointerUp: () => {
      press.current = null;
      if (!drag) return;
      dragged.current = true;
      commit(drag.lanes, { id: drag.id, lane: laneOf(drag.lanes, drag.id) });
      setDrag(null);
    },
    onPointerCancel: () => {
      press.current = null;
      setDrag(null);
    },
  });

  const renderTile = (id: InstId) => {
    const b = instBlock(id);
    const on = b.on ? (num(f, b.on) ?? 1) > 0.5 : true;
    const text =
      id === "split"
        ? `A: ${lanes.a.length}, B: ${lanes.b.length}`
        : blockSummary(id, f, nam, ir, fxModules, fxLoaded);
    const lvPair = lvb?.get(id) ?? null;

    return (
      <div
        role="button"
        tabIndex={0}
        data-module={b.module}
        className={`block ${on ? "block-on" : ""} ${id === activeId ? "block-selected" : ""}`}
        onClick={() => {
          if (dragged.current) {
            dragged.current = false;
            return;
          }
          setSelectedBlock(id);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") setSelectedBlock(id);
        }}
      >
        <div className="block-top">
          {b.on && (
            <button
              type="button"
              className="block-light"
              aria-label={`Toggle ${names[id]}`}
              onClick={(e) => {
                e.stopPropagation();
                fwSet(b.on!, on ? 0 : 1);
              }}
            />
          )}
          <span className="block-name">{names[id]}</span>
        </div>
        <div className="block-model">{text || (on ? "Active" : "Bypassed")}</div>
        {free && (
          <button
            type="button"
            className="block-remove"
            title={`Remove ${names[id]}`}
            aria-label={`Remove ${names[id]}`}
            onClick={(e) => {
              e.stopPropagation();
              remove(id);
            }}
          >
            <XIcon size={12} weight="bold" />
          </button>
        )}
        {lvPair && (
          <div className="block-mini-meters" aria-hidden="true">
            <div className="block-mini-bar">
              <span style={{ width: `${meterFrac(lvPair[0]) * 100}%` }} />
            </div>
            <div className="block-mini-bar">
              <span style={{ width: `${meterFrac(lvPair[1]) * 100}%` }} />
            </div>
          </div>
        )}
      </div>
    );
  };

  return (
    <section className="card" aria-label="Signal chain">
      <div className="chain-head">
        <h2 className="card-title">Signal Chain</h2>
        <div className="choice-options" role="radiogroup" aria-label="Chain mode">
          <button
            role="radio"
            aria-checked={!free}
            disabled={!connected}
            onClick={() => free && chainAction("fixed")}
          >
            Fixed
          </button>
          <button
            role="radio"
            aria-checked={free}
            disabled={!connected}
            onClick={() => !free && chainAction("free")}
          >
            Free
          </button>
        </div>
        <span className="fw-chain-count">
          {free ? `${order.length} of ${CHAIN_MAX} blocks` : "Fixed 8-block chain"}
        </span>
        {free && (
          <button
            className="btn btn-sm btn-danger"
            style={{ marginLeft: "auto" }}
            disabled={!connected || order.length === 0}
            onClick={() => {
              if (confirm("Clear every block from this preset's chain?")) {
                chainAction("clear");
              }
            }}
          >
            <XCircleIcon size={15} /> Clear Chain
          </button>
        )}
        <p className="chain-hint">
          {free
            ? "Drag blocks to reorder. Click a block to edit, or tap its LED to bypass."
            : "Click a block to edit it, or tap its LED to switch it on or off."}
          {split &&
            " Parallel Split: drag blocks into Row A or Row B (up to 4 each), or use the lane buttons below."}
        </p>
      </div>

      {(() => {
        const splitIdx = lanes.main.indexOf("split");
        const pre = splitIdx >= 0 ? lanes.main.slice(0, splitIdx) : lanes.main;
        const post = splitIdx >= 0 ? lanes.main.slice(splitIdx + 1) : [];

        const renderMainNode = (id: InstId) => {
          const cls = [
            "amp-node",
            "chain-slot",
            free && "chain-movable",
            drag?.id === id && "chain-dragging",
          ]
            .filter(Boolean)
            .join(" ");
          return (
            <div key={id} data-main data-id={id} className={cls} {...pointerHandlers(id)}>
              {renderTile(id)}
            </div>
          );
        };

        return (
          <div className="amp-chain" ref={gridRef}>
            <div className="amp-wire" aria-hidden="true" />

            <div className="amp-jack amp-jack-in" aria-hidden="true">
              <span>IN</span>
            </div>

            {pre.map(renderMainNode)}

            {splitIdx >= 0 && (
              <div className="amp-split-group" data-module="split">
                {renderMainNode("split")}

                <div className="amp-split-shell" aria-label="Split parallel rows">
                  <svg
                    className="amp-bus-svg amp-bus-fork"
                    viewBox="0 0 28 100"
                    preserveAspectRatio="none"
                    aria-hidden="true"
                  >
                    <path d="M 0 50 C 14 50, 14 23.3, 28 23.3" />
                    <path d="M 0 50 C 14 50, 14 76.7, 28 76.7" />
                    <circle cx="0" cy="50" r="3.5" />
                  </svg>

                  <div className="amp-lanes">
                    {([1, 2] as const).map((l) => {
                      const list = laneList(lanes, l);
                      const ref = l === 1 ? rowARef : rowBRef;
                      const isHover = drag?.hoverLane === l;
                      return (
                        <div
                          key={l}
                          ref={ref}
                          className={`amp-lane ${isHover ? "drop-target" : ""}`}
                        >
                          <div className="amp-lane-wire" aria-hidden="true" />
                          <span
                            className="fw-split-label amp-lane-badge"
                            title={l === 1 ? "Row A (Pan A on Split)" : "Row B (Pan B on Split)"}
                          >
                            {l === 1 ? "A" : "B"}
                          </span>

                          {list.map((x) => (
                            <div
                              key={x}
                              data-id={x}
                              className={[
                                "amp-node",
                                "amp-lane-node",
                                "chain-slot",
                                free && "chain-movable",
                                drag?.id === x && "chain-dragging",
                              ]
                                .filter(Boolean)
                                .join(" ")}
                              {...pointerHandlers(x)}
                            >
                              {renderTile(x)}
                            </div>
                          ))}

                          {free && list.length < ROW_MAX && (
                            <div
                              className="amp-add-btn amp-lane-add"
                              title={`Add block to row ${l === 1 ? "A" : "B"}`}
                            >
                              <PlusIcon size={14} weight="bold" aria-hidden="true" />
                              <select
                                aria-label={`Add block to row ${l === 1 ? "A" : "B"}`}
                                defaultValue=""
                                disabled={order.length >= CHAIN_MAX}
                                onChange={(e) => {
                                  if (e.target.value) {
                                    add(e.target.value as KindId, l);
                                    e.target.value = "";
                                  }
                                }}
                              >
                                <option value="" disabled>
                                  Add to row {l === 1 ? "A" : "B"}
                                </option>
                                {addOptions(order, true, tenOd).map((opt) => (
                                  <option key={opt.kind} value={opt.kind} disabled={opt.disabled}>
                                    {opt.label}
                                  </option>
                                ))}
                              </select>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>

                  <svg
                    className="amp-bus-svg amp-bus-merge"
                    viewBox="0 0 28 100"
                    preserveAspectRatio="none"
                    aria-hidden="true"
                  >
                    <path d="M 0 23.3 C 14 23.3, 14 50, 28 50" />
                    <path d="M 0 76.7 C 14 76.7, 14 50, 28 50" />
                    <circle cx="28" cy="50" r="3.5" />
                  </svg>
                </div>
              </div>
            )}

            {post.map(renderMainNode)}

            {free && (
              <div className="amp-add-btn amp-chain-add" title="Add block to chain">
                <PlusIcon size={15} weight="bold" aria-hidden="true" />
                <select
                  aria-label="Add block to chain"
                  defaultValue=""
                  disabled={order.length >= CHAIN_MAX}
                  onChange={(e) => {
                    if (e.target.value) {
                      add(e.target.value as KindId, 0);
                      e.target.value = "";
                    }
                  }}
                >
                  <option value="" disabled>
                    Add block
                  </option>
                  {addOptions(order, false, tenOd).map((opt) => (
                    <option key={opt.kind} value={opt.kind} disabled={opt.disabled}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div className="amp-jack amp-jack-out" aria-hidden="true">
              <span>OUT</span>
            </div>
          </div>
        );
      })()}

      {/* Touch-friendly quick move controls for the selected block in Free mode */}
      {free && order.length > 0 && (
        <div className="chain-actions" style={{ marginTop: 12 }}>
          <button
            className="btn btn-sm"
            disabled={activeIdx <= 0}
            onClick={() => nudge(activeId, -1)}
          >
            <CaretLeftIcon size={14} weight="bold" /> Move left
          </button>
          <button
            className="btn btn-sm"
            disabled={activeIdx < 0 || activeIdx >= activeList.length - 1}
            onClick={() => nudge(activeId, 1)}
          >
            Move right <CaretRightIcon size={14} weight="bold" />
          </button>
          {split && rowOk(activeId) && (
            <>
              <button
                className={`btn btn-sm ${activeLane === 0 ? "btn-primary" : ""}`}
                onClick={() => moveToLane(activeId, 0)}
              >
                Main
              </button>
              <button
                className={`btn btn-sm ${activeLane === 1 ? "btn-primary" : ""}`}
                disabled={activeLane !== 1 && lanes.a.length >= ROW_MAX}
                onClick={() => moveToLane(activeId, 1)}
              >
                Row A
              </button>
              <button
                className={`btn btn-sm ${activeLane === 2 ? "btn-primary" : ""}`}
                disabled={activeLane !== 2 && lanes.b.length >= ROW_MAX}
                onClick={() => moveToLane(activeId, 2)}
              >
                Row B
              </button>
            </>
          )}
        </div>
      )}
    </section>
  );
}
