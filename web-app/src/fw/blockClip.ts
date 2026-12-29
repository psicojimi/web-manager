/** Copy a block's settings and paste them in this or another preset. Undo takes a paste back. */
import { useSyncExternalStore } from "react";
import { asOneChange, fwSet, num, openSlots, setBlockOn, setSelectedBlock, getFwState } from "../store/fwStore";
import type { Chain } from "../ui/chain";
import { findInstalledModule, isInstalledNum, knobKey, knobParam, typeChoicesForBlock, type FxModuleInfo } from "./fwFx";
import { CHAIN_MAX, instBlock, isSlotBlock, kindOf, nextOfKind, SLOT_PICKERS, type InstId, type KindId } from "./fwParams";
import { entrySlot, slotEntry } from "./fwSlots";

export interface Clip {
  id: InstId;
  kind: KindId;
  name: string;
  on: boolean;
  type: { value: number; label: string } | null;
  /** By position: the same effect has the same controls in any block of its kind. */
  params: (number | null)[];
  /** The model / IR by name: its slot number may be another's on another day. null: none, or not a saved one. */
  slot: string | null;
}

/** The controls a block has with a type. */
export function blockParams(id: InstId, type: number, modules: FxModuleInfo[]) {
  const block = instBlock(id);
  if (isInstalledNum(type)) return (findInstalledModule(block.kind, modules, type)?.knobs ?? []).map((k, j) => knobParam(k, knobKey(id, j)));
  return block.type && type > block.type.hi ? [] : block.params(type);
}

let clip: Clip | null = null;
let note: string | null = null;
const listeners = new Set<() => void>();
const subscribe = (l: () => void) => (listeners.add(l), () => void listeners.delete(l));
const tell = () => listeners.forEach((l) => l());
export const useClip = () => useSyncExternalStore(subscribe, () => clip);
export const useClipNote = () => useSyncExternalStore(subscribe, () => note);
export function clearClipNote() {
  note = null;
  tell();
}
const say = (text: string | null) => {
  note = text;
  tell();
};

export function copyBlock(chain: Chain, id: InstId) {
  const block = instBlock(id);
  const { fxModules, namSlots, irSlots, fxLoaded } = getFwState();
  const type = block.type ? Math.round(num(chain.f, block.type.key) ?? block.type.def ?? 0) : null;
  const choice = type == null ? null : typeChoicesForBlock(block.kind, block.type!.labels, fxModules, type, fxLoaded).find((c) => c.value === type);
  let slot: string | null = null;
  if (isSlotBlock(id)) {
    const slots = kindOf(id) === "amp" ? namSlots : irSlots;
    const at = entrySlot(Math.round(num(chain.f, SLOT_PICKERS[id]) ?? 0), slots.length);
    slot = at == null ? null : (slots[at] ?? null);
  }
  clip = {
    id,
    kind: block.kind,
    name: chain.names[id],
    on: block.on ? (num(chain.f, block.on) ?? 1) > 0.5 : true,
    type: type == null ? null : { value: type, label: choice?.label ?? block.name },
    params: blockParams(id, type ?? 0, fxModules).map((p) => num(chain.f, p.key)),
    slot,
  };
  say(null);
}

export function pasteBlock(chain: Chain) {
  const c = clip;
  if (!c) return;
  const { fxModules, fxLoaded, namSlots, irSlots, connected } = getFwState();
  if (!connected) return say("Not connected: nothing was pasted.");
  // the block it came from, else one of its kind (there is only ever one DI, Gate...)
  let target = chain.order.includes(c.id) ? c.id : chain.order.find((x) => kindOf(x) === c.kind);
  let add = false;
  if (!target) {
    const free = chain.free && chain.order.length < CHAIN_MAX ? nextOfKind(c.kind, chain.order, Infinity, chain.f) : null;
    if (!free || !chain.addOptions(0).some((o) => o.kind === c.kind && !o.disabled))
      return say(chain.free ? `There's no room for ${c.name} in this chain: nothing was pasted.` : `This preset's fixed chain has no ${c.name}: nothing was pasted.`);
    target = free;
    add = true;
  }
  const id = target;
  const block = instBlock(id);
  if (c.type && block.type) {
    const found = typeChoicesForBlock(block.kind, block.type.labels, fxModules, c.type.value, fxLoaded).find((x) => x.value === c.type!.value);
    if (!found || found.missing) return say(`${c.type.label} isn't installed on the pedal: nothing was pasted.`);
  }
  let missing: string | null = null;
  let entry: number | null = null;
  if (isSlotBlock(id)) {
    const slots = kindOf(id) === "amp" ? namSlots : irSlots;
    const at = c.slot == null ? -1 : slots.indexOf(c.slot);
    if (at >= 0) entry = slotEntry(at);
    else {
      if (slots.length === 0) openSlots();
      missing = c.slot ? `“${c.slot.replace(/_/g, " ")}” isn't on the pedal` : "The copied block had no saved model or IR";
    }
  }
  asOneChange(() => {
    if (add) chain.add(c.kind, 0, c.type?.value);
    else if (c.type && block.type) fwSet(block.type.key, c.type.value);
    if (entry != null && isSlotBlock(id)) fwSet(SLOT_PICKERS[id], entry);
    blockParams(id, c.type?.value ?? 0, fxModules).forEach((p, i) => c.params[i] != null && fwSet(p.key, c.params[i]));
    if (block.on) setBlockOn(block.on, c.on);
  });
  setSelectedBlock(id);
  say(missing ? `Pasted, but ${missing}: the block keeps its own.` : null);
}
