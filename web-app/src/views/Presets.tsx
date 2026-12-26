import { ArchiveIcon, DotsSixVerticalIcon, DotsThreeIcon, MagnifyingGlassIcon, PlusIcon, XIcon } from "@phosphor-icons/react";
import { useEffect, useRef, useState } from "react";
import { findSlot, freeSlot } from "../fw/folders";
import Sheet, { ConfirmSheet } from "../components/Sheet";
import {
  closeLeaving,
  deletePreset,
  isEdited,
  leavePreset,
  loadPreset, movePreset,
  newPreset,
  placePreset,
  presetTitle,
  renamePreset,
  savePreset,
  setTab,
  useFwField,
  useFwStore,
} from "../store/fwStore";
import { BackupSheet, useBackups } from "./Backup";
import { NameForm } from "./Controls";
import FolderList from "./FolderList";

export const slotText = (n: number) => String(n).padStart(2, "0");

export function useActivePreset() {
  const id = Math.round(Number.parseFloat(useFwField("preset") ?? "") || 1);
  const stored = useFwStore((s) => s.presets[id - 1]);
  const no = useNumber(id);
  return { id, no, name: stored ? presetTitle(stored) : `Preset ${no}` };
}

/** The number the pedal shows for a slot: with folders, its place in its folder. */
export function useNumber(slot: number): number {
  const where = findSlot(useFwStore((s) => s.folders), slot);
  return where ? where.place + 1 : slot;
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
  const folders = useFwStore((s) => s.folders);
  // a slot; or "f:p", place p (1-based; 0: the end) of folder f, which takes an empty slot
  const [to, setTo] = useState(String(active.id));
  const [f, p] = to.split(":").map(Number);
  const slot = p == null ? f : (freeSlot(presets, f === 0 ? p : undefined) ?? 0);
  const taken = p == null && slot !== active.id ? presets[slot - 1] : null;
  const full = !freeSlot(presets);
  return (
    <Sheet title="Save as" onClose={onClose}>
      <label className="field">
        <span className="field-label">Slot</span>
        <select className="select" value={to} onChange={(e) => setTo(e.target.value)}>
          {folders
            ? folders.map((folder, fi) => (
                <optgroup key={fi} label={folder.name}>
                  {folder.places.map((s, i) =>
                    s ? (
                      <option key={i} value={s}>
                        {slotText(i + 1)} · {presetTitle(presets[s - 1] ?? "")}
                      </option>
                    ) : (
                      <option key={i} value={`0:${i + 1}`} disabled={full}>
                        {slotText(i + 1)} · Empty
                      </option>
                    ),
                  )}
                  <option value={`${fi}:0`} disabled={full}>
                    New in {folder.name}
                  </option>
                </optgroup>
              ))
            : presets.map((n, i) => (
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
          if (slot) savePreset(slot, name, p == null ? undefined : { folder: f, place: p });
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
  const folders = useFwStore((s) => s.folders);
  const no = useNumber(id);
  const [step, setStep] = useState<"menu" | "rename" | "delete" | "replace" | "export" | "move">("menu");
  const title = `${slotText(no)} · ${stored ? presetTitle(stored) : "Empty"}`;
  const done = (action: () => void) => () => {
    action();
    onClose();
  };

  if (step === "export") return <BackupSheet only={id} onClose={onClose} />;
  if (step === "move")
    return (
      <Sheet title="Move to folder" onClose={onClose}>
        <div className="menu">
          {folders?.map((f, i) => (
            <button key={i} disabled={i === findSlot(folders, id)?.folder} onClick={done(() => void placePreset(id, i))}>
              {f.name}
            </button>
          ))}
        </div>
      </Sheet>
    );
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
      <Sheet title={`Rename ${slotText(no)}`} onClose={onClose}>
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
            {folders && folders.length > 1 && <button onClick={() => setStep("move")}>Move to folder…</button>}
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
  const folders = useFwStore((s) => s.folders);
  const canMove = useFwStore((s) => s.canMovePresets);
  // a preset being dragged by its grip, and the place under it
  const [drag, setDrag] = useState<{ from: number; to: number } | null>(null);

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

  const dragTo = (e: React.PointerEvent) => {
    if (!drag) return;
    const ul = list.current!;
    const box = ul.getBoundingClientRect();
    if (e.clientY < box.top + 40) ul.scrollBy(0, -12);
    if (e.clientY > box.bottom - 40) ul.scrollBy(0, 12);
    const to = Number(document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>("[data-preset]")?.dataset.preset);
    if (to && to !== drag.to) setDrag({ ...drag, to });
  };
  const drop = () => {
    if (drag) movePreset(drag.from, drag.to);
    setDrag(null);
  };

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
          hidden={!!folders}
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
      {folders ? (
        <FolderList folders={folders} filter={q} onLoad={onLoad} onMenu={setMenu} />
      ) : (
      <ul className="preset-list" ref={list}>
        {items.map((p) => (
          <li
            key={p.id}
            data-preset={p.id}
            className={`preset${drag?.from === p.id ? " preset-dragged" : drag?.to === p.id ? " preset-over" : ""}`}
            aria-current={p.id === active.id || undefined}>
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
            {canMove && !q && p.name && (
              <button
                className="icon-btn preset-grip"
                aria-label={`Move preset ${p.id}. Drag, or press the up and down arrows`}
                title="Drag to reorder"
                disabled={!connected}
                onPointerDown={(e) => {
                  e.currentTarget.setPointerCapture(e.pointerId);
                  setDrag({ from: p.id, to: p.id });
                }}
                onPointerMove={dragTo}
                onPointerUp={drop}
                onPointerCancel={() => setDrag(null)}
                onKeyDown={(e) => {
                  const by = e.key === "ArrowUp" ? -1 : e.key === "ArrowDown" ? 1 : 0;
                  if (!by || p.id + by < 1 || p.id + by > presets.length) return;
                  e.preventDefault();
                  movePreset(p.id, p.id + by);
                }}
              >
                <DotsSixVerticalIcon size={18} />
              </button>
            )}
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
      )}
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
