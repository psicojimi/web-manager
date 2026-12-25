// What the MIDI assignment pages (Midi.tsx, store.ts: the same files in both apps) need from this one.

import { invoke } from "@tauri-apps/api/core";
import type { ReactNode } from "react";
import { FwSwitch } from "../components/FwControls";
import { Modal } from "../components/Modal";
import { chainOrder, num, useFw, useFwStatus } from "../fw";
import { installedModule, isInstalledNum, typeParams } from "../fwModules";
import { instBlock, instNames, type FwParam, type InstId } from "../fwParams";

export * from "../midi";

export const Dialog = ({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) => (
  <Modal title={title} onClose={onClose} className="midi-dialog">
    <div className="form">{children}</div>
  </Modal>
);
export const Toggle = ({ on, label, onChange }: { on: boolean; label: string; onChange: (on: boolean) => void }) => (
  <span title={label}>
    <FwSwitch describedBy={undefined} on={on} disabled={false} onChange={onChange} />
  </span>
);
export const Button = ({ main, onClick, children }: { main?: boolean; onClick: () => void; children: ReactNode }) => (
  <button type="button" className={`button ${main ? "button-primary" : ""}`} onClick={onClick}>
    {children}
  </button>
);

/** A command to the pedal and what it answers; throws what it says against it. */
export const ask = async (line: string, _end?: (l: string) => boolean) => [await invoke<string>("fw_midi", { line })];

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
  const connected = useFw((s) => s.connected);
  const modules = useFw((s) => s.modules);
  const rx = useFw((s) => Math.round(s.settings.midi_ch ?? 0));
  const pcOff = useFw((s) => Math.round(s.settings.pc_off ?? 0));
  const order = chainOrder(f);
  return {
    connected,
    preset: f.preset ?? "",
    order,
    names: instNames(order),
    typeOf: (id) => {
      const t = instBlock(id).type;
      return t ? Math.round(num(f, t.key) ?? 0) : 0;
    },
    knobsOf: (id, type) => (isInstalledNum(type) && installedModule(instBlock(id), modules, type) ? typeParams(instBlock(id), modules, type) : null),
    rx,
    pcOff,
  };
}
