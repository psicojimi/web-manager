/** The Mac's Library: models and IRs (with TONE3000), effect modules, and copies of the pedal's data. */
import { CaretDownIcon, CaretRightIcon } from "@phosphor-icons/react";
import { Fragment, useEffect, useState } from "react";
import { ConfirmSheet } from "../components/Sheet";
import Sheet from "../components/Sheet";
import * as lib from "../desktop/library";
import type { Kind, Module, Pedal } from "../desktop/library";
import { invoke, listen } from "../desktop/tauri";
import BlockIcon from "../components/BlockIcon";
import { Pedal as Pedalboard } from "../components/Pedal";
import { kindOfNumber, type FxModuleInfo } from "../fw/fwFx";
import { instBlock, type InstId, type KindId } from "../fw/fwParams";
import { entrySlot, models } from "../fw/fwSlots";
import { useFwStore } from "../store/fwStore";

type Ask = { title: string; text: string; yes: string; go: () => void };
type Importing = { kind: Kind; slot: number; path: string; replaces: string | null };
type Tab = "models" | "effects" | "backups";
const TABS: [Tab, string][] = [
  ["effects", "Effects"],
  ["models", "Models & IRs"],
  ["backups", "Backups"],
];
const two = (i: number) => String(i + 1).padStart(2, "0");

function Segmented<T extends string>({ label, value, options, onPick }: { label: string; value: T; options: [T, string][]; onPick: (v: T) => void }) {
  return (
    <div className="segmented lib-tabs" role="tablist" aria-label={label}>
      {options.map(([id, text]) => (
        <button key={id} role="tab" aria-selected={value === id} onClick={() => onPick(id)}>
          {text}
        </button>
      ))}
    </div>
  );
}

/** A name to type, then one button. */
function NameSheet({ title, text, yes, from, onYes, onClose }: { title: string; text: string; yes: string; from: Promise<string> | string; onYes: (name: string) => void; onClose: () => void }) {
  const [name, setName] = useState(typeof from === "string" ? from : null);
  const [problem, setProblem] = useState("");
  useEffect(() => {
    if (typeof from !== "string") from.then(setName, (e) => setProblem(String(e)));
  }, []);
  return (
    <Sheet title={title} onClose={onClose}>
      <form
        className="lib-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (!name?.trim() || problem) return;
          onYes(name.trim());
          onClose();
        }}
      >
        <p className="sheet-text">{problem || text}</p>
        <input className="input" aria-label="Name" maxLength={31} value={name ?? ""} placeholder={name == null && !problem ? "Reading the file…" : "Name"} disabled={name == null} onChange={(e) => setName(e.target.value)} />
        <div className="sheet-actions">
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary" disabled={!name?.trim() || !!problem}>
            {yes}
          </button>
        </div>
      </form>
    </Sheet>
  );
}

interface Tone {
  title: string;
  creator: string;
  license: string;
  models: { id: string; name: string; size: string; url: string }[];
}

/** TONE3000: picked in the browser, downloaded, then shown in the import preview. */
function Tone3000({ kind, onClose }: { kind: Kind; onClose: () => void }) {
  const [tone, setTone] = useState<Tone | null>(null);
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [state, setState] = useState("Choose a tone in the browser window that opens…");
  useEffect(() => {
    let done = false;
    invoke<Tone>("t3k_pick", { kind }).then(
      (t) => {
        done = true;
        setTone(t);
        setChosen(new Set(t.models.map((m) => m.id)));
        setState("");
      },
      (e) => setState(String(e)),
    );
    return () => void (done || invoke("t3k_cancel"));
  }, []);
  const bring = async () => {
    setState("Downloading…");
    try {
      const folder = await invoke<string>("t3k_download", { kind, title: tone!.title, models: tone!.models.filter((m) => chosen.has(m.id)) });
      await lib.job({ type: "previewPacks", paths: [folder] });
      onClose();
    } catch (e) {
      setState(String(e));
    }
  };
  return (
    <Sheet title="TONE3000" onClose={onClose}>
      {tone && (
        <>
          <p className="sheet-text">
            {tone.title} by {tone.creator} ({tone.license})
          </p>
          <div className="lib-list">
            {tone.models.map((m) => (
              <label key={m.id} className="lib-row">
                <input type="checkbox" checked={chosen.has(m.id)} onChange={() => setChosen((c) => new Set(c.has(m.id) ? [...c].filter((x) => x !== m.id) : [...c, m.id]))} />
                <span className="lib-name">{m.name}</span>
                <small>{m.size}</small>
              </label>
            ))}
          </div>
        </>
      )}
      <p className="sheet-text" role="status">
        {state}
      </p>
      <div className="sheet-actions">
        <button className="btn" onClick={onClose}>
          Cancel
        </button>
        {tone && (
          <button className="btn btn-primary" disabled={!chosen.size || state === "Downloading…"} onClick={() => void bring()}>
            Download
          </button>
        )}
      </div>
    </Sheet>
  );
}

/** What importing the picked files would do: the one question before it. */
function PackPreview({ p }: { p: Pedal }) {
  const pv = p.packPreview;
  if (!pv) return null;
  const saves = pv.items.filter((i) => i.action === "save").length;
  const close = () => void lib.job({ type: "closePreview" });
  const does = { save: "into", skip: "already in", dup: "repeated", full: "no free slot" };
  return (
    <Sheet title="Import" onClose={close}>
      <div className="lib-list">
        {pv.items.map((i, n) => (
          <div key={n} className="lib-row">
            <span className="lib-name">{i.display}</span>
            <small>
              {i.kind.toUpperCase()} · {does[i.action]}
              {i.slot != null && ` ${two(i.slot)}`}
            </small>
          </div>
        ))}
      </div>
      {pv.notes.map((n) => (
        <p key={n} className="sheet-text">
          {n}
        </p>
      ))}
      <div className="sheet-actions">
        <button className="btn" onClick={close}>
          Cancel
        </button>
        <button className="btn btn-primary" disabled={!saves || p.busy != null} onClick={() => void lib.job({ type: "bulkImport", paths: pv.paths, renames: pv.renames })}>
          Import {saves}
        </button>
      </div>
    </Sheet>
  );
}

function Models({ p, ask }: { p: Pedal; ask: (a: Ask) => void }) {
  const [kind, setKind] = useState<Kind>("nam");
  const [query, setQuery] = useState("");
  const [importing, setImporting] = useState<Importing | null>(null);
  const [renaming, setRenaming] = useState<{ slot: number; name: string } | null>(null);
  const [t3k, setT3k] = useState(false);
  const [menu, setMenu] = useState<number | null>(null);
  const busy = p.busy != null || !p.connected || !!p.slotsStale;
  useEffect(() => {
    if (p.connected) void lib.job({ type: "slots" });
  }, [p.connected]);
  const slots = kind === "nam" ? p.namSlots : p.irSlots;
  const what = kind === "nam" ? "model" : "IR";
  const q = query.trim().toLowerCase();
  const files = kind === "nam" ? ["nam"] : ["wav"];
  const importInto = async (slot: number) => {
    const [path] = await lib.pick(files);
    if (path) setImporting({ kind, slot, path, replaces: slots[slot] });
  };
  const usb = p.transport === "usb";
  const [unfolded, setUnfolded] = useState<Set<string>>(new Set());
  const fold = (k: string) => setUnfolded((o) => new Set(o.has(k) ? [...o].filter((x) => x !== k) : [...o, k]));
  const hit = (name: string | null) => !q || !!name?.toLowerCase().includes(q);
  const row = (i: number, label?: string) => {
    const name = slots[i];
    return (
      <div key={i} className={`lib-row ${label != null ? "lib-variant" : ""}`}>
        <b>{two(i)}</b>
        <span className="lib-name" title={name ?? undefined}>
          {label ?? name ?? "Empty"}
        </span>
        {name ? (
          <button className="icon-btn" aria-label={`Actions for ${name}`} aria-haspopup="dialog" onClick={() => setMenu(i)}>
            …
          </button>
        ) : (
          <button className="btn btn-quiet" disabled={busy} onClick={() => void importInto(i)}>
            Import…
          </button>
        )}
      </div>
    );
  };
  /** A model with its variants, or the empty slots: folded until asked for, or while searching. */
  const group = (key: string, title: string, count: string, rows: () => React.ReactNode) => {
    const shown = !!q || unfolded.has(key);
    return (
      <Fragment key={key}>
        <button className="lib-row lib-group" aria-expanded={shown} onClick={() => fold(key)}>
          {shown ? <CaretDownIcon size={14} weight="bold" /> : <CaretRightIcon size={14} weight="bold" />}
          <span className="lib-name">{title}</span>
          <small>{count}</small>
        </button>
        {shown && rows()}
      </Fragment>
    );
  };
  const empty = slots.flatMap((s, i) => (s ? [] : [i]));
  const slotOf = (entry: number) => entrySlot(entry, slots.length)!;
  return (
    <>
      <div className="lib-bar">
        <Segmented
          label="Kind"
          value={kind}
          options={[
            ["nam", "NAM"],
            ["ir", "IR"],
          ]}
          onPick={setKind}
        />
        <input className="input lib-search" type="search" aria-label="Search" placeholder="Search" value={query} onChange={(e) => setQuery(e.target.value)} />
      </div>
      <div className="lib-bar">
        <button className="btn btn-primary" disabled={busy} onClick={() => void lib.pick(["zip", "nam", "wav"], true).then((paths) => void (paths.length && lib.job({ type: "previewPacks", paths })))}>
          Import files…
        </button>
        <button className="btn" disabled={busy} onClick={() => void lib.pick([], true, true).then((paths) => void (paths.length && lib.job({ type: "previewPacks", paths })))}>
          Import folder…
        </button>
        <button className="btn" disabled={busy} onClick={() => setT3k(true)}>
          TONE3000…
        </button>
        <button className="btn" disabled={busy} title="Plays it without saving it: gone after a power cycle" onClick={() => void lib.pick(files).then(([path]) => void (path && lib.job({ type: "import", kind, slot: null, path, name: null })))}>
          Try a file…
        </button>
        {kind === "nam" && p.namLight.some((l, i) => l === false && slots[i]) && (
          <button className="btn" disabled={busy || !usb} onClick={() => void lib.job({ type: "makeLightAll" })}>
            Make all fitted filters
          </button>
        )}
      </div>
      <p className="setting-hint">Drop .nam, .wav, .zip or folders on the window to import them.</p>
      <div className="lib-list">
        {slots.length === 0 && <p className="empty">The pedal hasn't sent its list yet.</p>}
        {models(slots).map((m) => {
          if (m.variants.length === 1) {
            const i = slotOf(m.variants[0].entry);
            return hit(slots[i]) ? row(i) : null;
          }
          const mine = m.variants.filter((v) => hit(v.name));
          return mine.length ? group(`${kind}|${m.name}`, m.name, `${mine.length} variants`, () => mine.map((v) => row(slotOf(v.entry), v.variant))) : null;
        })}
        {!q && empty.length > 0 && group(`${kind} empty`, "Empty slots", String(empty.length), () => empty.map((i) => row(i)))}
      </div>
      {menu != null && slots[menu] && (
        <Sheet title={slots[menu]!} center onClose={() => setMenu(null)}>
          <div className="lib-menu">
            {kind === "nam" && p.namLight[menu] === false && (
              <button className="btn" disabled={busy || !usb} onClick={() => (setMenu(null), void lib.job({ type: "makeLight", slot: menu }))}>
                Make fitted filter
              </button>
            )}
            <button className="btn" disabled={busy || lib.buildOf(p.version) < 139} onClick={() => (setMenu(null), setRenaming({ slot: menu, name: slots[menu]! }))}>
              Rename
            </button>
            <button className="btn" disabled={busy} onClick={() => (setMenu(null), void importInto(menu))}>
              Replace…
            </button>
            <button
              className="btn btn-danger"
              disabled={busy}
              onClick={() => (setMenu(null), ask({ title: `Delete ${slots[menu]}?`, text: `Presets that use this ${what} load nothing in its place.`, yes: "Delete", go: () => void lib.job({ type: "delete", kind, slot: menu }) }))}
            >
              Delete
            </button>
          </div>
        </Sheet>
      )}
      {importing && (
        <NameSheet
          title={importing.replaces ? `Replace slot ${two(importing.slot)}` : `Import into slot ${two(importing.slot)}`}
          text={importing.replaces ? `It replaces ${importing.replaces}: presets that use this slot play the new one.` : lib.fileName(importing.path)}
          yes={importing.replaces ? "Replace" : "Import"}
          from={invoke<string>("fw_import_name", { kind: importing.kind, path: importing.path })}
          onYes={(name) => void lib.job({ type: "import", kind: importing.kind, slot: importing.slot, path: importing.path, name })}
          onClose={() => setImporting(null)}
        />
      )}
      {renaming && (
        <NameSheet title="Rename" text={`Slot ${two(renaming.slot)}`} yes="Rename" from={renaming.name} onYes={(name) => void lib.job({ type: "renameSlot", kind, slot: renaming.slot, name })} onClose={() => setRenaming(null)} />
      )}
      {t3k && <Tone3000 kind={kind} onClose={() => setT3k(false)} />}
    </>
  );
}

interface Offered {
  id: string;
  name: string;
  author?: string;
  description?: string;
  /** The pedal's number for the block it goes in (`kind=`). */
  block: number;
  offer: "install" | "update" | "installed" | "needsFirmware";
}

/** Ask before modules are sent: what each file is, or why it can't go. */
export async function askInstall(paths: string[], ask: (a: Ask) => void) {
  const read = await Promise.all(
    paths.map((path) =>
      invoke<{ name: string; version: number; blocked: string | null }>("fw_fx_inspect", { path }).then(
        (f) => ({ path, ok: !f.blocked, line: f.blocked ? `${f.name}: ${f.blocked}` : `${f.name}, version ${f.version}` }),
        (e) => ({ path, ok: false, line: `${lib.fileName(path)}: ${e}` }),
      ),
    ),
  );
  const good = read.filter((r) => r.ok).map((r) => r.path);
  ask({
    title: good.length ? `Install ${good.length === 1 ? "this effect" : `${good.length} effects`}?` : "Nothing to install",
    text: read.map((r) => r.line).join(". "),
    yes: good.length ? "Install" : "Close",
    go: () => {
      if (good.length === 1) void lib.job({ type: "fxInstall", path: good[0] });
      else if (good.length) void lib.job({ type: "fxInstallMany", paths: good });
    },
  });
}

/** One effect in the Library: on the pedal (`m`) or in the online library (`e`). */
interface Effect {
  key: string;
  name: string;
  /** null: a kind this app doesn't know. */
  kind: KindId | null;
  info: FxModuleInfo | null;
  state: string;
  m?: Module;
  e?: Offered;
}

const typeName = (kind: KindId | null) => (kind ? instBlock(kind as InstId).name : "Other");
const typeModule = (kind: KindId | null) => (kind ? instBlock(kind as InstId).module : undefined);

/** The type's colour, always beside its name. */
function TypeTag({ kind }: { kind: KindId | null }) {
  return (
    <small className="fx-type" data-module={typeModule(kind)}>
      <i aria-hidden="true" />
      {typeName(kind)}
    </small>
  );
}

function EffectPedal({ x }: { x: Effect }) {
  const icon = x.kind ? <BlockIcon module={instBlock(x.kind as InstId).module} /> : null;
  return (
    <span className="fx-pedal" data-module={typeModule(x.kind)}>
      {x.kind ? <Pedalboard kind={x.kind} name={x.name} module={x.info} fallback={icon} /> : icon}
    </span>
  );
}

function Effects({ p, ask }: { p: Pedal; ask: (a: Ask) => void }) {
  const [view, setView] = useState<"pedal" | "online">("pedal");
  const [query, setQuery] = useState("");
  const [only, setOnly] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [online, setOnline] = useState<{ effects: Offered[]; error: string | null } | null>(null);
  const [error, setError] = useState("");
  const infos = useFwStore((s) => s.fxModules);
  const usb = p.transport === "usb";
  const busy = p.busy != null || !usb;
  const q = query.trim().toLowerCase();
  const installed = JSON.stringify(p.modules?.map((m) => [m.id, m.ver]));
  useEffect(() => {
    if (view === "online") void invoke<{ effects: Offered[]; error: string | null }>("fx_library", { refresh: false, channel: null }).then(setOnline, (e) => setError(String(e)));
  }, [view, installed]);
  const fetch = async (e: Offered) => {
    setError("");
    try {
      const got = await invoke<{ path: string }>("fx_library_fetch", { id: e.id });
      await askInstall([got.path], ask);
    } catch (x) {
      setError(`${e.name}: ${x}`);
    }
  };
  const [selected, setSelected] = useState<Set<string> | null>(null);
  const [checking, setChecking] = useState(false);
  useEffect(() => setSelected(null), [view]);
  /** One question for all of them, saying which and which presets use them. */
  const remove = async (mods: Module[]) => {
    setChecking(true);
    const installed = mods.filter((m) => m.where === "installed");
    let usage = "";
    if (installed.length) {
      try {
        const uses = await invoke<[number, string[]][]>("fw_fx_uses", { nums: installed.map((m) => m.num) });
        const used = uses.filter(([, presets]) => presets.length).map(([num, presets]) => `${installed.find((m) => m.num === num)?.name} is used by ${presets.join(", ")}`);
        usage = used.length ? `${used.join(". ")}.` : "No saved preset uses them.";
      } catch (e) {
        usage = `Which presets use them couldn't be checked (${e}).`;
      }
    }
    if (mods.length > installed.length) usage += " Built-in ones aren't checked, and can be installed again.";
    setChecking(false);
    ask({
      title: mods.length === 1 ? `Delete ${mods[0].name}?` : `Delete ${mods.length} effects?`,
      text: `${mods.length > 1 ? `${mods.map((m) => m.name).join(", ")}. ` : ""}${usage} A preset that uses a deleted effect plays that block without it until it's installed again.`,
      yes: "Delete",
      go: () => {
        setSelected(null);
        void lib.job(mods.length === 1 ? { type: "fxDelete", num: mods[0].num } : { type: "fxDeleteMany", nums: mods.map((m) => m.num) });
      },
    });
  };
  const installMany = async (list: Offered[]) => {
    setError("");
    setChecking(true);
    const paths: string[] = [];
    const failed: string[] = [];
    for (const e of list) {
      try {
        paths.push((await invoke<{ path: string }>("fx_library_fetch", { id: e.id })).path);
      } catch (x) {
        failed.push(`${e.name}: ${x}`);
      }
    }
    setChecking(false);
    if (failed.length) setError(`Not downloaded: ${failed.join(". ")}`);
    if (paths.length) {
      setSelected(null);
      await askInstall(paths, ask);
    }
  };
  const all: Effect[] =
    view === "pedal"
      ? (p.modules ?? [])
          .filter((m) => m.where !== "replaced")
          .map((m) => {
            const info = infos.find((f) => f.num === m.num && f.name === m.name) ?? infos.find((f) => f.num === m.num) ?? null;
            return { key: `${m.num}|${m.where}`, name: m.name, kind: kindOfNumber(info?.kindNum), info, m, state: m.where === "installed" ? `installed · v${m.ver}` : m.where === "hidden" ? "removed" : "built in" };
          })
      : (online?.effects ?? []).map((e) => ({
          key: e.id,
          name: e.name,
          kind: kindOfNumber(e.block),
          info: null,
          e,
          state: e.offer === "installed" ? "installed" : e.offer === "update" ? "update available" : e.offer === "needsFirmware" ? "needs newer firmware" : "not installed",
        }));
  const found = all.filter((x) => !q || [x.name, x.info?.about, x.info?.tags, x.info?.author, x.e?.description, x.e?.author, typeName(x.kind)].some((t) => t?.toLowerCase().includes(q)));
  const types = [...new Set(all.map((x) => typeName(x.kind)))];
  const chosen = only && types.includes(only) ? only : null;
  const shown = found.filter((x) => !chosen || typeName(x.kind) === chosen);
  const detail = all.find((x) => x.key === open);
  const canDelete = (x: Effect) => !!x.m && x.m.where !== "hidden" && !!x.m.id;
  const canInstall = (x: Effect) => x.e?.offer === "install" || x.e?.offer === "update";
  const selectable = view === "pedal" ? canDelete : canInstall;
  const marked = all.filter((x) => selected?.has(x.key) && selectable(x));
  const press = (x: Effect) => {
    if (!selected) setOpen(x.key);
    else if (selectable(x)) setSelected(new Set(selected.has(x.key) ? [...selected].filter((k) => k !== x.key) : [...selected, x.key]));
  };

  return (
    <>
      <div className="lib-bar">
        <Segmented
          label="Effects"
          value={view}
          options={[
            ["pedal", "On the pedal"],
            ["online", "Online library"],
          ]}
          onPick={setView}
        />
        <input className="input lib-search" type="search" aria-label="Search effects" placeholder="Search effects" value={query} onChange={(e) => setQuery(e.target.value)} />
        <button className="btn btn-primary" disabled={busy} onClick={() => void lib.pick(["osfx"], true).then((paths) => void (paths.length && askInstall(paths, ask)))}>
          Install file…
        </button>
        <button className="btn" disabled={busy && !selected} onClick={() => setSelected(selected ? null : new Set())}>
          {selected ? "Cancel selection" : "Select"}
        </button>
        {selected && view === "pedal" && (
          <button className="btn btn-danger" disabled={busy || checking || !marked.length} onClick={() => void remove(marked.map((x) => x.m!))}>
            {checking ? "Checking presets…" : `Delete ${marked.length}`}
          </button>
        )}
        {selected && view === "online" && (
          <button className="btn btn-primary" disabled={busy || checking || !marked.length} onClick={() => void installMany(marked.map((x) => x.e!))}>
            {checking ? "Downloading…" : `Install ${marked.length}`}
          </button>
        )}
      </div>
      <div className="fx-filters" role="radiogroup" aria-label="Block type">
        <button role="radio" aria-checked={!chosen} onClick={() => setOnly(null)}>
          All <span>{found.length}</span>
        </button>
        {types.map((t) => {
          const kind = all.find((x) => typeName(x.kind) === t)!.kind;
          return (
            <button key={t} role="radio" aria-checked={chosen === t} data-module={typeModule(kind)} onClick={() => setOnly(chosen === t ? null : t)}>
              <i aria-hidden="true" />
              {t} <span>{found.filter((x) => typeName(x.kind) === t).length}</span>
            </button>
          );
        })}
      </div>
      <p className="setting-hint">{usb ? "Drop .osfx files on the window to install them." : "Installing and deleting effects needs the USB cable."}</p>
      {(error || (view === "online" && online?.error)) && <p className="setting-hint">{error || online?.error}</p>}
      <div className="fx-grid">
        {shown.map((x) => (
          <button
            key={x.key}
            className={`fx-card ${x.m?.where === "hidden" ? "fx-removed" : ""}`}
            aria-pressed={selected ? selected.has(x.key) : undefined}
            disabled={!!selected && !selectable(x)}
            onClick={() => press(x)}
          >
            <EffectPedal x={x} />
            <span className="fx-name">{x.name}</span>
            <TypeTag kind={x.kind} />
            {(x.info?.about || x.e?.description) && <small className="fx-about">{x.info?.about || x.e?.description}</small>}
            {x.state !== "built in" && <small>{x.state}</small>}
          </button>
        ))}
      </div>
      {view === "pedal" && p.modules == null && <p className="empty">The pedal hasn't sent its effects (they need Open Stomp build 77 or later).</p>}
      {detail && (
        <Sheet title={detail.name} center onClose={() => setOpen(null)}>
          <div className="fx-detail">
            <EffectPedal x={detail} />
            <div>
              <TypeTag kind={detail.kind} />
              <p className="setting-hint">{[detail.state, (detail.info?.author ?? detail.e?.author) && `by ${detail.info?.author ?? detail.e?.author}`].filter(Boolean).join(" · ")}</p>
              {(detail.info?.about || detail.e?.description) && <p className="sheet-text">{detail.info?.about || detail.e?.description}</p>}
              {!!detail.info?.knobs.some((k) => k.name) && (
                <p className="setting-hint">
                  Controls:{" "}
                  {detail.info.knobs
                    .map((k) => k.name)
                    .filter(Boolean)
                    .join(", ")}
                </p>
              )}
            </div>
          </div>
          <div className="sheet-actions">
            <button className="btn" onClick={() => setOpen(null)}>
              Close
            </button>
            {detail.m?.where === "hidden" && (
              <button className="btn btn-primary" disabled={busy} onClick={() => (setOpen(null), void lib.job({ type: "fxRestore", num: detail.m!.num }))}>
                Install
              </button>
            )}
            {detail.m && detail.m.where !== "hidden" && (
              <button className="btn" disabled={busy || checking || !detail.m.id} onClick={() => (setOpen(null), void remove([detail.m!]))}>
                Delete
              </button>
            )}
            {(detail.e?.offer === "install" || detail.e?.offer === "update") && (
              <button className="btn btn-primary" disabled={busy} onClick={() => (setOpen(null), void fetch(detail.e!))}>
                {detail.e.offer === "update" ? "Update" : "Install"}
              </button>
            )}
          </div>
        </Sheet>
      )}
    </>
  );
}

interface Backup {
  id: string;
  file: string;
  path: string;
  valid: boolean;
  problem: string | null;
  meta: { created: string; model: string | null; summary: { presets: unknown[]; nam: unknown[]; ir: unknown[] } } | null;
}

const holds = (m: NonNullable<Backup["meta"]>) => `${m.summary.presets.length} presets · ${m.summary.nam.length} NAM · ${m.summary.ir.length} IR`;
const when = (s: string) => (Number.isNaN(Date.parse(s)) ? s : new Date(s).toLocaleString());

function Backups({ p, ask }: { p: Pedal; ask: (a: Ask) => void }) {
  const [list, setList] = useState<Backup[]>([]);
  const [error, setError] = useState("");
  const save = lib.dataBlocked(p, 66);
  const put = lib.dataBlocked(p, 67);
  const busy = p.busy != null || p.restartNeeded;
  // (again when a job ends: a new backup)
  useEffect(() => {
    if (p.busy == null) void invoke<Backup[]>("fw_data_list").then(setList, (e) => setError(String(e)));
  }, [p.busy == null]);
  const restore = async (path: string) => {
    setError("");
    try {
      const c = await invoke<{ file: string; meta: NonNullable<Backup["meta"]>; sameUnit: boolean | null; sameModel: boolean | null; blocked: string | null }>("fw_data_check", { path });
      if (c.blocked) return setError(c.blocked);
      const other = c.sameModel === false ? "IT IS FROM A DIFFERENT PEDAL MODEL. " : c.sameUnit === false ? "It was made on another pedal. " : c.sameUnit == null ? "The pedal can't say whether this backup is its own. " : "";
      ask({
        title: "Put this backup back?",
        text: `${other}All of the pedal's NAM and IR slots, presets and settings are replaced with ${when(c.meta.created)} (${holds(c.meta)}). Then switch the pedal off and on.`,
        yes: "Restore",
        go: () => void lib.job({ type: "dataRestore", path, allowOther: other !== "" }),
      });
    } catch (e) {
      setError(String(e));
    }
  };
  return (
    <>
      <div className="lib-bar">
        <button className="btn btn-primary" disabled={!!save || busy} onClick={() => void lib.job({ type: "dataBackup" })}>
          Back up everything
        </button>
        <button className="btn" disabled={!!put || busy} onClick={() => void lib.pick(["osdata"]).then(([path]) => void (path && restore(path)))}>
          Restore from file…
        </button>
        <button className="btn btn-quiet" onClick={() => void invoke("fw_data_open_folder")}>
          Open folder
        </button>
      </div>
      {(save || error) && <p className="setting-hint">{error || save}</p>}
      <div className="lib-list">
        {list.length === 0 && <p className="empty">No backups yet.</p>}
        {list.map((d) => (
          <div key={d.id} className="lib-row">
            <span className="lib-name">
              {d.meta ? when(d.meta.created) : d.file}
              <small>{d.meta ? holds(d.meta) : d.problem}</small>
            </span>
            {d.valid && (
              <button className="btn" disabled={!!put || busy} onClick={() => void restore(d.path)}>
                Restore…
              </button>
            )}
            <button className="btn btn-quiet" onClick={() => void invoke("fw_data_reveal", { id: d.id })}>
              Show in Finder
            </button>
          </div>
        ))}
      </div>
    </>
  );
}

export function LibraryView() {
  const p = lib.usePedal();
  const [tab, setTab] = useState<Tab>("effects");
  const [asked, setAsked] = useState<Ask | null>(null);
  // files dropped on the window: the same as choosing them
  useEffect(() => {
    const off = listen("tauri://drag-drop", (payload) => {
      const { effects, models } = lib.sortDrop((payload as { paths: string[] }).paths);
      if (effects.length) {
        setTab("effects");
        void askInstall(effects, setAsked);
      } else if (models.length) {
        setTab("models");
        void lib.job({ type: "previewPacks", paths: models });
      }
    });
    return () => void off.then((stop) => stop());
  }, []);
  return (
    <section className="panel library" aria-label="Library">
      <Segmented label="Library" value={tab} options={TABS} onPick={setTab} />
      {p.restartNeeded && (
        <div className="banner" role="alert">
          Switch the pedal off and on now: until then it doesn't save its settings.
        </div>
      )}
      {(p.busy || p.message) && (
        <div className="lib-activity" role="status">
          <span className={p.message?.error && !p.busy ? "lib-error" : ""}>{p.busy ? `${p.busy}…` : p.message?.text}</span>
          {p.busy && p.progress && <progress value={p.progress[0]} max={p.progress[1] || 1} />}
          {p.busy && p.cancellable && (
            <button className="btn" onClick={() => void lib.cancelJob()}>
              Stop
            </button>
          )}
          {!p.busy && (
            <button className="btn btn-quiet" onClick={() => void lib.job({ type: "clearMessage" })}>
              Dismiss
            </button>
          )}
        </div>
      )}
      {tab === "models" ? <Models p={p} ask={setAsked} /> : tab === "effects" ? <Effects p={p} ask={setAsked} /> : <Backups p={p} ask={setAsked} />}
      <PackPreview p={p} />
      {asked && <ConfirmSheet title={asked.title} text={asked.text} yes={asked.yes} onYes={asked.go} onClose={() => setAsked(null)} />}
    </section>
  );
}
