import { useEffect, useState } from "react";
import Knob from "./components/Knob";
import Slider from "./components/Slider";
import {
  chainAction,
  clearConsole,
  clearError,
  connectPedal,
  deletePreset,
  disconnectPedal,
  loadPreset,
  num,
  refreshAll,
  renamePreset,
  savePreset,
  scanPorts,
  sendCommand,
  sendLoopAction,
  sendUi,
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
  { id: "console", label: "Console", icon: ">_" },
];

const BLOCKS = [
  { id: "gate", mod: "gate", label: "Gate", color: "var(--mod-gate)", modelKey: "" },
  { id: "drive", mod: "odfx", label: "OD/FX", color: "var(--mod-odfx)", modelKey: "drive_type" },
  { id: "amp", mod: "amp", label: "Amp", color: "var(--mod-amp)", modelKey: "nam" },
  { id: "cab", mod: "cab", label: "Cab", color: "var(--mod-cab)", modelKey: "ir" },
  { id: "eq", mod: "eq", label: "EQ", color: "var(--mod-eq)", modelKey: "" },
  { id: "mod", mod: "mod", label: "Mod", color: "var(--mod-mod)", modelKey: "mod_type" },
  { id: "delay", mod: "delay", label: "Delay", color: "var(--mod-delay)", modelKey: "delay_type" },
  { id: "rev", mod: "reverb", label: "Reverb", color: "var(--mod-reverb)", modelKey: "rev_type" },
];

const THEMES = [
  "graphite",
  "slate",
  "daylight",
  "midnight",
  "valve",
  "oxblood",
  "haze",
  "tweed",
  "contrast",
];

const STATUS_LABELS: Record<string, string> = {
  disconnected: "Desconectado",
  connecting: "Conectando…",
  syncing: "Sincronizando…",
  connected: "Conectado (BLE)",
  reconnecting: "Reconectando…",
};

function ConnectionBar() {
  const status = useFwStore((s) => s.linkStatus);
  const portName = useFwStore((s) => s.portName);
  const ports = useFwStore((s) => s.ports);
  const connected = useFwStore((s) => s.connected);
  const fields = useFwStatus();
  const tunerOn = fields.tuner === "1";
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
        {connected && (
          <button
            className={`btn btn-sm ${tunerOn ? "btn-active-tool" : ""}`}
            onClick={() => {
              setTuner(!tunerOn);
              if (!tunerOn) setTab("tuner");
            }}
          >
            🎯 Tuner
          </button>
        )}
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
            <button className="btn btn-sm" onClick={() => void scanPorts()}>
              Buscar
            </button>
            <button
              className="btn btn-sm btn-primary"
              onClick={() => void connectPedal(selectedPort || undefined)}
            >
              Conectar BLE
            </button>
          </>
        ) : (
          <>
            <button className="btn btn-sm" onClick={() => void refreshAll()}>
              Refrescar
            </button>
            <button className="btn btn-sm btn-danger" onClick={() => disconnectPedal()}>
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
      <h2 className="card-title" style={{ marginBottom: 8 }}>
        Web MIDI no disponible en este navegador
      </h2>
      <p style={{ color: "var(--text-2)", lineHeight: 1.5, margin: "0 0 10px 0" }}>
        Para conectarte por Bluetooth (BLE-MIDI) a tu pedalera <strong>Open Stomp</strong>:
      </p>
      <ul style={{ color: "var(--text-2)", lineHeight: 1.7, margin: "0 0 12px 0" }}>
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

function HeroPresetBar() {
  const fields = useFwStatus();
  const presets = useFwStore((s) => s.presets);
  const dirty = useFwStore((s) => s.dirty);
  const active = Math.round(num(fields, "preset", 1));
  const scene = Math.round(num(fields, "scene", 1));
  const name = presets[active - 1] ?? `Preset ${active}`;

  return (
    <div className="hero-preset">
      <div className="hero-preset-name">
        <span className="hero-preset-num">{String(active).padStart(2, "0")}</span>
        <span>{name}</span>
        {dirty && <span className="dirty-dot" title="Cambios sin guardar" />}
      </div>
      <div className="row">
        {[1, 2, 3, 4].map((s) => (
          <button
            key={s}
            className={`btn btn-sm ${scene === s ? "btn-primary" : ""}`}
            onClick={() => setScene(s)}
          >
            S{s}
          </button>
        ))}
        <button
          className="btn btn-sm"
          onClick={() => savePreset(active, name)}
          title="Guardar cambios en el preset actual"
        >
          💾 Guardar
        </button>
      </div>
    </div>
  );
}

function SoundView() {
  const fields = useFwStatus();
  const selected = useFwStore((s) => s.selectedBlock);
  const blockMeta = BLOCKS.find((b) => b.id === selected) ?? BLOCKS[2];
  const isOn = num(fields, `${selected}_on`, 1) > 0.5;
  const freeChain = num(fields, "chain_free", 0) > 0.5;

  return (
    <>
      <HeroPresetBar />

      <div className="card">
        <div className="card-head">
          <div>
            <h2 className="card-title">Cadena de señal</h2>
            <span className="card-sub">
              Pulsa el LED para activar/bypass · Toca un bloque para editarlo
            </span>
          </div>
          <div className="row">
            <button
              className={`btn btn-sm ${!freeChain ? "btn-primary" : ""}`}
              onClick={() => chainAction("fixed")}
            >
              Fixed
            </button>
            <button
              className={`btn btn-sm ${freeChain ? "btn-primary" : ""}`}
              onClick={() => chainAction("free")}
            >
              Free
            </button>
          </div>
        </div>
        <div className="chain">
          {BLOCKS.map((b, idx) => {
            const on = num(fields, `${b.id}_on`, 1) > 0.5;
            const modelText = b.modelKey && fields[b.modelKey] && fields[b.modelKey] !== "none"
              ? fields[b.modelKey].replace(/_/g, " ")
              : on
                ? "Active"
                : "Bypass";
            return (
              <div
                key={b.id}
                className={`chain-slot ${idx > 0 ? "chain-wired" : ""}`}
                data-module={b.mod}
              >
                <div
                  role="button"
                  tabIndex={0}
                  className={`block ${on ? "block-on" : ""} ${selected === b.id ? "block-selected" : ""}`}
                  onClick={() => setSelectedBlock(b.id)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") setSelectedBlock(b.id);
                  }}
                >
                  <div className="block-top">
                    <button
                      type="button"
                      className="block-light"
                      aria-label={`Toggle ${b.label}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        setParam(`${b.id}_on`, on ? 0 : 1);
                      }}
                    />
                    <span className="block-name">{b.label}</span>
                  </div>
                  <div className="block-model">{modelText}</div>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      <div className="card" data-module={blockMeta.mod}>
        <div className="card-head">
          <div>
            <h2 className="card-title" style={{ color: blockMeta.color }}>
              {blockMeta.label}
            </h2>
            <span className="card-sub">
              {blockMeta.modelKey && fields[blockMeta.modelKey]
                ? fields[blockMeta.modelKey].replace(/_/g, " ")
                : "Edición en vivo por BLE"}
            </span>
          </div>
          <button
            className={`btn btn-sm ${isOn ? "btn-primary" : ""}`}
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
    <div className="card" data-module="eq">
      <div className="card-head">
        <div>
          <h2 className="card-title">EQ Gráfico</h2>
          <span className="card-sub">Doble toque en un knob para volver a 0 dB</span>
        </div>
        <button
          className="btn btn-sm"
          onClick={() => bands.forEach((b) => setParam(b.key, 50))}
        >
          Flat (0 dB)
        </button>
      </div>
      <div className="eq-grid">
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
  const [name, setName] = useState("");
  const [filter, setFilter] = useState("");

  const q = filter.trim().toLowerCase();
  const items = presets.slice(0, 100).map((n, i) => ({ id: i + 1, name: n })).filter((p) => {
    if (!q) return true;
    return String(p.id).includes(q) || (p.name ?? "").toLowerCase().includes(q);
  });

  return (
    <>
      <div className="card">
        <div className="card-head">
          <h2 className="card-title">Preset actual #{active}</h2>
          <span className="card-sub">{presets[active - 1] ?? "(vacío)"}</span>
        </div>
        <div className="row">
          <input
            className="input"
            style={{ flex: 1, minWidth: 160 }}
            placeholder="Nuevo nombre (máx. 23 car.)…"
            maxLength={23}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <button
            className="btn btn-primary"
            onClick={() => {
              savePreset(active, name || presets[active - 1] || `Preset_${active}`);
              setName("");
            }}
          >
            Guardar
          </button>
          <button
            className="btn"
            disabled={!name.trim()}
            onClick={() => {
              renamePreset(active, name);
              setName("");
            }}
          >
            Renombrar
          </button>
          <button
            className="btn btn-danger"
            onClick={() => deletePreset(active)}
          >
            Borrar
          </button>
        </div>
      </div>

      <div className="card">
        <div className="card-head">
          <h2 className="card-title">Presets (1–100)</h2>
          <input
            className="input"
            placeholder="Buscar preset…"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          />
        </div>
        <div className="preset-list">
          {items.map((p) => (
            <button
              key={p.id}
              className={`preset-item ${active === p.id ? "active" : ""}`}
              onClick={() => loadPreset(p.id)}
            >
              <span className="preset-num">{String(p.id).padStart(2, "0")}</span>
              <span>{p.name ?? "(vacío)"}</span>
            </button>
          ))}
        </div>
      </div>
    </>
  );
}

function TunerView() {
  const fields = useFwStatus();
  const on = fields.tuner === "1";
  const note = fields.tun_note && fields.tun_note !== "-" ? fields.tun_note : null;
  const live = fields.tun_live === "1" && note != null;
  const rawCents = num(fields, "tun_cents", 0);
  const cents = Math.round(rawCents);
  const hz = num(fields, "tun_hz", 0);
  const inTune = live && Math.abs(cents) <= 5;
  const pct = Math.max(0, Math.min(100, 50 + rawCents));

  return (
    <div className="card">
      <div className="card-head">
        <h2 className="card-title">Afinador</h2>
        <button className={`btn ${on ? "btn-active-tool" : "btn-primary"}`} onClick={() => setTuner(!on)}>
          {on ? "Apagar afinador" : "Activar afinador"}
        </button>
      </div>
      <div className={`tuner-box ${inTune ? "tuner-in" : ""}`}>
        <div className="tuner-note">{live ? note : "—"}</div>
        <div className="tuner-meter">
          <div className="tuner-center" />
          {live && <div className="tuner-needle" style={{ left: `${pct}%` }} />}
        </div>
        <div className="tuner-sub">
          {live
            ? `${inTune ? "Afinado" : cents < 0 ? "Bemol (Flat)" : "Sostenido (Sharp)"} · ${cents > 0 ? "+" : ""}${cents} cents${hz > 0 ? ` · ${hz.toFixed(1)} Hz` : ""}`
            : on
              ? "Toca una cuerda…"
              : "Activa el afinador para empezar"}
        </div>
      </div>
    </div>
  );
}

function LooperView() {
  const fields = useFwStatus();
  return (
    <div className="card" data-module="loop">
      <div className="card-head">
        <h2 className="card-title">Looper</h2>
        <span className="status-pill">Estado: {fields.loop ?? "stopped"}</span>
      </div>
      <div className="row" style={{ marginBottom: 12 }}>
        <button className="btn btn-primary" onClick={() => sendLoopAction("a")}>
          ● Rec / Play / Overdub
        </button>
        <button className="btn" onClick={() => sendLoopAction("b")}>
          ■ Stop / Play
        </button>
        <button className="btn" onClick={() => sendLoopAction("undo")}>
          ↶ Undo
        </button>
        <button className="btn" onClick={() => sendLoopAction("redo")}>
          ↷ Redo
        </button>
        <button className="btn btn-danger" onClick={() => sendLoopAction("clear")}>
          Clear
        </button>
      </div>
      <div className="row">
        <button className="btn btn-sm" onClick={() => sendLoopAction("half on")}>
          ½ Speed ON
        </button>
        <button className="btn btn-sm" onClick={() => sendLoopAction("half off")}>
          ½ Speed OFF
        </button>
        <button className="btn btn-sm" onClick={() => sendLoopAction("rev on")}>
          Reverse ON
        </button>
        <button className="btn btn-sm" onClick={() => sendLoopAction("rev off")}>
          Reverse OFF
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
    <div className="card" data-module="drum">
      <div className="card-head">
        <h2 className="card-title">Drum Machine</h2>
        <button className={`btn ${on ? "btn-active-tool" : "btn-primary"}`} onClick={() => setDrums(!on)}>
          {on ? "■ Stop" : "▶ Start"}
        </button>
      </div>
      <Slider
        label="BPM"
        min={40}
        max={240}
        value={bpm}
        format={(v) => `${Math.round(v)} BPM`}
        onChange={(v) => setParam("bpm", Math.round(v))}
      />
      <Slider
        label="Volumen"
        min={0}
        max={100}
        value={vol}
        format={(v) => `${Math.round(v)}%`}
        onChange={(v) => setParam("drum_vol", v)}
      />
    </div>
  );
}

function MixerView() {
  const fields = useFwStatus();
  return (
    <div className="card">
      <div className="card-head">
        <h2 className="card-title">Mixer & Niveles</h2>
        <span className="card-sub">
          IN: {fields.in ?? "—"} dB · OUT: {fields.out ?? "—"} dB
        </span>
      </div>
      <Slider
        label="Input Gain"
        min={0}
        max={100}
        value={num(fields, "in_gain", 50)}
        format={(v) => `${Math.round(v)}%`}
        onChange={(v) => setParam("in_gain", v)}
      />
      <Slider
        label="Master"
        min={0}
        max={100}
        value={num(fields, "master", 80)}
        format={(v) => `${Math.round(v)}%`}
        onChange={(v) => setParam("master", v)}
      />
      <Slider
        label="Loop Level"
        min={0}
        max={100}
        value={num(fields, "loop_vol", 70)}
        format={(v) => `${Math.round(v)}%`}
        onChange={(v) => setParam("loop_vol", v)}
      />
      <Slider
        label="Drum Level"
        min={0}
        max={100}
        value={num(fields, "drum_vol", 70)}
        format={(v) => `${Math.round(v)}%`}
        onChange={(v) => setParam("drum_vol", v)}
      />
    </div>
  );
}

function SettingsView() {
  const fields = useFwStatus();
  const version = useFwStore((s) => s.version);
  const [theme, setTheme] = useState(
    () => localStorage.getItem("os-web-theme") ?? "graphite"
  );

  const applyTheme = (t: string) => {
    setTheme(t);
    localStorage.setItem("os-web-theme", t);
    document.documentElement.setAttribute("data-theme", t);
  };

  return (
    <>
      <div className="card">
        <div className="card-head">
          <h2 className="card-title">Apariencia</h2>
          <span className="card-sub">Los 9 temas del Open Stomp Manager</span>
        </div>
        <div className="theme-grid">
          {THEMES.map((t) => (
            <button
              key={t}
              className={`btn btn-sm ${theme === t ? "btn-primary" : ""}`}
              onClick={() => applyTheme(t)}
            >
              {t}
            </button>
          ))}
        </div>
      </div>

      <div className="card">
        <div className="card-head">
          <h2 className="card-title">Control remoto de la pedalera</h2>
          <span className="card-sub">Botones físicos y footswitches vía BLE</span>
        </div>
        <div className="row">
          <button className="btn btn-sm" onClick={() => sendUi("ccw")}>↶ CCW</button>
          <button className="btn btn-sm" onClick={() => sendUi("cw")}>↷ CW</button>
          <button className="btn btn-sm" onClick={() => sendUi("press")}>Press</button>
          <button className="btn btn-sm" onClick={() => sendUi("back")}>Back</button>
          <button className="btn btn-sm" onClick={() => sendUi("sys")}>Sys</button>
          <button className="btn btn-sm" onClick={() => sendUi("fsl")}>FS Left</button>
          <button className="btn btn-sm" onClick={() => sendUi("fsr")}>FS Right</button>
          <button className="btn btn-sm" onClick={() => sendUi("fsboth")}>FS Both</button>
          <button className="btn btn-sm" onClick={() => sendUi("fshold")}>FS Hold</button>
        </div>
      </div>

      <div className="card">
        <h2 className="card-title" style={{ marginBottom: 12 }}>Estado del hardware</h2>
        <div className="info-grid">
          <div className="info-tile">
            <div className="info-label">DSP CPU</div>
            <div className="info-val">{fields.dsp ?? "—"}%</div>
          </div>
          <div className="info-tile">
            <div className="info-label">Uptime</div>
            <div className="info-val">{fields.t ?? "—"} s</div>
          </div>
          <div className="info-tile">
            <div className="info-label">Batería</div>
            <div className="info-val">{fields.bat ?? "—"}</div>
          </div>
          <div className="info-tile">
            <div className="info-label">Firmware</div>
            <div className="info-val" style={{ fontSize: 13 }}>{version ?? "—"}</div>
          </div>
        </div>
      </div>
    </>
  );
}

function ConsoleView() {
  const log = useFwStore((s) => s.consoleLog);
  const [cmd, setCmd] = useState("");

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = cmd.trim();
    if (!trimmed) return;
    void sendCommand(trimmed);
    setCmd("");
  };

  return (
    <div className="card">
      <div className="card-head">
        <h2 className="card-title">Consola BLE</h2>
        <button className="btn btn-sm" onClick={clearConsole}>
          Limpiar
        </button>
      </div>
      <div className="console-log">
        {log.length === 0 ? (
          <div style={{ color: "var(--text-3)" }}>Sin mensajes todavía…</div>
        ) : (
          log.map((entry, idx) => (
            <div key={idx} className="console-line">
              <span className="console-ts">{entry.ts}</span>
              <span className={entry.sent ? "console-sent" : "console-recv"}>
                {entry.sent ? "> " : "< "}
                {entry.text}
              </span>
            </div>
          ))
        )}
      </div>
      <form className="row" style={{ marginTop: 10 }} onSubmit={submit}>
        <input
          className="input"
          style={{ flex: 1 }}
          placeholder="Comando raw (ej: version, help, presets, perf)…"
          value={cmd}
          onChange={(e) => setCmd(e.target.value)}
        />
        <button className="btn btn-primary" type="submit">
          Enviar
        </button>
      </form>
    </div>
  );
}

export default function App() {
  const activeTab = useFwStore((s) => s.activeTab);
  const webMidiSupported = useFwStore((s) => s.webMidiSupported);
  const error = useFwStore((s) => s.error);

  useEffect(() => {
    const saved = localStorage.getItem("os-web-theme");
    if (saved) document.documentElement.setAttribute("data-theme", saved);
  }, []);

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
      case "console":
        return <ConsoleView />;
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
              <button className="btn btn-sm" onClick={clearError}>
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
