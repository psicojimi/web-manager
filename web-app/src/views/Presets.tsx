import { ArchiveIcon, DotsThreeIcon, MagnifyingGlassIcon, PlusIcon, XIcon } from "@phosphor-icons/react";
import { useEffect, useRef, useState } from "react";
import Sheet, { ConfirmSheet } from "../components/Sheet";
import {
  closeLeaving,
  deletePreset,
  isEdited,
  leavePreset,
  loadPreset,
  newPreset,
  presetTitle,
  renamePreset,
  savePreset,
  setTab,
  useFwField,
  useFwStore,
} from "../store/fwStore";
import { BackupSheet, useBackups } from "./Backup";
import { NameForm } from "./Controls";

export const slotText = (n: number) => String(n).padStart(2, "0");

export function useActivePreset() {
  const id = Math.round(Number.parseFloat(useFwField("preset") ?? "") || 1);
  const stored = useFwStore((s) => s.presets[id - 1]);
  return { id, name: stored ? presetTitle(stored) : `Preset ${id}` };
}

export function useEdited(): boolean {
  const comparing = useFwStore((s) => s.comparing);
  return isEdited(useFwField("edited"), useFwStore((s) => s.dirty)) || comparing;
}

/** Asks what happens to the unsaved changes before another preset takes their place. */
export function LeaveSheet({ go }: { go: () => void }) {
  const active = useActivePreset();
  const then = (action?: () => void) => () => {
    action?.();
    closeLeaving();
    go();
  };
  return (
    <Sheet title="Save the changes?" onClose={closeLeaving}>
      <p className="sheet-text">“{active.name}” has changes that aren't saved. Loading another preset loses them.</p>
      <div className="sheet-actions">
        <button className="btn btn-danger" onClick={then()}>
          Don't save
        </button>
        <button className="btn btn-primary" onClick={then(() => savePreset(active.id, active.name))}>
          Save
        </button>
      </div>
    </Sheet>
  );
}

/** Save the current sound into any slot, under any name. */
export function SaveAsSheet({ onClose }: { onClose: () => void }) {
  const active = useActivePreset();
  const presets = useFwStore((s) => s.presets);
  const [slot, setSlot] = useState(active.id);
  const taken = slot !== active.id ? presets[slot - 1] : null;
  return (
    <Sheet title="Save as" onClose={onClose}>
      <label className="field">
        <span className="field-label">Slot</span>
        <select className="select" value={slot} onChange={(e) => setSlot(Number(e.target.value))}>
          {presets.map((n, i) => (
            <option key={i} value={i + 1}>
              {slotText(i + 1)} · {n ? presetTitle(n) : "Empty"}
            </option>
          ))}
        </select>
      </label>
      {taken && <p className="notice">This replaces “{presetTitle(taken)}”.</p>}
      <NameForm
        initial={active.name}
        yes="Save"
        onSubmit={(name) => {
          savePreset(slot, name);
          onClose();
        }}
      />
    </Sheet>
  );
}

function PresetSheet({ id, onClose }: { id: number; onClose: () => void }) {
  const active = useActivePreset();
  const stored = useFwStore((s) => s.presets[id - 1]);
  const usb = useFwStore((s) => s.transportKind === "webserial");
  const [step, setStep] = useState<"menu" | "rename" | "delete" | "replace" | "export">("menu");
  const title = `${slotText(id)} · ${stored ? presetTitle(stored) : "Empty"}`;
  const done = (action: () => void) => () => {
    action();
    onClose();
  };

  if (step === "export") return <BackupSheet only={id} onClose={onClose} />;
  if (step === "delete")
    return (
      <ConfirmSheet
        title="Delete this preset?"
        text={`“${presetTitle(stored ?? "")}” is removed from the pedal. This can't be undone.`}
        yes="Delete"
        onYes={() => deletePreset(id)}
        onClose={onClose}
      />
    );
  if (step === "replace")
    return (
      <ConfirmSheet
        title="Replace this preset?"
        text={`The sound you hear now takes the place of “${presetTitle(stored ?? "")}”. This can't be undone.`}
        yes="Replace"
        onYes={() => savePreset(id, active.name)}
        onClose={onClose}
      />
    );
  if (step === "rename")
    return (
      <Sheet title={`Rename ${slotText(id)}`} onClose={onClose}>
        <NameForm initial={presetTitle(stored ?? "")} yes="Rename" onSubmit={(name) => done(() => renamePreset(id, name))()} />
      </Sheet>
    );
  return (
    <Sheet title={title} onClose={onClose}>
      <div className="menu">
        {stored ? (
          <>
            <button onClick={done(() => leavePreset(() => loadPreset(id)))}>Load</button>
            <button onClick={() => setStep("rename")}>Rename</button>
            <button onClick={() => (id === active.id ? done(() => savePreset(id, active.name))() : setStep("replace"))}>Save the current sound here</button>
            {usb && <button onClick={() => setStep("export")}>Export</button>}
            <button className="menu-danger" onClick={() => setStep("delete")}>
              Delete
            </button>
          </>
        ) : (
          <>
            <button onClick={done(() => savePreset(id, active.name))}>Save the current sound here</button>
            <button onClick={done(() => leavePreset(() => newPreset(id, true)))}>New preset, free chain</button>
            <button onClick={done(() => leavePreset(() => newPreset(id, false)))}>New preset, fixed chain</button>
          </>
        )}
      </div>
    </Sheet>
  );
}

/** The pedal's presets: tap one to load it. The empty slots stay out of the way until asked for. */
export function PresetList({ onLoad }: { onLoad?: () => void }) {
  const presets = useFwStore((s) => s.presets);
  const connected = useFwStore((s) => s.connected);
  const active = useActivePreset();
  const [filter, setFilter] = useState("");
  const [empties, setEmpties] = useState(false);
  const [menu, setMenu] = useState<number | null>(null);
  const [backups, setBackups] = useState(false);
  const canBackUp = useBackups();
  const list = useRef<HTMLUListElement>(null);

  useEffect(() => {
    list.current?.querySelector("[aria-current]")?.scrollIntoView({ block: "nearest" });
  }, [active.id]);

  const q = filter.trim().toLowerCase();
  const all = presets.map((n, i) => ({ id: i + 1, name: n && presetTitle(n) }));
  const used = all.filter((p) => p.name).length;
  const firstEmpty = all.find((p) => !p.name)?.id;
  const items = all.filter((p) =>
    q ? (p.name ?? "").toLowerCase().includes(q) || String(p.id) === q || slotText(p.id) === q : p.name || empties || p.id === active.id
  );

  return (
    <div className="presets">
      <div className="presets-head">
        <label className="search">
          <MagnifyingGlassIcon size={16} aria-hidden="true" />
          <input aria-label="Search presets" placeholder="Search presets" value={filter} onChange={(e) => setFilter(e.target.value)} />
          {filter && (
            <button aria-label="Clear the search" onClick={() => setFilter("")}>
              <XIcon size={14} />
            </button>
          )}
        </label>
        <button
          className="icon-btn icon-btn-filled"
          aria-label="New preset"
          title="New preset in the first empty slot"
          disabled={!connected || !firstEmpty}
          onClick={() => setMenu(firstEmpty!)}
        >
          <PlusIcon size={18} />
        </button>
        {canBackUp && (
          <button className="icon-btn icon-btn-filled" aria-label="Backups" title="Back up, restore and import presets" onClick={() => setBackups(true)}>
            <ArchiveIcon size={18} />
          </button>
        )}
      </div>
      <ul className="preset-list" ref={list}>
        {items.map((p) => (
          <li key={p.id} className="preset" aria-current={p.id === active.id || undefined}>
            <button
              className="preset-load"
              disabled={!connected}
              onClick={() => {
                if (!p.name) return setMenu(p.id);
                leavePreset(() => {
                  loadPreset(p.id);
                  onLoad?.();
                });
              }}
            >
              <span className="preset-num">{slotText(p.id)}</span>
              <span className={p.name ? "preset-name" : "preset-name preset-empty"}>{p.name ?? "Empty"}</span>
            </button>
            <button className="icon-btn preset-more" aria-label={`More for preset ${p.id}`} disabled={!connected} onClick={() => setMenu(p.id)}>
              <DotsThreeIcon size={20} weight="bold" />
            </button>
          </li>
        ))}
        {q && items.length === 0 && <li className="empty">No preset matches “{filter}”.</li>}
        {!q && used < presets.length && (
          <li>
            <button className="btn btn-quiet preset-toggle" onClick={() => setEmpties(!empties)}>
              {empties ? "Hide empty slots" : `Show ${presets.length - used} empty slots`}
            </button>
          </li>
        )}
      </ul>
      {backups && <BackupSheet onClose={() => setBackups(false)} />}
      {menu != null && <PresetSheet id={menu} onClose={() => setMenu(null)} />}
    </div>
  );
}

export function PresetsView() {
  return (
    <section className="panel page-narrow">
      <h1 className="page-title">Presets</h1>
      <PresetList onLoad={() => setTab("sound")} />
    </section>
  );
}
