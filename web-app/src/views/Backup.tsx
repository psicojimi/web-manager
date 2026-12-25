import { DownloadSimpleIcon, FolderOpenIcon, UploadSimpleIcon } from "@phosphor-icons/react";
import { useRef, useState } from "react";
import Sheet from "../components/Sheet";
import { placeModels, type Heads, type PresetPack } from "../fw/presetFile";
import { Cancelled, importPresets, keptBackups, noRoom, openFile, planImport, readHeads, readPresets, saveFile, type ImportResult, type Job, type Placed } from "../store/backup";
import { presetTitle, useFwStore } from "../store/fwStore";
import { slotText } from "./Presets";

const says = (err: unknown) => (err instanceof Error ? err.message : String(err));
const count = (n: number) => `${n} ${n === 1 ? "preset" : "presets"}`;
const day = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "Unknown date" : d.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
};

type Step =
  | { at: "menu"; error?: string }
  | { at: "working"; title: string; done: number; label: string }
  | { at: "ready"; pack: PresetPack }
  | { at: "choose"; pack: PresetPack; heads: Heads; list: Placed[]; off: Set<number> }
  | { at: "result"; result: ImportResult };

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
const contents = (images: PresetPack["images"]) => {
  const files = [...(images?.keys() ?? [])];
  const nam = files.filter((f) => /^(slots\/)?nam/.test(f)).length;
  return [nam && plural(nam, "NAM model"), files.length - nam && plural(files.length - nam, "IR")].filter(Boolean).join(" and ");
};

/** On the cable, or looking around: over Bluetooth there are no copies. */
export function useBackups(): boolean {
  const connected = useFwStore((s) => s.connected);
  const usb = useFwStore((s) => s.transportKind === "webserial");
  const [kept] = useState(() => keptBackups().length > 0);
  return connected ? usb : kept;
}

/** Copies of the presets. `only`: a copy of that preset, right away. */
export function BackupSheet({ only, onClose }: { only?: number; onClose: () => void }) {
  const presets = useFwStore((s) => s.presets);
  const connected = useFwStore((s) => s.connected);
  const [step, setStep] = useState<Step>({ at: "menu" });
  const [kept] = useState(keptBackups);
  const stop = useRef(false);
  const input = useRef<HTMLInputElement>(null);
  const numbers = only != null ? [only] : presets.flatMap((n, i) => (n ? [i + 1] : []));

  const run = async (title: string, work: (job: Job) => Promise<Step>) => {
    stop.current = false;
    setStep({ at: "working", title, done: 0, label: "" });
    try {
      setStep(await work({ progress: (done, label) => setStep({ at: "working", title, done, label }), cancelled: () => stop.current }));
    } catch (err) {
      setStep({ at: "menu", error: err instanceof Cancelled ? undefined : says(err) });
    }
  };

  const copy = () => run("Reading the presets", async (job) => ({ at: "ready", pack: await readPresets(numbers, job) }));

  const choose = (open: () => PresetPack | Promise<PresetPack>) =>
    run("Reading the pedal's slots", async () => {
      const pack = await open();
      return { at: "choose", pack, heads: await readHeads(pack), list: planImport(pack.presets), off: new Set() };
    });

  const open = (file: File) =>
    choose(async () => {
      try {
        return await openFile(file);
      } catch (err) {
        throw new Error(`That file can't be opened. ${says(err)}`);
      }
    });

  if (step.at === "working")
    return (
      <Sheet title={step.title} onClose={() => (stop.current = true)}>
        <div className="job">
          <progress max={1} value={step.done} aria-label={step.title} />
          <p className="sheet-text">{step.label || "Starting…"}</p>
          <p className="setting-hint">Keep this page open and the cable connected.</p>
        </div>
        <div className="sheet-actions">
          <button className="btn" onClick={() => (stop.current = true)}>
            Stop
          </button>
        </div>
      </Sheet>
    );

  if (step.at === "ready")
    return (
      <Sheet title={`${count(step.pack.presets.length)} copied`} onClose={onClose}>
        <p className="sheet-text">
          {contents(step.pack.images) ? `With ${contents(step.pack.images)}. If you share the file, check that their licences allow it.` : "Without NAM models or IRs."}
        </p>
        {step.pack.presets.flatMap((p) =>
          (p.notes ?? []).map((n) => (
            <p key={`${p.number}${n}`} className="notice">
              {p.number} · {presetTitle(p.name)}: {n}
            </p>
          ))
        )}
        <div className="sheet-actions">
          <button className="btn btn-primary" onClick={() => void saveFile(step.pack)}>
            <DownloadSimpleIcon size={18} /> Save file
          </button>
        </div>
      </Sheet>
    );

  if (step.at === "choose") {
    const { pack, heads, list, off } = step;
    const chosen = list.filter((p, i) => p.to != null && !off.has(i));
    const out = list.filter((p) => p.to == null).length;
    const { models, left } = placeModels(chosen.map((p) => p.from), pack.images ?? new Map(), heads);
    const there = [...models.values()].filter((m) => m.there).length;
    const toggle = (i: number) => {
      const next = new Set(off);
      if (!next.delete(i)) next.add(i);
      setStep({ ...step, off: next });
    };
    return (
      <Sheet title="Import presets" onClose={onClose}>
        <p className="sheet-text">They go into empty slots. Nothing on the pedal is replaced.</p>
        {list.length > 1 && (
          <button className="btn btn-quiet pick-all" onClick={() => setStep({ ...step, off: chosen.length ? new Set(list.keys()) : new Set() })}>
            {chosen.length ? "Select none" : "Select all"}
          </button>
        )}
        <ul className="pick-list">
          {list.map(({ from, to }, i) => (
            <li key={i}>
              <label>
                <input type="checkbox" checked={to != null && !off.has(i)} disabled={to == null} onChange={() => toggle(i)} />
                <span>{presetTitle(from.name)}</span>
                <small>{to == null ? "No room" : `Slot ${slotText(to)}`}</small>
              </label>
            </li>
          ))}
        </ul>
        {models.size > 0 && (
          <p className="setting-hint">
            Models and IRs: {models.size - there} to save in empty slots, {there} already on the pedal.
          </p>
        )}
        {left.length > 0 && <p className="notice">{noRoom(left)}</p>}
        {out > 0 && <p className="notice">There are no empty slots for {count(out)}. Delete some on the pedal first.</p>}
        <div className="sheet-actions">
          <button className="btn" onClick={() => setStep({ at: "menu" })}>
            Back
          </button>
          <button
            className="btn btn-primary"
            disabled={!connected || !chosen.length || left.length > 0}
            onClick={() => void run("Importing", async (job) => ({ at: "result", result: await importPresets(pack, chosen, heads, job) }))}
          >
            Import {chosen.length}
          </button>
        </div>
      </Sheet>
    );
  }

  if (step.at === "result")
    return (
      <Sheet title={`${count(step.result.done)} imported`} onClose={onClose}>
        {step.result.notes.map((n, i) => (
          <p key={i} className="notice">
            {n}
          </p>
        ))}
        <div className="sheet-actions">
          <button className="btn btn-primary" onClick={onClose}>
            Done
          </button>
        </div>
      </Sheet>
    );

  return (
    <Sheet title={only != null ? `Export ${slotText(only)}` : "Backups"} onClose={onClose}>
      {step.error && <p className="notice">{step.error}</p>}
      {!connected && <p className="notice">To copy or import presets, connect the pedal with a USB cable.</p>}
      <div className="menu">
        <button disabled={!connected || !numbers.length} onClick={() => void copy()}>
          <DownloadSimpleIcon size={18} /> {only != null ? `Copy “${presetTitle(presets[only - 1] ?? "")}”` : `Back up all ${count(numbers.length)}`}
        </button>
        {only == null && (
          <button disabled={!connected} onClick={() => input.current?.click()}>
            <FolderOpenIcon size={18} /> Open a preset file
          </button>
        )}
      </div>
      {/* (no accept: iPhones grey out types they don't know) */}
      <input
        ref={input}
        type="file"
        hidden
        aria-label="Preset file"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) void open(file);
          e.target.value = "";
        }}
      />
      {only == null && kept.length > 0 && (
        <section className="kept">
          <h3>Kept in this browser</h3>
          <p className="setting-hint">Older copies, without NAM models or IRs.</p>
          <ul>
            {kept.map((pack) => (
              <li key={pack.exported}>
                <span>
                  {day(pack.exported)}
                  <small>{count(pack.presets.length)}</small>
                </span>
                <button className="icon-btn" aria-label="Save as a file" title="Save as a file" onClick={() => void saveFile(pack)}>
                  <DownloadSimpleIcon size={18} />
                </button>
                <button className="btn" disabled={!connected} onClick={() => void choose(() => pack)}>
                  <UploadSimpleIcon size={16} /> Restore
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </Sheet>
  );
}
