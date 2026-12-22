import { useEffect, useState } from "react";
import Knob from "./components/Knob";
import Slider from "./components/Slider";
import {
  clearError,
  connectPedal,
  disconnectPedal,
  loadPreset,
  refreshAll,
  savePreset,
  scanPorts,
  sendLoopAction,
  setDrums,
  setParam,
  setScene,
  setSelectedBlock,
  setTab,
  setTuner,
  useFwStatus,
  useFwStore,
  type FwTab,
} from "./store/fwStore";

const TABS: { id: FwTab; label: string; icon: string }[] = [
  { id: "sound", label: "Sound", icon: "🎛" },
  { id: "eq", label: "EQ", icon: "📊" },
  { id: "presets", label: "Presets", icon: "💾" },
  { id: "tuner", label: "Tuner", icon: "🎯" },
  { id: "looper", label: "Looper", icon: "🔁" },
  { id: "drums", label: "Drums", icon: "🥁" },
  { id: "mixer", label: "Mixer", icon: "🎚" },
  { id: "settings", label: "Settings", icon: "⚙" },
];

const BLOCKS = [
  { id: "gate", label: "Gate", color: "var(--mod-gate)" },
  { id: "drive", label: "OD/FX", color: "var(--mod-odfx)" },
  { id: "amp", label: "Amp", color: "var(--mod-amp)" },
  { id: "cab", label: "Cab", color: "var(--mod-cab)" },
  { id: "eq", label: "EQ", color: "var(--mod-eq)" },
  { id: "mod", label: "Mod", color: "var(--mod-mod)" },
  { id: "delay", label: "Delay", color: "var(--mod-delay)" },
  { id: "rev", label: "Reverb", color: "var(--mod-reverb)" },
];

const STATUS_LABELS: Record<string, string> = {
  disconnected: "Desconectado",
  connecting: "Conectando…",
  syncing: "Sincronizando…",
  connected: "Conectado (BLE)",
  reconnecting: "Reconectando…",
};

function num(fields: Record<string, string>, key: string, fallback = 0): number {
  const v = Number.parseFloat(fields[key] ?? "");
  return Number.isFinite(v) ? v : fallback;
}

function ConnectionBar() {
  const status = useFwStore((s) => s.linkStatus);
  const portName = useFwStore((s) => s.portName);
  const ports = useFwStore((s) => s.ports);
  const connected = useFwStore((s) => s.connected);
  const [selectedPort, setSelectedPort] = useState("");

  useEffect(() => {
    void scanPorts();
  }, []);

  return (
    <header className="topbar">
      <div className="brand">
        <span className={`status-dot ${status}`} />
        <span>Open Stomp</span>
        <span className="status-pill">
          {STATUS_LABELS[status] ?? status}
          {portName && connected ? ` · ${portName}` : ""}
        </span>
      </div>
      <div className="row">
        {!connected && ports.length > 0 && (
          <select
            className="select"
            aria-label="MIDI Port"
            value={selectedPort}
            onChange={(e) => setSelectedPort(e.target.value)}
          >
            {ports.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        )}
        {!connected ? (
          <>
            <button className="btn" onClick={() => void scanPorts()}>
              Buscar
            </button>
            <button
              className="btn btn-primary"
              onClick={() => void connectPedal(selectedPort || undefined)}
            >
              Conectar BLE
            </button>
          </>
        ) : (
          <>
            <button className="btn" onClick={() => void refreshAll()}>
              Refrescar
            </button>
            <button className="btn btn-danger" onClick={() => disconnectPedal()}>
              Desconectar
            </button>
          </>
        )}
      </div>
    </header>
  );
}

function NoMidiGuide() {
  return (
    <div className="card">
      <h2 className="card-title">Web MIDI no disponible en este navegador</h2>
      <p style={{ color: "var(--text-2)", lineHeight: 1.5 }}>
        Para conectarte por Bluetooth (BLE-MIDI) a tu pedalera <strong>Open Stomp</strong>:
      </p>
      <ul style={{ color: "var(--text-2)", lineHeight: 1.7 }}>
        <li>
          <strong>iPhone / iPad:</strong> abre esta web en <strong>MIDIWeb Browser</strong> (soporta{" "}
          <code>requestMIDIAccess({"{ sysex: true }"})</code> y modo offline).
        </li>
        <li>
          <strong>PC / Android:</strong> usa <strong>Google Chrome</strong> o <strong>Microsoft Edge</strong>.
        </li>
      </ul>
      <button className="btn btn-primary" onClick={() => void scanPorts()}>
        Reintentar detección
      </button>
    </div>
  );
}

function SoundView() {
  const fields = useFwStatus();
  const selected = useFwStore((s) => s.selectedBlock);
  const scene = Math.round(num(fields, "scene", 1));
  const blockMeta = BLOCKS.find((b) => b.id === selected) ?? BLOCKS[2];
  const isOn = num(fields, `${selected}_on`, 1) > 0.5;

  return (
    <>
      <div className="card">
        <div className="row" style={{ justifyContent: "space-between", marginBottom: 12 }}>
          <h2 className="card-title" style={{ margin: 0 }}>
            Cadena · Escena {scene}
          </h2>
          <div className="row">
            {[1, 2, 3, 4].map((s) => (
              <button
                key={s}
                className={`btn ${scene === s ? "btn-primary" : ""}`}
                onClick={() => setScene(s)}
              >
                S{s}
              </button>
            ))}
          </div>
        </div>
        <div className="chain-strip">
          {BLOCKS.map((b) => {
            const on = num(fields, `${b.id}_on`, 1) > 0.5;
            return (
              <button
                key={b.id}
                className={`block-tile ${on ? "" : "off"} ${selected === b.id ? "selected" : ""}`}
                onClick={() => setSelectedBlock(b.id)}
              >
                <span className="block-dot" style={{ background: b.color }} />
                <span>{b.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="card">
        <div className="row" style={{ justifyContent: "space-between", marginBottom: 16 }}>
          <h2 className="card-title" style={{ margin: 0 }}>
            {blockMeta.label}
          </h2>
          <button
            className={`btn ${isOn ? "btn-primary" : ""}`}
            onClick={() => setParam(`${selected}_on`, isOn ? 0 : 1)}
          >
            {isOn ? "Activo" : "Bypass"}
          </button>
        </div>

        <div className="grid-knobs">
          <Knob
            label="Gain / Drive"
            color={blockMeta.color}
            value={num(fields, `${selected}_gain`, 50)}
            onChange={(v) => setParam(`${selected}_gain`, v)}
          />
          <Knob
            label="Tone"
            color={blockMeta.color}
            value={num(fields, `${selected}_tone`, 50)}
            onChange={(v) => setParam(`${selected}_tone`, v)}
          />
          <Knob
            label="Level"
            color={blockMeta.color}
            value={num(fields, `${selected}_level`, 50)}
            onChange={(v) => setParam(`${selected}_level`, v)}
          />
          <Knob
            label="Mix"
            color={blockMeta.color}
            value={num(fields, `${selected}_mix`, 50)}
            onChange={(v) => setParam(`${selected}_mix`, v)}
          />
        </div>
      </div>
    </>
  );
}

function EqView() {
  const fields = useFwStatus();
  const bands = [
    { key: "eq_b1", label: "80 Hz" },
    { key: "eq_b2", label: "200 Hz" },
    { key: "eq_b3", label: "500 Hz" },
    { key: "eq_b4", label: "1.2 kHz" },
    { key: "eq_b5", label: "3 kHz" },
    { key: "eq_b6", label: "8 kHz" },
  ];
  return (
    <div className="card">
      <h2 className="card-title">EQ Gráfico</h2>
      <div className="grid-knobs">
        {bands.map((b) => (
          <Knob
            key={b.key}
            label={b.label}
            color="var(--mod-eq)"
            bipolar
            value={num(fields, b.key, 50)}
            format={(v) => `${v - 50 >= 0 ? "+" : ""}${Math.round(((v - 50) / 50) * 12)} dB`}
            onChange={(v) => setParam(b.key, v)}
          />
        ))}
      </div>
    </div>
  );
}

function PresetsView() {
  const presets = useFwStore((s) => s.presets);
  const fields = useFwStatus();
  const active = Math.round(num(fields, "preset", 1));
  const [saveName, setSaveName] = useState("");

  return (
    <>
      <div className="card">
        <h2 className="card-title">Guardar Preset #{active}</h2>
        <div className="row">
          <input
            className="input"
            style={{ flex: 1, minWidth: 160 }}
            placeholder="Nombre del preset..."
            maxLength={23}
            value={saveName}
            onChange={(e) => setSaveName(e.target.value)}
          />
          <button
            className="btn btn-primary"
            onClick={() => {
              savePreset(active, saveName || presets[active - 1] || `Preset_${active}`);
              setSaveName("");
            }}
          >
            Guardar
          </button>
        </div>
      </div>

      <div className="card">
        <h2 className="card-title">Presets (1–100)</h2>
        <div className="preset-list">
          {presets.slice(0, 100).map((name, idx) => {
            const numId = idx + 1;
            return (
              <button
                key={numId}
                className={`preset-item ${active === numId ? "active" : ""}`}
                onClick={() => loadPreset(numId)}
              >
                <span className="preset-num">{String(numId).padStart(2, "0")}</span>
                <span>{name ?? "(vacío)"}</span>
              </button>
            );
          })}
        </div>
      </div>
    </>
  );
}

function TunerView() {
  const fields = useFwStatus();
  const on = num(fields, "tuner", 0) > 0.5;
  const note = fields.note ?? "—";
  const cents = num(fields, "cents", 0);
  const pct = Math.max(0, Math.min(100, 50 + cents));

  return (
    <div className="card">
      <div className="row" style={{ justifyContent: "space-between" }}>
        <h2 className="card-title" style={{ margin: 0 }}>
          Afinador
        </h2>
        <button className={`btn ${on ? "btn-primary" : ""}`} onClick={() => setTuner(!on)}>
          {on ? "Activado" : "Activar"}
        </button>
      </div>
      <div className="tuner-note">{note}</div>
      <div className="tuner-meter">
        <div className="tuner-center" />
        <div className="tuner-needle" style={{ left: `${pct}%` }} />
      </div>
      <div style={{ textAlign: "center", color: "var(--text-2)" }}>
        {cents > 0 ? `+${cents.toFixed(1)}` : cents.toFixed(1)} cents
      </div>
    </div>
  );
}

function LooperView() {
  const fields = useFwStatus();
  return (
    <div className="card">
      <h2 className="card-title">Looper</h2>
      <p style={{ color: "var(--text-2)" }}>Estado: {fields.loop ?? "stopped"}</p>
      <div className="row">
        <button className="btn btn-primary" onClick={() => sendLoopAction("a")}>
          Rec / Play / Overdub
        </button>
        <button className="btn" onClick={() => sendLoopAction("b")}>
          Stop / Play
        </button>
        <button className="btn" onClick={() => sendLoopAction("undo")}>
          Undo
        </button>
        <button className="btn" onClick={() => sendLoopAction("redo")}>
          Redo
        </button>
        <button className="btn btn-danger" onClick={() => sendLoopAction("clear")}>
          Clear
        </button>
      </div>
    </div>
  );
}

function DrumsView() {
  const fields = useFwStatus();
  const on = num(fields, "drums", 0) > 0.5;
  const bpm = num(fields, "bpm", 120);
  const vol = num(fields, "drum_vol", 70);

  return (
    <div className="card">
      <div className="row" style={{ justifyContent: "space-between", marginBottom: 12 }}>
        <h2 className="card-title" style={{ margin: 0 }}>
          Drum Machine
        </h2>
        <button className={`btn ${on ? "btn-primary" : ""}`} onClick={() => setDrums(!on)}>
          {on ? "Stop" : "Start"}
        </button>
      </div>
      <Slider label="BPM" min={40} max={240} value={bpm} onChange={(v) => setParam("bpm", Math.round(v))} />
      <Slider label="Volumen" min={0} max={100} value={vol} onChange={(v) => setParam("drum_vol", v)} />
    </div>
  );
}

function MixerView() {
  const fields = useFwStatus();
  return (
    <div className="card">
      <h2 className="card-title">Mixer & Niveles</h2>
      <Slider
        label="Input Gain"
        min={0}
        max={100}
        value={num(fields, "in_gain", 50)}
        onChange={(v) => setParam("in_gain", v)}
      />
      <Slider
        label="Master"
        min={0}
        max={100}
        value={num(fields, "master", 80)}
        onChange={(v) => setParam("master", v)}
      />
      <Slider
        label="Loop Level"
        min={0}
        max={100}
        value={num(fields, "loop_vol", 70)}
        onChange={(v) => setParam("loop_vol", v)}
      />
      <Slider
        label="Drum Level"
        min={0}
        max={100}
        value={num(fields, "drum_vol", 70)}
        onChange={(v) => setParam("drum_vol", v)}
      />
    </div>
  );
}

function SettingsView() {
  const [theme, setTheme] = useState("graphite");
  const fields = useFwStatus();

  const applyTheme = (t: string) => {
    setTheme(t);
    document.documentElement.setAttribute("data-theme", t);
  };

  return (
    <div className="card">
      <h2 className="card-title">Ajustes Globales</h2>
      <div className="row" style={{ marginBottom: 16 }}>
        <span style={{ color: "var(--text-2)", fontWeight: 600 }}>Tema visual:</span>
        {["graphite", "midnight", "daylight"].map((t) => (
          <button
            key={t}
            className={`btn ${theme === t ? "btn-primary" : ""}`}
            onClick={() => applyTheme(t)}
          >
            {t}
          </button>
        ))}
      </div>
      <div style={{ color: "var(--text-2)", fontSize: 13 }}>
        <div>DSP CPU: {fields.dsp ?? "—"}%</div>
        <div>Uptime: {fields.t ?? "—"} s</div>
      </div>
    </div>
  );
}

export default function App() {
  const activeTab = useFwStore((s) => s.activeTab);
  const webMidiSupported = useFwStore((s) => s.webMidiSupported);
  const error = useFwStore((s) => s.error);

  // Request screen Wake Lock silently if available
  useEffect(() => {
    let lock: WakeLockSentinel | null = null;
    if ("wakeLock" in navigator) {
      navigator.wakeLock
        .request("screen")
        .then((l) => {
          lock = l;
        })
        .catch(() => {});
    }
    return () => {
      lock?.release().catch(() => {});
    };
  }, []);

  const renderView = () => {
    switch (activeTab) {
      case "sound":
        return <SoundView />;
      case "eq":
        return <EqView />;
      case "presets":
        return <PresetsView />;
      case "tuner":
        return <TunerView />;
      case "looper":
        return <LooperView />;
      case "drums":
        return <DrumsView />;
      case "mixer":
        return <MixerView />;
      case "settings":
        return <SettingsView />;
    }
  };

  return (
    <div className="app-shell">
      <ConnectionBar />
      <div className="app-body">
        <nav className="sidenav" aria-label="Primary">
          {TABS.map((t) => (
            <button
              key={t.id}
              className={`nav-btn ${activeTab === t.id ? "active" : ""}`}
              onClick={() => setTab(t.id)}
            >
              <span>{t.icon}</span>
              <span>{t.label}</span>
            </button>
          ))}
        </nav>

        <main className="main-content">
          {error && (
            <div className="banner-err">
              <span>{error}</span>
              <button className="btn" onClick={clearError}>
                OK
              </button>
            </div>
          )}
          {!webMidiSupported && <NoMidiGuide />}
          {renderView()}
        </main>
      </div>

      <nav className="bottomnav" aria-label="Mobile navigation">
        {TABS.map((t) => (
          <button
            key={t.id}
            className={`nav-btn ${activeTab === t.id ? "active" : ""}`}
            onClick={() => setTab(t.id)}
          >
            <span>{t.icon}</span>
            <span>{t.label}</span>
          </button>
        ))}
      </nav>
    </div>
  );
}
