import { DownloadSimpleIcon, FolderOpenIcon, UploadSimpleIcon } from "@phosphor-icons/react";
import { useRef, useState } from "react";
import Sheet from "../components/Sheet";
import type { PresetPack } from "../fw/presetFile";
import { Cancelled, importPresets, keepBackup, keptBackups, openFile, planImport, readPresets, saveFile, type ImportResult, type Job, type Placed } from "../store/backup";
import { leavePreset, presetTitle, useFwStore } from "../store/fwStore";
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
  | { at: "ready"; pack: PresetPack; kept: boolean | null }
  | { at: "choose"; pack: PresetPack; list: Placed[]; off: Set<number> }
  | { at: "result"; result: ImportResult };

/** Copies of the presets. `only`: a copy of that preset, right away. */
export function BackupSheet({ only, onClose }: { only?: number; onClose: () => void }) {
  const presets = useFwStore((s) => s.presets);
  const connected = useFwStore((s) => s.connected);
  const [step, setStep] = useState<Step>({ at: "menu" });
  const [kept, setKept] = useState(keptBackups);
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

  const copy = () =>
    run("Reading the presets", async (job) => {
      const pack = await readPresets(numbers, job);
      const fits = only != null ? null : keepBackup(pack);
      setKept(keptBackups());
      return { at: "ready", pack, kept: fits };
    });

  const choose = (pack: PresetPack) => {
    const list = planImport(pack.presets);
    setStep({ at: "choose", pack, list, off: new Set() });
  };

  const open = async (file: File | undefined) => {
    if (!file) return;
    try {
      choose(await openFile(file));
    } catch (err) {
      setStep({ at: "menu", error: `That file can't be opened. ${says(err)}` });
    }
  };

  if (step.at === "working")
    return (
      <Sheet title={step.title} onClose={() => (stop.current = true)}>
        <div className="job">
          <progress max={1} value={step.done} aria-label={step.title} />
          <p className="sheet-text">{step.label || "Starting…"}</p>
          <p className="setting-hint">Keep this page open. Over Bluetooth each preset takes 10 to 30 seconds.</p>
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
          {step.kept === true && "The copy is kept in this browser. Save it as a file too: the browser can lose it, and a file can be shared. "}
          {step.kept === false && "There is no room to keep the copy in this browser: save it as a file. "}
          NAM models and IRs aren't in it, only their names.
        </p>
        <div className="sheet-actions">
          <button className="btn btn-primary" onClick={() => void saveFile(step.pack)}>
            <DownloadSimpleIcon size={18} /> Save file
          </button>
        </div>
      </Sheet>
    );

  if (step.at === "choose") {
    const { list, off } = step;
    const chosen = list.filter((p, i) => p.to != null && !off.has(i));
    const noRoom = list.filter((p) => p.to == null).length;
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
        {noRoom > 0 && <p className="notice">There are no empty slots for {count(noRoom)}. Delete some on the pedal first.</p>}
        <div className="sheet-actions">
          <button className="btn" onClick={() => setStep({ at: "menu" })}>
            Back
          </button>
          <button
            className="btn btn-primary"
            disabled={!connected || !chosen.length}
            onClick={() => leavePreset(() => void run("Importing", async (job) => ({ at: "result", result: await importPresets(chosen, job) })))}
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
      <div className="menu">
        <button disabled={!connected || !numbers.length} onClick={() => void copy()}>
          <DownloadSimpleIcon size={18} /> {only != null ? `Copy “${presetTitle(presets[only - 1] ?? "")}”` : `Back up all ${count(numbers.length)}`}
        </button>
        {only == null && (
          <button onClick={() => input.current?.click()}>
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
          void open(e.target.files?.[0]);
          e.target.value = "";
        }}
      />
      {only == null && kept.length > 0 && (
        <section className="kept">
          <h3>Kept in this browser</h3>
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
                <button className="btn" onClick={() => choose(pack)}>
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
