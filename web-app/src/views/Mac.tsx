/** What only the Mac's app has: installing firmware (its own page in Settings), the connection, and the desktop Manager's own screens. */
import { useEffect, useState, useSyncExternalStore } from "react";
import { ConfirmSheet } from "../components/Sheet";
import { MODELS, Updater, type Api } from "../desktop/firmware";
import { invoke } from "../desktop/tauri";
import { useFwField, useFwStore } from "../store/fwStore";

const KEPT = "os-web-fw-pending";
let battery: number | null = null;

const api: Api = {
  invoke,
  sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
  store: {
    get: () => localStorage.getItem(KEPT),
    set: (v) => (v == null ? localStorage.removeItem(KEPT) : localStorage.setItem(KEPT, v)),
  },
  battery: () => battery,
};
// (outside the page: it goes on while other pages are looked at)
const updater = new Updater(api);

type What = { file: string | null } | "restore";

export function MacPanel({ titled = true }: { titled?: boolean }) {
  const step = useSyncExternalStore(updater.subscribe, updater.snapshot);
  const bat = useFwField("bat");
  const version = useFwStore((s) => s.version);
  const [what, setWhat] = useState<What>({ file: null });
  const [via, setVia] = useState("auto");
  battery = bat != null && bat !== "?" ? Number(bat) : null;
  useEffect(() => {
    void invoke<string>("fw_via").then(setVia);
  }, []);

  const busy = step.at === "preparing" || step.at === "waiting" || step.at === "writing" || step.at === "restart";
  const pending = step.at === "idle" ? updater.pending() : null;
  const start = (w: What) => {
    setWhat(w);
    void updater.prepare(w);
  };
  const choose = async () => {
    const path = await invoke<string | null>("plugin:dialog|open", { options: { filters: [{ name: "Firmware", extensions: ["bin"] }] } });
    if (path) start({ file: path });
  };

  return (
    <section className="panel mac-panel" aria-label="Firmware">
      {titled && <h2>Firmware</h2>}
      <p className="setting-hint">{version ? `The pedal runs ${version.split(" model=")[0]}.` : "No pedal with Open Stomp is connected."}</p>
      {pending && (
        <div className="banner" role="alert">
          <span>An update did not finish.</span>
          <button className="btn btn-primary" onClick={() => void updater.install(pending)}>
            Finish it
          </button>
          <button className="btn" onClick={() => updater.forget()}>
            Forget it
          </button>
        </div>
      )}
      {(step.at === "idle" || step.at === "done" || step.at === "failed") && (
        <>
          {step.at !== "idle" && (
            <p className="setting-hint" role="status">
              {step.text}
            </p>
          )}
          <div className="mac-row">
            {step.at === "failed" && step.again && updater.pending() && (
              <button className="btn btn-primary" onClick={() => void updater.install(updater.pending()!)}>
                Try again
              </button>
            )}
            <button className="btn btn-primary" onClick={() => start({ file: null })}>
              Update firmware
            </button>
            <button className="btn" onClick={() => void choose()}>
              Install a file…
            </button>
            <button className="btn" onClick={() => start("restore")}>
              Restore original…
            </button>
          </div>
        </>
      )}
      {busy && (
        <div role="status">
          <p>{step.at === "writing" ? `Writing: don't unplug or switch off the pedal. ${step.total ? Math.round((step.done * 100) / step.total) : 0}%` : step.text}</p>
          {step.at === "writing" && <progress value={step.done} max={step.total || 1} />}
          {step.at !== "writing" && (
            <button className="btn" onClick={() => updater.cancel()}>
              Cancel
            </button>
          )}
        </div>
      )}
      {step.at === "model" && (
        <div className="mac-row">
          <span>Which pedal is it?</span>
          <button className="btn" onClick={() => void updater.prepare(what, MODELS.dual)}>
            Dual Stomp / Lite
          </button>
          <button className="btn" onClick={() => void updater.prepare(what, MODELS.tiny)}>
            Tiny Stomp
          </button>
        </div>
      )}
      {step.at === "confirm" && (
        <ConfirmSheet
          title="Are you sure?"
          text={`${step.plan.source.type === "restore" ? "Put the original firmware back" : `Install ${step.plan.summary.version ?? step.plan.summary.fileName}`}${version ? ` over ${version.split(" model=")[0]}` : ""}. ${step.warnings.join(" ")}`}
          yes="Install"
          onYes={() => void updater.install(step.plan)}
          // (ConfirmSheet closes after a yes too: by then it has started)
          onClose={() => updater.step.at === "confirm" && updater.cancel()}
        />
      )}
      <div className="mac-row">
        <span>Connection</span>
        <div className="segmented" role="radiogroup" aria-label="Connection">
          {["auto", "usb", "bluetooth"].map((v) => (
            <button key={v} role="radio" aria-checked={via === v} disabled={busy} onClick={() => void invoke("fw_set_via", { via: v }).then(() => setVia(v))}>
              {v === "auto" ? "Automatic" : v === "usb" ? "USB" : "Bluetooth"}
            </button>
          ))}
        </div>
      </div>
      <div className="mac-row">
        <button className="btn" onClick={() => void invoke("open_tools")}>
          Models, effects, backups and more…
        </button>
      </div>
    </section>
  );
}
