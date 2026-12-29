/** The Mac's own bits inside the shared pages: the pedal's colours, and the loop as a file. */
import { useRef, useState } from "react";
import { ConfirmSheet } from "../components/Sheet";
import { job, pick, usePedal } from "../desktop/library";
import { invoke } from "../desktop/tauri";
import { THEME_ROLES } from "../fw/fwParams";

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
