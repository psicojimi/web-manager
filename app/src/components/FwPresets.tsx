// Custom firmware: the pedal's presets beside the editor (click to load; right-click or ⋯ to save
// the current sound there, rename, export or delete; empty ones hidden, New Preset at the foot makes one in the first
// free place; searching a number shows that place even when it's empty), the Save / Rename dialog, and exporting / importing presets with
// their NAM models and IRs (fwPresets.ts). Presets are 1..100 on the pedal, 0-based here and in the jobs.

import { CaretDownIcon, CaretRightIcon, CircleNotchIcon, DotsThreeIcon, FolderIcon, FolderOpenIcon, FolderPlusIcon, PlusIcon, FloppyDiskIcon, MagnifyingGlassIcon, PencilSimpleIcon, TrashIcon, TrayArrowDownIcon, TrayArrowUpIcon } from "@phosphor-icons/react";
import { useEffect, useRef, useState } from "react";
import { folderPlace, fwJob, num, presetNumber, setFwUi, useFw, useFwStatus, useFwUi, type Folder, type FwDialog } from "../fw";
import { PRESET_NAME_MAX, PRESETS } from "../fwParams";
import { buildOf } from "../fwData";
import { chooseImport, closeImport, exportAllPresets, exportPreset, runImport, setImportConfirm, setImportMode, useImport, type ImportPlan } from "../fwPresets";
import Menu from "./Menu";
import { useReorder } from "./PresetList";
import { Message, Modal } from "./Modal";
import "./PresetList.css";
import { ask } from "../dialogs";

const label = (i: number, folders?: Folder[]) => `P${presetNumber(folders, i)}`;
/** With folders a row's key is folder * ROW + place (place 0: the folder's heading, its end). */
const ROW = 1000;
const FOLDERS_MAX = 16;
const CLOSED_KEY = "fw-folders-closed";
function keptClosed(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(CLOSED_KEY) ?? "[]");
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}
const isAscii = (s: string) => /^[\x20-\x7e]*$/.test(s);

/** A preset shown for the search: by name, or by number ("12", "P12"). Without a search only the used ones show; a
 * number shows its place even when empty (to make a preset there). */
function matches(i: number, name: string | null, query: string) {
  const q = query.trim().toLowerCase();
  if (!q) return name != null;
  const n = q.replace(/^p/, "");
  if (/^\d+$/.test(n)) return Number(n) === i + 1;
  return (name ?? "").toLowerCase().includes(q);
}

export default function FwPresets() {
  const presets = useFw((s) => s.presets);
  const busy = useFw((s) => s.busy != null);
  const f = useFwStatus();
  const current = (num(f, "preset") ?? 0) - 1;
  const edited = f.edited === "1";
  const [query, setQuery] = useState("");
  const [menu, setMenu] = useState<{ i: number; x: number; y: number } | null>(null);
  const build = buildOf(useFw((s) => s.version)) ?? 0;
  const usb = useFw((s) => s.transport) === "usb";
  // exports read the flash (build 66), imports write presets (build 67); both over USB only
  const exportHint = !usb ? "Needs the USB cable" : build < 66 ? "Needs Open Stomp build 66 or later" : undefined;
  const importHint = !usb ? "Needs the USB cable" : build < 67 ? "Needs Open Stomp build 67 or later" : undefined;
  const currentRef = useRef<HTMLButtonElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const read = presets.length >= PRESETS;
  // build 185: drag a preset to another place (not while the list is filtered)
  const canMove = useFw((s) => s.desc != null);
  const list = useRef<HTMLOListElement>(null);
  const all = useFw((s) => s.folders);
  const folders = all?.length ? all : undefined;
  const [closed, setClosed] = useState(keptClosed);
  const [folderMenu, setFolderMenu] = useState<{ f: number; x: number; y: number } | null>(null);
  const [naming, setNaming] = useState<{ folder: number | null; name: string } | null>(null);
  const toggle = (n: string) => {
    const next = closed.includes(n) ? closed.filter((x) => x !== n) : [...closed, n];
    setClosed(next);
    localStorage.setItem(CLOSED_KEY, JSON.stringify(next));
  };
  const reorder = useReorder(canMove && read && !busy && !query.trim(), list, (from, to) => {
    if (!folders) return fwJob({ type: "movePreset", from, to });
    const slot = folders[Math.floor(from / ROW)]?.places[(from % ROW) - 1];
    if (slot) fwJob({ type: "placePreset", preset: slot - 1, folder: Math.floor(to / ROW), place: to % ROW });
  });
  const drag = reorder.drag;
  // the preset asked for, until the pedal's status says it is loaded (over Bluetooth that takes a moment, #84)
  const [loading, setLoading] = useState<number | null>(null);
  useEffect(() => {
    if (loading == null) return;
    if (loading === current) return setLoading(null);
    const t = setTimeout(() => setLoading(null), 10000);
    return () => clearTimeout(t);
  }, [loading, current]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "f") {
        e.preventDefault();
        search.current?.focus();
        search.current?.select();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);
  useEffect(() => {
    currentRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [current]);

  const name = (i: number) => presets[i] ?? null;
  const items = read ? Array.from({ length: presets.length }, (_, i) => i).filter((i) => matches(i, name(i), query)) : [];
  const free = read ? presets.findIndex((p) => p == null) : -1;
  const no = (i: number) => label(i, folders);
  // with folders and a number searched: the places of that number
  const searched = query.trim().toLowerCase().replace(/^p/, "");
  const found = folders && query.trim() ? folders.flatMap((x) => x.places).flatMap((slot) => (slot && ((name(slot - 1) ?? "").toLowerCase().includes(query.trim().toLowerCase()) || (/^\d+$/.test(searched) && folderPlace(folders, slot - 1)?.place === Number(searched))) ? [slot - 1] : [])) : items;
  const load = async (i: number) => {
    if (i === current || busy || !read) return;
    if (!name(i)) return setFwUi({ dialog: { kind: "new", preset: i } }); // (an empty one: make a preset there?)
    if (edited && !(await ask({ title: "Discard Your Changes?", text: `Loading ${no(i)} “${name(i)}” loses the changes to the current sound: they aren't saved.`, yes: "Load Preset", key: "preset-load-unsaved" }))) return;
    setLoading(i);
    fwJob({ type: "loadPreset", preset: i });
  };
  const menuItems = (i: number) => [
    ...(folders && name(i)
      ? folders.flatMap((x, k) => (k === folderPlace(folders, i)?.folder ? [] : [{ label: `Move to “${x.name}”`, disabled: busy, onSelect: () => fwJob({ type: "placePreset", preset: i, folder: k, place: 0 }) }]))
      : []),
    {
      label: "Save Current Sound Here…",
      icon: <FloppyDiskIcon size={15} />,
      disabled: busy,
      onSelect: () => setFwUi({ dialog: { kind: "save", preset: i, name: name(i) ?? (current >= 0 ? (name(current) ?? "") : "") } }),
    },
    {
      label: "Rename…",
      icon: <PencilSimpleIcon size={15} />,
      disabled: busy || !name(i),
      hint: "An empty preset has no name",
      onSelect: () => setFwUi({ dialog: { kind: "rename", preset: i, name: name(i) ?? "" } }),
    },
    {
      label: "Export to File…",
      icon: <TrayArrowUpIcon size={15} />,
      disabled: busy || !name(i) || !!exportHint,
      hint: exportHint ?? "An empty preset has nothing to export",
      onSelect: () => void exportPreset(i, name(i) ?? `Preset ${i + 1}`),
    },
    {
      label: "Delete",
      icon: <TrashIcon size={15} />,
      disabled: busy || !name(i),
      hint: "Already empty",
      onSelect: async () => (await ask({ title: "Delete Preset?", text: `${no(i)} “${name(i)}” is deleted from the pedal. This can't be undone.`, yes: "Delete", danger: true, key: "preset-delete" })) && fwJob({ type: "deletePreset", preset: i }),
    },
  ];

  const row = (i: number, at: number) => {
    const active = i === current;
    const n = name(i);
    return (
      <li
        key={i}
        data-index={at}
        className={`preset-row ${active ? "preset-active" : ""} ${read && !n ? "preset-row-empty" : ""} ${drag?.from === at ? "preset-dragged" : ""} ${drag && drag.over === at && drag.from !== at ? "preset-drop" : ""}`}
        onContextMenu={(e) => {
          e.preventDefault();
          setMenu({ i, x: e.clientX, y: e.clientY });
        }}
      >
        <button
          ref={active ? currentRef : undefined}
          className="preset"
          aria-current={active || undefined}
          disabled={busy || !read}
          title={n ? undefined : "Empty: click to make a new preset here"}
          onClick={() => !reorder.consumeClick() && load(i)}
          {...(n ? reorder.handlers(at) : {})}
        >
          <span className="preset-label">{no(i)}</span>
          <span className={`preset-name ${n ? "" : "faint"}`}>{read ? n || "Empty" : "…"}</span>
          {active && edited && <span className="preset-modified" role="img" aria-label="Unsaved changes" title="Unsaved changes" />}
          {i === loading && !active && <CircleNotchIcon className="preset-loading" size={14} weight="bold" aria-label="Loading" />}
        </button>
        <button
          className="preset-more"
          title="More"
          aria-label={`More for ${no(i)}`}
          onClick={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            setMenu({ i, x: r.left, y: r.bottom + 4 });
          }}
        >
          <DotsThreeIcon size={18} weight="bold" />
        </button>
      </li>
    );
  };

  return (
    <aside className="presets">
      <div className="presets-head">
        <div className="presets-title-row">
          <h2 className="presets-title">Presets</h2>
        </div>
        <label className="preset-search">
          <MagnifyingGlassIcon size={15} />
          <input
            ref={search}
            placeholder="Search presets"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") setQuery("");
              if (e.key === "Enter" && found[0] != null) load(found[0]);
            }}
          />
        </label>
      </div>
      <ol className={`preset-items ${drag ? "preset-items-dragging" : ""}`} ref={list}>
        {folders && !query.trim()
          ? folders.map((x, k) => {
              const open = !closed.includes(x.name);
              return (
                <li key={k} className="preset-folder">
                  <div data-index={k * ROW} className={`preset-row preset-folder-head ${drag && drag.over === k * ROW ? "preset-drop" : ""}`}>
                    <button className="preset-folder-name" aria-expanded={open} onClick={() => toggle(x.name)}>
                      {open ? <CaretDownIcon size={12} /> : <CaretRightIcon size={12} />}
                      {open ? <FolderOpenIcon className="preset-folder-icon" size={16} weight="fill" /> : <FolderIcon className="preset-folder-icon" size={16} weight="fill" />}
                      <span>{x.name}</span>
                      <span className="faint">{x.places.filter(Boolean).length}</span>
                    </button>
                    {k > 0 && (
                      <button
                        className="preset-more"
                        title="More"
                        aria-label={`More for folder ${x.name}`}
                        onClick={(e) => {
                          const r = e.currentTarget.getBoundingClientRect();
                          setFolderMenu({ f: k, x: r.left, y: r.bottom + 4 });
                        }}
                      >
                        <DotsThreeIcon size={18} weight="bold" />
                      </button>
                    )}
                  </div>
                  {open && <ol>{x.places.map((slot, p) => (slot ? row(slot - 1, k * ROW + p + 1) : null))}</ol>}
                </li>
              );
            })
          : found.map((i) => row(i, i))}
        {folders && !query.trim() && folders.length < FOLDERS_MAX && (
          <li>
            <button className="preset preset-new" disabled={busy} onClick={() => setNaming({ folder: null, name: "" })}>
              <span className="preset-label">
                <FolderPlusIcon size={14} />
              </span>
              <span className="preset-name">New Folder</span>
            </button>
          </li>
        )}
        {!read ? (
          <li className="preset-none">Reading the presets…</li>
        ) : found.length === 0 && query.trim() ? (
          <li className="preset-none">No preset matches “{query.trim()}”</li>
        ) : null}
        {read && !query.trim() && (
          <li>
            <button
              className="preset preset-new"
              disabled={busy || free < 0}
              title={free < 0 ? `All ${presets.length} presets are used: delete one first` : "Make a new preset"}
              onClick={() => setFwUi({ dialog: { kind: "new", preset: free } })}
            >
              <span className="preset-label">
                <PlusIcon size={14} weight="bold" />
              </span>
              <span className="preset-name">New Preset</span>
            </button>
          </li>
        )}
      </ol>
      {/* importing and exporting presets: at the foot of the list, as with the stock firmware */}
      <div className="preset-tools">
        <button className="button button-small" disabled={busy || !!importHint} title={importHint ?? "Put presets from a file on the pedal"} onClick={() => void chooseImport()}>
          <TrayArrowDownIcon size={15} /> Import…
        </button>
        <button
          className="button button-small"
          disabled={busy || !!exportHint || !presets.some(Boolean)}
          title={exportHint ?? (presets.some(Boolean) ? "Save every preset to a file" : "No presets to export")}
          onClick={() => void exportAllPresets()}
        >
          <TrayArrowUpIcon size={15} /> Export All…
        </button>
      </div>
      {menu && <Menu x={menu.x} y={menu.y} items={menuItems(menu.i)} onClose={() => setMenu(null)} />}
      {folderMenu && folders?.[folderMenu.f] && (
        <Menu
          x={folderMenu.x}
          y={folderMenu.y}
          onClose={() => setFolderMenu(null)}
          items={[
            { label: "New Preset Here…", disabled: busy || free < 0, onSelect: () => setFwUi({ dialog: { kind: "new", preset: free, folder: folderMenu.f } }) },
            { label: "Rename…", disabled: busy, onSelect: () => setNaming({ folder: folderMenu.f, name: folders[folderMenu.f].name }) },
            { label: "Move Up", disabled: busy || folderMenu.f <= 1, onSelect: () => fwJob({ type: "folderMove", folder: folderMenu.f, to: folderMenu.f - 1 }) },
            { label: "Move Down", disabled: busy || folderMenu.f >= folders.length - 1, onSelect: () => fwJob({ type: "folderMove", folder: folderMenu.f, to: folderMenu.f + 1 }) },
            {
              label: "Delete",
              icon: <TrashIcon size={15} />,
              disabled: busy,
              onSelect: async () => {
                const k = folderMenu.f;
                if (await ask({ title: "Delete Folder?", text: `The presets in “${folders[k].name}” go to General. None is deleted.`, yes: "Delete", danger: true })) fwJob({ type: "folderDelete", folder: k });
              },
            },
          ]}
        />
      )}
      {naming && (
        <Modal title={naming.folder == null ? "New Folder" : "Rename Folder"} onClose={() => setNaming(null)}>
          <form
            className="form"
            onSubmit={(e) => {
              e.preventDefault();
              const n = naming.name.trim();
              if (!n) return;
              fwJob(naming.folder == null ? { type: "folderNew", name: n } : { type: "folderName", folder: naming.folder, name: n });
              setNaming(null);
            }}
          >
            <label className="field">
              Name
              <input autoFocus maxLength={23} value={naming.name} onChange={(e) => setNaming({ ...naming, name: e.target.value })} />
            </label>
            <footer>
              <button type="button" className="button" onClick={() => setNaming(null)}>
                Cancel
              </button>
              <button type="submit" className="button button-primary" disabled={!naming.name.trim()}>
                {naming.folder == null ? "Create" : "Rename"}
              </button>
            </footer>
          </form>
        </Modal>
      )}
    </aside>
  );
}

/** The import's preview: where each preset goes, which models it reuses or saves, what it replaces. */
export function FwPresetImport() {
  const path = useImport((s) => s.path);
  const plan = useImport((s) => s.plan);
  const mode = useImport((s) => s.mode);
  const loading = useImport((s) => s.loading);
  const error = useImport((s) => s.error);
  const confirm = useImport((s) => s.confirm);
  const presets = useFw((s) => s.presets);
  const busy = useFw((s) => s.busy != null);
  if (!path) return null;
  const replaced = plan?.presets.filter((p) => p.replaces) ?? [];
  const ok = !!plan && !plan.problem && !loading && !busy && (replaced.length === 0 || confirm);
  return (
    <Modal title="Import Presets" className="preset-import" onClose={closeImport}>
      <div className="form">
        <p className="faint">{plan?.file ?? path.split(/[\\/]/).pop()}</p>
        {plan?.single ? (
          <label className="field">
            Preset number
            <select value={mode.type === "at" ? mode.preset : ""} disabled={loading} onChange={(e) => setImportMode({ type: "at", preset: Number(e.target.value) })}>
              {Array.from({ length: presets.length }, (_, i) => (
                <option key={i} value={i}>
                  {label(i)} {presets[i] ?? "(empty)"}
                </option>
              ))}
            </select>
          </label>
        ) : plan ? (
          <fieldset className="preset-import-modes">
            <label>
              <input type="radio" checked={mode.type === "empty"} disabled={loading} onChange={() => setImportMode({ type: "empty" })} /> Into the empty preset numbers
            </label>
            <label>
              <input type="radio" checked={mode.type === "same"} disabled={loading} onChange={() => setImportMode({ type: "same" })} /> At the numbers they had
            </label>
          </fieldset>
        ) : null}
        {loading && <Message tone="dim">Checking the file and the pedal's slots…</Message>}
        {error && <Message tone="bad">{error}</Message>}
        {plan && !loading && <ImportList plan={plan} />}
        {plan?.problem && !loading && <Message tone="bad">{plan.problem} Nothing will be written.</Message>}
        {replaced.length > 0 && !loading && !plan?.problem && (
          <>
            <Message tone="bad">
              This replaces {replaced.length === 1 ? "a preset" : `${replaced.length} presets`} on the pedal:{" "}
              {replaced.map((p) => `${label(p.to - 1)} “${p.replaces}”`).join(", ")}. They can't be got back unless you exported them.
            </Message>
            <label className="preset-import-confirm">
              <input type="checkbox" checked={confirm} onChange={(e) => setImportConfirm(e.target.checked)} />
              <span>Replace {replaced.length === 1 ? "it" : "them"}.</span>
            </label>
          </>
        )}
        <footer>
          <button type="button" className="button" onClick={closeImport}>
            Cancel
          </button>
          <button type="button" className="button button-primary" disabled={!ok} onClick={runImport}>
            Import
          </button>
        </footer>
      </div>
    </Modal>
  );
}

function ImportList({ plan }: { plan: ImportPlan }) {
  const slot = (i: number | null) => {
    if (i == null) return null;
    const s = plan.slots[i];
    const what = s.kind === "nam" ? "NAM" : "IR";
    return (
      <span className={s.reuse ? "faint" : ""}>
        {what}: {s.name} — {s.reuse ? `already in slot ${s.slot}` : `saved to empty slot ${s.slot}`}
      </span>
    );
  };
  return (
    <ul className="preset-import-list">
      {plan.presets.map((p, i) => (
        <li key={i}>
          <span>
            {p.to ? <b>{label(p.to - 1)}</b> : <b>–</b>} {p.name}
            {p.from != null && <span className="faint"> (was {label(p.from - 1)})</span>}
            {p.replaces && <span className="preset-import-replaces"> replaces “{p.replaces}”</span>}
          </span>
          {slot(p.nam)}
          {slot(p.ir)}
          {slot(p.nam2 ?? null)}
          {slot(p.ir2 ?? null)}
          {p.notes.map((n, k) => (
            <span key={k} className="faint">
              {n}
            </span>
          ))}
        </li>
      ))}
    </ul>
  );
}

/** Save the current sound (Save As) or rename a preset. */
export function FwPresetDialog() {
  const dialog = useFwUi((s) => s.dialog);
  if (!dialog) return null;
  if (dialog.kind === "new") return <NewPresetDialog key={`new${dialog.preset}`} preset={dialog.preset} folder={dialog.folder} />;
  return <PresetDialog key={`${dialog.kind}${dialog.preset}`} dialog={dialog} />;
}

/** An empty preset clicked: make a new one there, as pressing it in the pedal's list does (build 138: `preset_new`);
 * before that build, only the current sound can be saved there. */
function NewPresetDialog({ preset, folder }: { preset: number; folder?: number }) {
  const folders = useFw((s) => s.folders);
  const connected = useFw((s) => s.connected);
  const build = buildOf(useFw((s) => s.version)) ?? 0;
  const f = useFwStatus();
  const edited = f.edited === "1";
  const current = (num(f, "preset") ?? 0) - 1;
  const presets = useFw((s) => s.presets);
  const [free, setFree] = useState(true);
  const can = build >= 138;
  const close = () => setFwUi({ dialog: null });
  const create = () => {
    if (!connected) return;
    fwJob({ type: "newPreset", preset, free });
    if (folder) fwJob({ type: "placePreset", preset, folder, place: 0 });
    close();
  };
  const saveHere = () => setFwUi({ dialog: { kind: "save", preset, folder, name: current >= 0 ? (presets[current] ?? "") : "" } });
  return (
    <Modal title={folder ? `New Preset in ${folders?.[folder]?.name ?? ""}` : `New Preset ${label(preset, folders)}`} onClose={close}>
      <form
        className="form"
        onSubmit={(e) => {
          e.preventDefault();
          if (can) create();
          else saveHere();
        }}
      >
        <p className="new-preset-text">{folder ? "Make a new preset in this folder" : `${label(preset, folders)} is empty. Make a new preset there`}, with every value at its default:</p>
        {can && (
          <fieldset className="preset-import-modes">
            <label>
              <input type="radio" checked={free} onChange={() => setFree(true)} /> Free chain: no blocks yet, add the ones you want
            </label>
            <label>
              <input type="radio" checked={!free} onChange={() => setFree(false)} /> Fixed chain: the eight blocks
            </label>
          </fieldset>
        )}
        {can && edited && <Message tone="warn">The changes to the current sound aren't saved. The new preset replaces it.</Message>}
        {!can && <Message tone="dim">Making a new preset from here needs Open Stomp build 138 or later. You can save the current sound there instead.</Message>}
        {!connected && <Message tone="dim">The pedal is not connected.</Message>}
        <footer>
          {can && (
            <button type="button" className="button button-quiet" onClick={saveHere}>
              Save Current Sound Here…
            </button>
          )}
          <button type="button" className="button" onClick={close}>
            Cancel
          </button>
          <button type="submit" className="button button-primary" disabled={!connected}>
            {can ? "Create Preset" : "Save Current Sound Here…"}
          </button>
        </footer>
      </form>
    </Modal>
  );
}

function PresetDialog({ dialog }: { dialog: Exclude<FwDialog, { kind: "new" }> }) {
  const presets = useFw((s) => s.presets);
  const folders = useFw((s) => s.folders);
  const connected = useFw((s) => s.connected);
  const current = (num(useFwStatus(), "preset") ?? 0) - 1;
  const [name, setName] = useState(dialog.name);
  const [preset, setPreset] = useState(dialog.preset);
  const close = () => setFwUi({ dialog: null });
  const save = dialog.kind === "save";
  const target = presets[preset] ?? null;
  const ok = connected && (save || name.trim() !== "");
  const submit = () => {
    if (!ok) return;
    if (save) {
      fwJob({ type: "savePreset", preset, name: name.trim() });
      if (dialog.kind === "save" && dialog.folder) fwJob({ type: "placePreset", preset, folder: dialog.folder, place: 0 });
    }
    else fwJob({ type: "renamePreset", preset, name: name.trim() });
    close();
  };
  return (
    <Modal title={save ? "Save Preset" : `Rename ${label(dialog.preset, folders)}`} onClose={close}>
      <form
        className="form"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <label className="field">
          Name
          <input autoFocus maxLength={PRESET_NAME_MAX} value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        {save && (
          <label className="field">
            Preset
            <select value={preset} onChange={(e) => setPreset(Number(e.target.value))}>
              {Array.from({ length: presets.length }, (_, i) => (
                <option key={i} value={i}>
                  {label(i, folders)} {presets[i] ?? "(empty)"}
                  {folders?.length ? ` · ${folders[folderPlace(folders, i)?.folder ?? 0].name}` : ""}
                </option>
              ))}
            </select>
          </label>
        )}
        {!isAscii(name) && <Message tone="bad">Only plain ASCII characters can be stored; others become “?”.</Message>}
        {save && name.trim() === "" && (
          <Message tone="dim">Without a name the pedal keeps the loaded preset's name (or the target's, else “Preset {preset + 1}”).</Message>
        )}
        {save && preset !== current && target && (
          <Message tone="warn">
            This overwrites {label(preset, folders)} “{target}”.
          </Message>
        )}
        {!connected && <Message tone="dim">The pedal is not connected.</Message>}
        <footer>
          <button type="button" className="button" onClick={close}>
            Cancel
          </button>
          <button type="submit" className="button button-primary" disabled={!ok}>
            {save ? "Save" : "Rename"}
          </button>
        </footer>
      </form>
    </Modal>
  );
}
