// What the MIDI assignment pages (Midi.tsx, store.ts: the same files in both apps) need from this one.

import type { ReactNode } from "react";
import { Switch } from "../views/Controls";
import { chainOrder } from "../fw/fwChain";
import { findInstalledModule, isInstalledNum, knobKey, knobParam } from "../fw/fwFx";
import { instBlock, instNames, kindOf, type FwParam, type InstId } from "../fw/fwParams";
import { askPedal, num, useFwStatus, useFwStore } from "../store/fwStore";

export * from "../fw/midi";
export { default as Dialog } from "../components/Sheet";
export { Switch as Toggle };

export const Button = ({ main, onClick, children }: { main?: boolean; onClick: () => void; children: ReactNode }) => (
  <button className={`btn ${main ? "btn-primary" : ""}`} onClick={onClick}>
    {children}
  </button>
);

/** A command to the pedal and what it answers; throws what it says against it. */
export const ask = (line: string, end?: (l: string) => boolean, background = false) => askPedal(line, end, background);

export interface Host {
  connected: boolean;
  preset: string;
  order: InstId[];
  names: Record<InstId, string>;
  typeOf: (id: InstId) => number;
  /** An installed effect's controls in this block; null: it isn't on the pedal. */
  knobsOf: (id: InstId, type: number) => FwParam[] | null;
  rx: number;
  pcOff: number;
}

export function useHost(): Host {
  const f = useFwStatus();
  const connected = useFwStore((s) => s.connected);
  const modules = useFwStore((s) => s.fxModules);
  const rx = useFwStore((s) => s.settings.midi_ch ?? 0);
  const pcOff = useFwStore((s) => s.settings.pc_off ?? 0);
  const order = chainOrder(f);
  return {
    connected,
    preset: f.preset ?? "",
    order,
    names: instNames(order),
    typeOf: (id) => {
      const t = instBlock(id).type;
      return t ? Math.round(num(f, t.key) ?? t.def ?? 0) : 0;
    },
    knobsOf: (id, type) => (isInstalledNum(type) ? (findInstalledModule(kindOf(id), modules, type)?.knobs.map((k, j) => knobParam(k, knobKey(id, j))) ?? null) : null),
    rx,
    pcOff,
  };
}
