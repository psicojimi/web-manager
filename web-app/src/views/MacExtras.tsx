/** The Mac's own bits inside the shared pages: the pedal's colours, buttons, per-preset footswitches and reset, and the
 * loop as a file. */
import { useEffect, useRef, useState } from "react";
import { ConfirmSheet } from "../components/Sheet";
import Slider from "../components/Slider";
import { job, pick, usePedal } from "../desktop/library";
import { invoke } from "../desktop/tauri";
import { BUTTON_ACTIONS, buttonsText, FS_PER_PRESET, fsMapTargets, NORMALIZE, PEDAL_BUTTONS, SETTING_DEFAULTS, THEME_ROLES, type ButtonAction, type FsTarget } from "../fw/fwParams";
import type { FsEntry } from "../desktop/library";
import { fwSet, useFwStatus } from "../store/fwStore";

export function PedalColours() {
  const p = usePedal();
  const tc = p.themeColors;
  const colours = new Map(tc?.colors ?? []);
  // (a colour input fires on every movement: the last one goes a moment after it settles)
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const send = (role: string, color: string) => {
    clearTimeout(timers.current.get(role));
    timers.current.set(role, setTimeout(() => void job({ type: "themeColor", role, color }), 150));
  };
  const busy = !tc || p.busy != null;
  return (
    <>
      <p className="setting-hint">The pedal's screen colours ({tc ? `now: ${tc.name}` : "reading…"}). Changing one makes a Custom theme from the one in use.</p>
      <div className="lib-list">
        {THEME_ROLES.map(({ role, label }, i) => {
          const c = colours.get(role);
          return (
            <label key={`${role}|${c}`} className="lib-row">
              <input type="color" defaultValue={c ? `#${c}` : "#000000"} disabled={busy} onChange={(e) => send(role, e.target.value.slice(1).toUpperCase())} />
              <span className="lib-name">{label}</span>
              {i >= 8 &&
                (c ? (
                  <button className="btn btn-quiet" disabled={busy} onClick={() => send(role, "000000")}>
                    Default
                  </button>
                ) : (
                  <small>Default</small>
                ))}
            </label>
          );
        })}
      </div>
      <button className="btn" disabled={busy} onClick={() => void job({ type: "themeCopy" })}>
        Copy the theme in use to Custom
      </button>
    </>
  );
}

export function LoopFile({ empty }: { empty: boolean }) {
  const p = usePedal();
  const [asking, setAsking] = useState(false);
  // (the engine sends the WAV over the cable, build 140 on)
  const off = p.transport !== "usb" || p.busy != null;
  const save = async () => {
    const path = await invoke<string | null>("plugin:dialog|save", { options: { defaultPath: "loop.wav", filters: [{ name: "WAV audio", extensions: ["wav"] }] } });
    if (path) await job({ type: "loopSave", path });
  };
  const load = async () => {
    const [path] = await pick(["wav", "wave"]);
    if (path) await job({ type: "loopLoad", path });
  };
  return (
    <>
      <div className="lib-bar">
        <button className="btn" disabled={off || empty} onClick={() => void save()}>
          Save loop…
        </button>
        <button className="btn" disabled={off} onClick={() => (empty ? void load() : setAsking(true))}>
          Load loop…
        </button>
      </div>
      {(p.busy || p.message) && (
        <p className="setting-hint" role="status">
          {p.busy ? `${p.busy}…` : p.message?.text}
        </p>
      )}
      {asking && <ConfirmSheet title="Replace the loop?" text="The loop and its overdubs are replaced by the file. This can't be undone." yes="Load" onYes={() => void load()} onClose={() => setAsking(false)} />}
    </>
  );
}

/** The pedal's buttons: listen for them on the pedal, or choose them here. */
export function ButtonMap() {
  const p = usePedal();
  const status = useFwStatus();
  const [editing, setEditing] = useState<string | null>(null);
  const [pick, setPick] = useState(0);
  const [why, setWhy] = useState("");
  const values = p.settings;
  if (!("btn_back" in values)) return null;
  const busy = p.busy != null;
  // the pedal's rules: one set per action; a set another has: a swap; some actions must keep a button
  const apply = (a: ButtonAction, m: number) => {
    const was = Math.round(values[a.key]);
    const other = BUTTON_ACTIONS.find((x) => x.key !== a.key && Math.round(values[x.key] ?? -1) === m);
    if (!m && a.required) return setWhy(`${a.label} needs a button.`);
    if (m && other && !was && other.required) return setWhy(`Those are ${other.label}'s, which needs them.`);
    setWhy("");
    setEditing(null);
    if (m === was) return;
    if (m && other) fwSet(other.key, was);
    fwSet(a.key, m);
  };
  const changed = BUTTON_ACTIONS.some((a) => a.key in values && Math.round(values[a.key]) !== a.def);
  return (
    <div className="lib-list">
      <h3 className="sub-title">Button actions</h3>
      {why && <p className="setting-hint">{why}</p>}
      {BUTTON_ACTIONS.filter((a) => a.key in values).map((a) => {
        const name = a.key.slice(4);
        const listening = status.btn_learn === name;
        return (
          <div key={a.key} className="lib-bar lib-row">
            <span className="lib-name">
              {a.label}
              <small>{listening ? "Press the button(s) on the pedal…" : buttonsText(Math.round(values[a.key]))}</small>
            </span>
            <button className="btn btn-quiet" disabled={busy} onClick={() => void job({ type: "btn", line: listening ? "learn off" : `learn ${name}` })}>
              {listening ? "Stop" : "Listen"}
            </button>
            <button
              className="btn btn-quiet"
              disabled={busy}
              onClick={() => {
                setPick(Math.round(values[a.key]));
                setEditing(editing === a.key ? null : a.key);
              }}
            >
              Choose…
            </button>
            {editing === a.key && (
              <div className="lib-bar lib-full">
                {PEDAL_BUTTONS.map((b, i) => (
                  <label key={b}>
                    <input type="checkbox" checked={((pick >> i) & 1) === 1} onChange={(e) => setPick(e.target.checked ? pick | (1 << i) : pick & ~(1 << i))} /> {b}
                  </label>
                ))}
                <button className="btn" onClick={() => apply(a, pick)}>
                  Set
                </button>
              </div>
            )}
          </div>
        );
      })}
      <button className="btn" disabled={busy || !changed} onClick={() => void job({ type: "btn", line: "reset" })}>
        Reset the buttons
      </button>
    </div>
  );
}

/** What a Per Preset footswitch flips in the loaded preset. */
export function PerPreset() {
  const p = usePedal();
  const status = useFwStatus();
  if (!p.fsMap) return null;
  const busy = p.busy != null;
  const loaded = Number(status.preset ?? 0) > 0;
  const targets = fsMapTargets((k) => Math.round(Number(status[k] ?? 0)) || 0).filter((t) => p.keys.length === 0 || p.keys.includes(t.key));
  const slots = (key: string) => (key === "amp_model" || key === "amp2_model" ? p.namSlots : p.irSlots);
  const send = (i: number, e: FsEntry | null) => void job({ type: "fsMap", line: e ? `set ${i ? "r" : "l"} ${e.key} ${e.first} ${e.second}` : `clear ${i ? "r" : "l"}` });
  // a new one's two values: Off / On, a list's first two, a slot and the next one saved, a range's ends
  const start = (t: FsTarget): FsEntry => {
    if (t.param) return { key: t.key, first: t.param.lo, second: t.param.fmt === "list" ? Math.min(t.param.lo + 1, t.param.hi) : t.param.hi };
    const cur = Math.round(Number(status[t.key] ?? 0)) || 0;
    const next = slots(t.key).findIndex((n, j) => n != null && j !== cur);
    return { key: t.key, first: cur, second: next < 0 ? cur : next };
  };
  const sides = ["fs_left", "fs_right"]
    .map((k, i) => ({ i, name: i ? "Right" : "Left", on: Math.round(p.settings[k] ?? -1) === FS_PER_PRESET }))
    .filter((s) => s.on || p.fsMap![s.i]);
  if (!sides.length) return null;
  return (
    <div className="lib-list">
      <h3 className="sub-title">Per preset</h3>
      <p className="setting-hint">{loaded ? "A press switches between the two values. Save the preset to keep it." : "Load a preset first: each has its own."}</p>
      {sides.map(({ i, name }) => {
        const e = p.fsMap![i];
        const t = targets.find((x) => x.key === e?.key);
        return (
          <div key={i} className="lib-bar lib-row">
            <span className="lib-name">{name} footswitch</span>
            <select className="select" aria-label={`${name} footswitch`} value={e?.key ?? ""} disabled={busy || !loaded} onChange={(x) => send(i, targets.some((y) => y.key === x.target.value) ? start(targets.find((y) => y.key === x.target.value)!) : null)}>
              <option value="">Not mapped</option>
              {e && !t && <option value={e.key}>{e.key}</option>}
              {targets.map((y) => (
                <option key={y.key} value={y.key}>
                  {y.label}
                </option>
              ))}
            </select>
            {e &&
              (["first", "second"] as const).map((which) => {
                const set = (v: number) => send(i, { ...e, [which]: v });
                const label = `${which === "first" ? "1st" : "2nd"} value`;
                if (t?.param && t.param.fmt !== "list")
                  return <input key={`${which}|${e[which]}`} className="input lib-value" type="number" step="any" aria-label={label} min={t.param.lo} max={t.param.hi} defaultValue={e[which]} disabled={busy} onBlur={(x) => set(Math.min(t.param!.hi, Math.max(t.param!.lo, Number(x.target.value))))} />;
                const options = t?.param ? (t.param.labels ?? []).map((l, j) => [t.param!.lo + j, l] as const) : slots(e.key).map((n, j) => [j, n ?? `Slot ${j + 1}`] as const).filter(([j]) => slots(e.key)[j] != null || j === Math.round(e[which]));
                return (
                  <select key={which} className="select" aria-label={label} value={Math.round(e[which])} disabled={busy} onChange={(x) => set(Number(x.target.value))}>
                    {options.map(([v, l]) => (
                      <option key={v} value={v}>
                        {l}
                      </option>
                    ))}
                  </select>
                );
              })}
          </div>
        );
      })}
    </div>
  );
}

export function ResetAll() {
  const { settings, busy } = usePedal();
  const [asking, setAsking] = useState(false);
  const changed = Object.keys(SETTING_DEFAULTS).filter((k) => k in settings && Math.abs(settings[k] - SETTING_DEFAULTS[k]) > 0.002 + 1e-5 * Math.abs(SETTING_DEFAULTS[k]));
  return (
    <>
      <p className="setting-hint">Every setting goes back to how the firmware starts (presets, models and IRs stay). {changed.length ? `${changed.length} differ now.` : "All are at their defaults."}</p>
      <button className="btn" disabled={busy != null || !changed.length} onClick={() => setAsking(true)}>
        Reset all settings
      </button>
      {asking && (
        <ConfirmSheet
          title="Reset all settings?"
          text={`${changed.length} go back to the default, the theme and its colours included.`}
          yes="Reset"
          onYes={() => changed.forEach((k) => fwSet(k, SETTING_DEFAULTS[k]))}
          onClose={() => setAsking(false)}
        />
      )}
    </>
  );
}

/** Firmware #98 (build 163): an Amp's Normalize, the model's own level, set by hand or learnt while playing. */
export function Normalize({ amp }: { amp: 1 | 2 }) {
  const status = useFwStatus();
  const [sent, setSent] = useState<number | null>(null);
  const value = Number.parseFloat((status.nz ?? "").split(",")[amp - 1] ?? "");
  useEffect(() => setSent(null), [status.nz]);
  if (status.nz == null) return null;
  const [who, percent] = (status.nz_learn ?? "-").split(":");
  const learning = Number(who) === amp && percent != null;
  const send = (action: string) => void job({ type: "normalize", amp, action });
  return (
    <>
      <Slider
        param={{ ...NORMALIZE, key: `nz${amp}` }}
        value={sent ?? (Number.isFinite(value) ? value : 0)}
        home={0}
        onChange={(v) => {
          setSent(v);
          send(String(v));
        }}
      />
      <button className="btn" onClick={() => send(learning ? "stop" : "learn")}>
        {learning ? `Stop learning (${percent}%)` : "Learn Normalize"}
      </button>
    </>
  );
}
