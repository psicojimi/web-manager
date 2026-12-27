import { entrySlot } from "../fw/fwSlots";
import { useEffect, useState } from "react";
import { resolveTypeLabel, type FxModuleInfo } from "../fw/fwFx";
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
  chainOrder,
  chainRows,
  fwSet,
  isFreeChain,
  noteChainChange,
  num,
  newBlock,
  setChainOrder,
  setSelectedBlock,
  useFwStatus,
  useFwStore,
} from "../store/fwStore";

export type Lane = 0 | 1 | 2;
export type Lanes = { main: InstId[]; a: InstId[]; b: InstId[] };
const LANE_KEYS = ["main", "a", "b"] as const;

function lanesOf(order: InstId[], rows: Partial<Record<InstId, Lane>>): Lanes {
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

export const laneOf = (l: Lanes, id: InstId): Lane => (l.a.includes(id) ? 1 : l.b.includes(id) ? 2 : 0);
export const laneList = (l: Lanes, n: Lane) => l[LANE_KEYS[n]];
export const withLane = (l: Lanes, n: Lane, list: InstId[]): Lanes => ({ ...l, [LANE_KEYS[n]]: list });
export const without = (l: Lanes, id: InstId): Lanes => ({
  main: l.main.filter((x) => x !== id),
  a: l.a.filter((x) => x !== id),
  b: l.b.filter((x) => x !== id),
});
const lanesKey = (l: Lanes) => `${l.main.join()}|${l.a.join()}|${l.b.join()}`;

/** The preset's chain as shown, and every edit the pedal takes. */
export function useChain() {
  const f = useFwStatus();
  const selected = useFwStore((s) => s.selectedBlock);
  const [optimistic, setOptimistic] = useState<Lanes | null>(null);

  const free = isFreeChain(f);
  const liveOrder = chainOrder(f);
  const live = lanesOf(liveOrder, chainRows(f, liveOrder));
  const liveKey = lanesKey(live);

  // an edit shows at once, until the pedal reports it (or 2 s pass without)
  useEffect(() => setOptimistic(null), [liveKey]);
  useEffect(() => {
    if (!optimistic) return;
    const t = setTimeout(() => setOptimistic(null), 2000);
    return () => clearTimeout(t);
  }, [optimistic]);

  const lanes = optimistic ?? live;
  const order = joinLanes(lanes);
  const split = lanes.main.includes("split");
  const activeId: InstId | null = order.includes(selected) ? selected : (order[0] ?? null);

  /**
   * The same order of commands as the desktop Manager (FwSound.tsx):
   * - a block that changes rows: its row_<id> first, then the chain;
   * - a block added into a row: the chain first, then its row_<id>.
   */
  const commit = (next: Lanes, row?: { id: InstId; lane: Lane; added?: boolean }) => {
    const nextOrder = joinLanes(next);
    const moved = row && !row.added && row.lane !== laneOf(live, row.id);
    if (!moved && !row?.added && nextOrder.join() === liveOrder.join()) return;
    noteChainChange();
    if (moved) fwSet(rowKey(row.id), row.lane, false);
    if (nextOrder.join() !== liveOrder.join()) setChainOrder(nextOrder);
    if (row?.added) newBlock(row.id);
    if (row?.added && row.lane) fwSet(rowKey(row.id), row.lane, false);
    setOptimistic(next);
  };

  const canEnter = (id: InstId, to: Lane) =>
    laneOf(lanes, id) === to || to === 0 || (split && rowOk(id) && laneList(lanes, to).length < ROW_MAX);

  return {
    f,
    free,
    /** The chain as the pedal has it. */
    liveKey,
    lanes,
    order,
    split,
    activeId,
    names: instNames(order),
    full: order.length >= CHAIN_MAX,
    commit,
    canEnter,

    /** What Add offers: every kind, and why one can't be added. */
    addOptions: (lane: Lane) =>
      ADD_KINDS.filter((b) => lane === 0 || rowOk(b.id))
        .map((b) => {
          const used = order.filter((x) => kindOf(x) === b.kind).length;
          const max = kindMax(b.kind, Infinity, f);
          return { kind: b.kind, name: b.name, module: b.module, used, max, disabled: used >= max };
        })
        .filter((o) => o.max > 0),

    add: (kind: KindId, lane: Lane, type?: number) => {
      const id = nextOfKind(kind, order, Infinity, f);
      if (!id || order.length >= CHAIN_MAX) return;
      commit(withLane(lanes, lane, [...laneList(lanes, lane), id]), { id, lane, added: true });
      const on = instBlock(id).on;
      if (on) fwSet(on, 1, false);
      const key = instBlock(id).type?.key;
      if (key && type != null) fwSet(key, type, false);
      setSelectedBlock(id);
    },

    // without its Split, the rows' blocks stay in the main chain
    remove: (id: InstId) =>
      commit(id === "split" ? { main: order.filter((x) => x !== id), a: [], b: [] } : without(lanes, id)),

    toLane: (id: InstId, to: Lane) => {
      if (laneOf(lanes, id) === to || !canEnter(id, to)) return;
      const base = without(lanes, id);
      commit(withLane(base, to, [...laneList(base, to), id]), { id, lane: to });
    },

    nudge: (id: InstId, by: -1 | 1) => {
      const lane = laneOf(lanes, id);
      const list = [...laneList(lanes, lane)];
      const i = list.indexOf(id);
      if (!list[i + by]) return;
      [list[i], list[i + by]] = [list[i + by], list[i]];
      commit(withLane(lanes, lane, list));
    },
  };
}

export type Chain = ReturnType<typeof useChain>;

/** What a block is set to: its type, its model or IR, the Gate's threshold. */
export function blockSummary(
  id: InstId,
  f: Record<string, string>,
  nam: (string | null)[],
  ir: (string | null)[],
  fxModules: FxModuleInfo[],
  fxLoaded: boolean
): string {
  const b = instBlock(id);
  if (id === "gate" && !num(f, "gate_type")) {
    const t = num(f, "gate_thresh");
    return t == null ? "" : `${Math.round(t)} dB`;
  }
  if (b.type) {
    const t = num(f, b.type.key);
    return t == null ? "" : resolveTypeLabel(kindOf(id), b.type.labels, fxModules, Math.round(t), fxLoaded);
  }
  if (isSlotBlock(id)) {
    const loaded = f[SLOT_LOADED[id]];
    if (loaded === "LOADFAIL") return "Load failed";
    if (loaded === "none") return "None";
    const i = num(f, SLOT_PICKERS[id]);
    if (i == null) return "";
    const n = Math.round(i);
    const slots = kindOf(id) === "amp" ? nam : ir;
    const name = loaded?.replace(/_/g, " ") ?? "";
    const slot = entrySlot(n, slots.length);
    if (slots.length > 0 && slot == null) return `USB: ${name}`;
    return slots[slot ?? 0]?.replace(/_/g, " ") ?? name;
  }
  return "";
}
