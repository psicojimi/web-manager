/** The NAM models or IRs to choose from: whole names, their variants folded under them, and a search. */
import { CaretRightIcon } from "@phosphor-icons/react";
import { useState } from "react";
import Sheet from "../components/Sheet";
import { importForBlock } from "../desktop/library";
import { onMac } from "../desktop/tauri";
import type { Model, Variant } from "../fw/fwSlots";

const clean = (s: string) => s.replace(/_/g, " ");
export const slotLabel = (m: Model, v: Variant) => clean(m.grouped ? `${m.name} · ${v.variant}` : m.name);

export function SlotSheet({ kind, list, entry, onPick, onImported, onClose }: {
  kind: "nam" | "ir";
  list: Model[];
  entry: number;
  onPick: (entry: number) => void;
  /** A file imported from here went into this slot. */
  onImported: (slot: number) => void;
  onClose: () => void;
}) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(() => list.find((m) => m.variants.some((v) => v.entry === entry))?.name ?? null);
  const [state, setState] = useState<{ busy: boolean; why?: string }>({ busy: false });
  const q = query.trim().toLowerCase();
  const go = async () => {
    setState({ busy: true });
    try {
      const slot = await importForBlock(kind);
      setState({ busy: false });
      if (slot != null) {
        onImported(slot);
        onClose();
      }
    } catch (e) {
      setState({ busy: false, why: String(e) });
    }
  };
  const row = (v: Variant, label: string) => (
    <button
      key={v.entry}
      aria-current={v.entry === entry || undefined}
      onClick={() => {
        if (v.entry !== entry) onPick(v.entry);
        onClose();
      }}
    >
      <span>{clean(label)}</span>
    </button>
  );
  const found = list.flatMap((m) => {
    const vs = q ? m.variants.filter((v) => clean(v.name).toLowerCase().includes(q)) : m.variants;
    return vs.length ? [{ m, vs }] : [];
  });
  return (
    <Sheet title={kind === "nam" ? "NAM model" : "IR"} onClose={onClose} center>
      <input className="input" type="search" aria-label="Search" placeholder="Search by name…" value={query} onChange={(e) => setQuery(e.target.value)} />
      <div className="menu effect-results slot-results">
        {found.map(({ m, vs }) => {
          if (!m.grouped || m.variants.length === 1) return row(vs[0], m.grouped ? slotLabel(m, vs[0]) : m.name);
          const shown = q !== "" || open === m.name;
          return (
            <div key={`g|${m.name}`} className="slot-group">
              <button className="slot-model" aria-expanded={shown} onClick={() => setOpen(shown ? null : m.name)}>
                <CaretRightIcon size={13} weight="bold" aria-hidden="true" />
                <span>{clean(m.name)}</span>
                <small>{m.variants.length} variants</small>
              </button>
              {shown && vs.map((v) => row(v, v.variant))}
            </div>
          );
        })}
        {found.length === 0 && <p className="sheet-text">{list.length ? "Nothing found" : "No list from the pedal yet"}</p>}
      </div>
      {onMac && (
        <button className="btn" disabled={state.busy} onClick={() => void go()}>
          {state.busy ? "Importing…" : "Import…"}
        </button>
      )}
      {state.why && <p className="setting-hint">{state.why}</p>}
    </Sheet>
  );
}
