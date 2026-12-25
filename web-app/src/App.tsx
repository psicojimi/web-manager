import {
  ArrowClockwiseIcon,
  ArrowCounterClockwiseIcon,
  ArrowsClockwiseIcon,
  CassetteTapeIcon,
  CheckIcon,
  CopyIcon,
  DownloadSimpleIcon,
  EqualizerIcon,
  FadersHorizontalIcon,
  FloppyDiskIcon,
  GaugeIcon,
  MagnifyingGlassIcon,
  MetronomeIcon,
  PaperPlaneRightIcon,
  PlayIcon,
  PlugIcon,
  RecordIcon,
  RewindIcon,
  SlidersHorizontalIcon,
  StackIcon,
  StopIcon,
  TerminalWindowIcon,
  TrashIcon,
  WaveformIcon,
  XIcon,
} from "@phosphor-icons/react";
import { useEffect, useMemo, useRef, useState } from "react";
import { clearDebugLog, copyDebugLog, downloadDebugLog } from "./ble/debugLog";
import EqCurve from "./components/EqCurve";
import Knob from "./components/Knob";
import { LevelMeter } from "./components/LevelMeter";
import SignalChain from "./components/SignalChain";
import Slider from "./components/Slider";
import VerticalFader from "./components/VerticalFader";
import { meterText, parseLv, parseLvb, type Levels } from "./fw/fwLevels";
import {
  DRUM_PATTERNS,
  EQ_PRESETS,
  EQ_TYPES,
  FOOTSWITCH_MODES,
  formatValue,
  instBlock,
  isSlotBlock,
  LOOP_STATES,
  loopSeconds,
  MIXER_SETTINGS,
  PRESET_VOLUME,
  SETTING_DEFAULTS,
  SETTING_HINTS,
  SETTINGS_GROUPS,
  footswitchJobs,
  SLOT_PICKERS,
  type FwParam,
  type InstId,
} from "./fw/fwParams";
import {
  findInstalledModule,
  isInstalledNum,
  knobKey,
  knobParam,
  resolveTypeLabel,
  typeChoicesForBlock,
} from "./fw/fwFx";
import { locate, models, switchModel } from "./fw/fwSlots";
import { applyPwaUpdate, usePwaState } from "./pwa";
import {
  chainOrder,
  clearConsole,
  clearError,
  connectBluetooth,
  connectPedal,
  deletePreset,
  disconnectPedal,
  fwSet,
  loadPreset,
  newPreset,
  num,
  refreshAll,
  renamePreset,
  requestLoopWave,
  savePreset,
  scanPorts,
  sendCommand,
  sendLoopAction,
  sendUi,
  setDrums,
  setScene,
  setSettingsGroup,
  setTab,
  setTuner,
  useFwStatus,
  useFwStore,
  type FwTab,
} from "./store/fwStore";

type IconComp = typeof WaveformIcon;

const NAV_PAGES: { id: FwTab; label: string; Icon: IconComp }[] = [
  { id: "sound", label: "Sound", Icon: WaveformIcon },
  { id: "eq", label: "EQ", Icon: EqualizerIcon },
  { id: "presets", label: "Presets", Icon: StackIcon },
  { id: "settings", label: "Pedal Settings", Icon: SlidersHorizontalIcon },
  { id: "console", label: "Console", Icon: TerminalWindowIcon },
];

const MOBILE_TABS: { id: FwTab; label: string; Icon: IconComp }[] = [
  { id: "sound", label: "Sound", Icon: WaveformIcon },
  { id: "eq", label: "EQ", Icon: EqualizerIcon },
  { id: "presets", label: "Presets", Icon: StackIcon },
  { id: "tuner", label: "Tuner", Icon: GaugeIcon },
  { id: "looper", label: "Looper", Icon: CassetteTapeIcon },
  { id: "drums", label: "Drums", Icon: MetronomeIcon },
  { id: "mixer", label: "Mixer", Icon: FadersHorizontalIcon },
  { id: "settings", label: "Settings", Icon: SlidersHorizontalIcon },
  { id: "console", label: "Console", Icon: TerminalWindowIcon },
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
  disconnected: "No Pedal",
  connecting: "Connecting…",
  syncing: "Syncing…",
  connected: "Connected",
  reconnecting: "Reconnecting…",
};

const QUICK_CMDS = ["version", "help", "presets", "settings", "perf", "loop wave"];

function ParamControl({
  param,
  value,
  color,
  onChange,
}: {
  param: FwParam;
  value: number | null;
  color?: string;
  onChange: (v: number) => void;
}) {
  const cur = value ?? param.def ?? param.lo;
  if (param.fmt === "onoff") {
    const on = cur > 0.5;
    return (
      <div className="settings-row">
        <div className="settings-row-info">
          <span className="settings-row-label">{param.label}</span>
          {SETTING_HINTS[param.key] && (
            <span className="settings-row-hint">{SETTING_HINTS[param.key]}</span>
          )}
        </div>
        <button
          type="button"
          className="switch"
          role="switch"
          aria-checked={on}
          aria-label={param.label}
          onClick={() => onChange(on ? 0 : 1)}
        />
      </div>
    );
  }
  if (param.fmt === "list" && param.labels) {
    return (
      <div className="settings-row">
        <div className="settings-row-info">
          <span className="settings-row-label">{param.label}</span>
          {SETTING_HINTS[param.key] && (
            <span className="settings-row-hint">{SETTING_HINTS[param.key]}</span>
          )}
        </div>
        <select
          className="select"
          value={Math.round(cur)}
          onChange={(e) => onChange(Number(e.target.value))}
        >
          {param.labels.map((lbl, i) => (
            <option key={lbl} value={i}>
              {lbl}
            </option>
          ))}
        </select>
      </div>
    );
  }
  return (
    <div style={{ padding: "6px 0", borderBottom: "1px solid var(--line)" }}>
      <Slider param={param} value={value} color={color} onChange={onChange} />
      {SETTING_HINTS[param.key] && (
        <div className="settings-row-hint" style={{ marginTop: 2 }}>
          {SETTING_HINTS[param.key]}
        </div>
      )}
    </div>
  );
}

function ConnectionBar() {
  const status = useFwStore((s) => s.linkStatus);
  const ports = useFwStore((s) => s.ports);
  const connected = useFwStore((s) => s.connected);
  const webBt = useFwStore((s) => s.webBluetoothSupported);
  const activeTab = useFwStore((s) => s.activeTab);
  const fields = useFwStatus();
  const tunerOn = fields.tuner === "1";
  const drumsOn = fields.drums === "1";
  const loopState = fields.loop;
  const loopActive = loopState === "rec" || loopState === "dub" || loopState === "play";
  const dsp = num(fields, "dsp");
  const bat = fields.bat;
  const pct = bat != null && bat !== "?" ? Number(bat) : null;
  const [selectedPort, setSelectedPort] = useState("");

  useEffect(() => {
    if (!webBt) {
      void scanPorts();
    }
  }, [webBt]);

  return (
    <header className="topbar">
      <div className="brand">
        <span className="brand-mark" aria-hidden="true" />
        <span>Open Stomp</span>
      </div>

      <nav className="top-nav" aria-label="Pedal pages">
        {NAV_PAGES.map(({ id, label, Icon }) => (
          <button
            key={id}
            className={`top-nav-btn ${activeTab === id ? "active" : ""}`}
            aria-current={activeTab === id ? "page" : undefined}
            onClick={() => setTab(id)}
          >
            <Icon size={17} weight={activeTab === id ? "fill" : "regular"} />
            <span>{label}</span>
          </button>
        ))}
      </nav>

      <div className="topbar-end">
        <div className="tools" aria-label="Tools">
          <button
            className="tool-btn"
            aria-pressed={activeTab === "tuner"}
            title="Tuner"
            onClick={() => {
              if (connected && !tunerOn && activeTab !== "tuner") setTuner(true);
              setTab("tuner");
            }}
          >
            <GaugeIcon size={17} weight={tunerOn ? "fill" : "regular"} />
            Tuner
            {tunerOn && <span className="tool-btn-dot" />}
          </button>
          <button
            className="tool-btn"
            aria-pressed={activeTab === "looper"}
            title="Looper"
            onClick={() => setTab("looper")}
          >
            <CassetteTapeIcon size={17} weight={loopActive ? "fill" : "regular"} />
            Looper
            {loopActive && (
              <span
                className={`tool-btn-dot ${loopState === "rec" || loopState === "dub" ? "tool-btn-dot-rec" : ""}`}
              />
            )}
          </button>
          <button
            className="tool-btn"
            aria-pressed={activeTab === "drums"}
            title="Drums"
            onClick={() => setTab("drums")}
          >
            <MetronomeIcon size={17} weight={drumsOn ? "fill" : "regular"} />
            Drums
            {drumsOn && <span className="tool-btn-dot" />}
          </button>
          <button
            className="tool-btn"
            aria-pressed={activeTab === "mixer"}
            title="Mixer"
            onClick={() => setTab("mixer")}
          >
            <FadersHorizontalIcon size={17} weight={activeTab === "mixer" ? "fill" : "regular"} />
            Mixer
          </button>
        </div>

        <span className="topbar-divider" />

        {dsp != null && (
          <span className={`fw-topbar-stat ${dsp >= 90 ? "fw-topbar-warn" : ""}`}>
            DSP <b>{Math.round(dsp)}%</b>
          </span>
        )}
        {pct != null && (
          <span className={`fw-topbar-stat ${pct <= 10 ? "fw-topbar-warn" : ""}`}>
            Battery <b>{pct}%</b>
          </span>
        )}

        <span className="status-pill">
          <span className={`status-dot ${status}`} />
          <span>{STATUS_LABELS[status] ?? status}</span>
        </span>

        {!connected && !webBt && ports.length > 0 && (
          <select
            className="select"
            aria-label="MIDI Port"
            style={{ minHeight: 34 }}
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
          <button
            className="btn btn-sm btn-primary"
            style={{ minHeight: 34 }}
            onClick={() => {
              if (webBt) {
                void connectBluetooth();
              } else {
                void connectPedal(selectedPort || undefined);
              }
            }}
          >
            <PlugIcon size={15} />
            Connect
          </button>
        ) : (
          <>
            <button
              className="btn btn-sm"
              style={{ minHeight: 34, minWidth: 34, padding: "0 8px" }}
              title="Refresh"
              aria-label="Refresh"
              onClick={() => void refreshAll()}
            >
              <ArrowsClockwiseIcon size={15} />
            </button>
            <button
              className="btn btn-sm btn-danger"
              style={{ minHeight: 34 }}
              onClick={() => disconnectPedal()}
            >
              Disconnect
            </button>
          </>
        )}
      </div>
    </header>
  );
}

function PresetSidebar() {
  const presets = useFwStore((s) => s.presets);
  const fields = useFwStatus();
  const active = Math.round(num(fields, "preset") ?? 1);
  const [filter, setFilter] = useState("");
  const q = filter.trim().toLowerCase();

  const items = presets
    .map((n, i) => ({ id: i + 1, name: n }))
    .filter((p) => {
      if (!q) return true;
      return String(p.id).includes(q) || (p.name ?? "").toLowerCase().includes(q);
    });

  return (
    <aside className="preset-sidebar" aria-label="Preset list">
      <div className="preset-sidebar-head">
        <div className="row" style={{ justifyContent: "space-between" }}>
          <strong style={{ fontSize: 15 }}>Presets</strong>
          <button
            className="btn btn-sm"
            style={{ minHeight: 28, padding: "0 8px" }}
            onClick={() => setTab("presets")}
          >
            Manage
          </button>
        </div>
        <div className="search-box">
          <MagnifyingGlassIcon size={15} />
          <input
            placeholder="Search presets…"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          />
          {filter && (
            <button
              type="button"
              style={{ border: "none", background: "none", color: "var(--text-3)", cursor: "pointer", padding: 0, display: "grid" }}
              onClick={() => setFilter("")}
              aria-label="Clear search"
            >
              <XIcon size={13} />
            </button>
          )}
        </div>
      </div>
      <div className="preset-sidebar-list">
        {items.map((p) => (
          <button
            key={p.id}
            className={`preset-row ${active === p.id ? "active" : ""}`}
            onClick={() => loadPreset(p.id)}
          >
            <span className="preset-num">{String(p.id).padStart(2, "0")}</span>
            <span className="preset-row-name">{p.name ?? "(empty)"}</span>
          </button>
        ))}
      </div>
    </aside>
  );
}

function NoMidiGuide() {
  return (
    <div className="card">
      <h2 className="card-title" style={{ marginBottom: 8 }}>
        Bluetooth / Web MIDI not available
      </h2>
      <p style={{ color: "var(--text-2)", lineHeight: 1.5, margin: "0 0 10px 0" }}>
        To connect wirelessly to your <strong>Open Stomp</strong> pedal:
      </p>
      <ul style={{ color: "var(--text-2)", lineHeight: 1.7, margin: "0 0 12px 0" }}>
        <li>
          <strong>iPhone / iPad:</strong> open this page in <strong>MIDIWeb Browser</strong> (supports{" "}
          <code>requestMIDIAccess({"{ sysex: true }"})</code> and offline mode).
        </li>
        <li>
          <strong>PC / Android:</strong> use <strong>Google Chrome</strong> or <strong>Microsoft Edge</strong>.
        </li>
      </ul>
      <button className="btn btn-primary" onClick={() => void scanPorts()}>
        Retry detection
      </button>
    </div>
  );
}

function SaveAsModal({
  initialPreset,
  initialName,
  onClose,
}: {
  initialPreset: number;
  initialName: string;
  onClose: () => void;
}) {
  const [slot, setSlot] = useState(initialPreset);
  const [name, setName] = useState(initialName);
  const presets = useFwStore((s) => s.presets);

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <h3 className="modal-title">Save As…</h3>
        <div className="picker-field">
          <span className="picker-label">Slot (1–100)</span>
          <select
            className="select"
            value={slot}
            onChange={(e) => setSlot(Number(e.target.value))}
          >
            {presets.map((n, i) => (
              <option key={i} value={i + 1}>
                P{String(i + 1).padStart(2, "0")} — {n ?? "(empty)"}
              </option>
            ))}
          </select>
        </div>
        <div className="picker-field">
          <span className="picker-label">Preset Name</span>
          <input
            className="input"
            maxLength={23}
            autoFocus
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Preset name…"
          />
        </div>
        <div className="row" style={{ justifyContent: "flex-end" }}>
          <button className="btn btn-sm" onClick={onClose}>
            Cancel
          </button>
          <button
            className="btn btn-sm btn-primary"
            onClick={() => {
              savePreset(slot, name || `Preset_${slot}`);
              onClose();
            }}
          >
            <FloppyDiskIcon size={15} />
            Save
          </button>
        </div>
      </div>
    </div>
  );
}

function HeroPresetBar() {
  const fields = useFwStatus();
  const presets = useFwStore((s) => s.presets);
  const dirty = useFwStore((s) => s.dirty);
  const connected = useFwStore((s) => s.connected);
  const active = Math.round(num(fields, "preset") ?? 1);
  const scene = Math.round(num(fields, "scene") ?? 1);
  const name = presets[active - 1] ?? `Preset ${active}`;
  const pVol = num(fields, PRESET_VOLUME.key);
  const level = num(fields, "level");
  const input = fields.in;
  const fsMode = num(fields, "fs_mode");
  const loopState = fields.loop;
  const loopLen = num(fields, "loop_len_ms");
  const loopPos = num(fields, "loop_pos_ms");
  const [saveAsOpen, setSaveAsOpen] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        if (connected) savePreset(active, name);
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [connected, active, name]);

  const inputFrac =
    input && input !== "-inf" ? Math.max(0, Math.min(1, (parseFloat(input) + 60) / 60)) : 0;
  const inputText = !input
    ? "—"
    : input === "-inf"
      ? "Silent"
      : `${parseFloat(input).toFixed(1)} dB`;
  const inputHot = input != null && parseFloat(input) > -1;

  return (
    <>
      <div className="hero-preset">
        <div style={{ display: "flex", flexDirection: "column", gap: 4, minWidth: 0 }}>
          <div className="hero-preset-meta">
            <span className="hero-preset-label">P{String(active).padStart(2, "0")}</span>
            {pVol != null && Math.abs(pVol) >= 0.25 && (
              <span className="card-sub">Volume {formatValue(PRESET_VOLUME, pVol)}</span>
            )}
            {dirty && (
              <span className="hero-preset-unsaved">
                <span className="dirty-dot" />
                Unsaved changes
              </span>
            )}
          </div>
          <div className="hero-preset-name">{name}</div>
        </div>

        <div className="row" style={{ alignItems: "center" }}>
          <div className="row" style={{ gap: 6 }}>
            <span className="card-sub">Scene</span>
            <div className="choice-options" role="radiogroup" aria-label="Scene">
              {[1, 2, 3, 4].map((s) => (
                <button
                  key={s}
                  role="radio"
                  aria-checked={scene === s}
                  onClick={() => setScene(s)}
                >
                  {s}
                </button>
              ))}
            </div>
          </div>
          <button
            className="btn btn-sm"
            disabled={!connected}
            onClick={() => setSaveAsOpen(true)}
          >
            Save As…
          </button>
          <button
            className={`btn btn-sm ${dirty ? "btn-primary" : ""}`}
            disabled={!connected}
            title={`Save into P${String(active).padStart(2, "0")} (Ctrl+S)`}
            onClick={() => savePreset(active, name)}
          >
            Save
          </button>
        </div>
      </div>

      <div className="fw-live">
        <span className="fw-stat" title="Pedal master knob (read-only)">
          <span className="fw-stat-label">Master</span>
          <span className="fw-stat-value">
            {level == null ? "—" : `${Math.round(level * 100)}%`}
          </span>
        </span>

        <div className="fw-meter">
          <span className="fw-stat-label">Input</span>
          <span className={`fw-meter-bar ${inputHot ? "fw-meter-hot" : ""}`}>
            <span style={{ width: `${inputFrac * 100}%` }} />
          </span>
          <span className="fw-stat-value">{inputText}</span>
        </div>

        {loopState != null && (
          <div className="fw-looper-inline">
            <span className="fw-stat-label">Looper</span>
            <span className="fw-stat-value">{LOOP_STATES[loopState] ?? loopState}</span>
            {loopState !== "empty" && loopLen != null && loopPos != null && (
              <span className="card-sub">
                {loopSeconds(loopPos)} / {loopSeconds(loopLen)}
              </span>
            )}
            <button
              className="btn btn-sm"
              style={{ minHeight: 28, padding: "0 8px" }}
              onClick={() => sendLoopAction("a")}
            >
              {loopState === "empty" ? "Rec" : loopState === "play" ? "Dub" : "Play"}
            </button>
            {loopState !== "empty" && (
              <button
                className="btn btn-sm"
                style={{ minHeight: 28, padding: "0 8px" }}
                onClick={() => sendLoopAction("b")}
              >
                {loopState === "stop" ? "Play" : "Stop"}
              </button>
            )}
          </div>
        )}

        {fsMode != null && FOOTSWITCH_MODES[Math.round(fsMode)] && (
          <span className="fw-stat">
            <span className="fw-stat-label">Footswitches</span>
            <span className="fw-stat-value">{FOOTSWITCH_MODES[Math.round(fsMode)]}</span>
          </span>
        )}
      </div>

      {saveAsOpen && (
        <SaveAsModal
          initialPreset={active}
          initialName={name}
          onClose={() => setSaveAsOpen(false)}
        />
      )}
    </>
  );
}

function SlotPicker({ id }: { id: "amp" | "cab" | "amp2" | "cab2" }) {
  const fields = useFwStatus();
  const namSlots = useFwStore((s) => s.namSlots);
  const irSlots = useFwStore((s) => s.irSlots);
  const isAmp = id === "amp" || id === "amp2";
  const slots = isAmp ? namSlots : irSlots;
  const key = SLOT_PICKERS[id];
  const curEntry = Math.round(num(fields, key) ?? 0);
  const list = useMemo(() => models(slots), [slots]);
  const at = locate(list, curEntry);
  const gIdx = at ? at[0] : 0;
  const group = list[gIdx];

  if (list.length === 0) {
    return (
      <div className="card-sub">
        Connect your pedal and press refresh to load {isAmp ? "NAM models" : "IRs"}.
      </div>
    );
  }

  const hasVariants = Boolean(group && group.variants.length > 1);

  return (
    <div className={`picker-row ${hasVariants ? "picker-row-variants" : ""}`} style={{ marginBottom: 0 }}>
      <div className="picker-field">
        <span className="picker-label">{isAmp ? "NAM Model" : "IR"}</span>
        <select
          className="select"
          value={gIdx}
          onChange={(e) => {
            const targetEntry = switchModel(list, curEntry, Number(e.target.value));
            fwSet(key, targetEntry);
          }}
        >
          {list.map((m, i) => (
            <option key={m.name + i} value={i}>
              {m.name}
            </option>
          ))}
        </select>
      </div>
      {hasVariants && group && (
        <div className="picker-field">
          <span className="picker-label">Variant</span>
          <select
            className="select"
            value={curEntry}
            onChange={(e) => fwSet(key, Number(e.target.value))}
          >
            {group.variants.map((v) => (
              <option key={v.entry} value={v.entry}>
                {v.variant}
              </option>
            ))}
          </select>
        </div>
      )}
    </div>
  );
}

function SoundView() {
  const fields = useFwStatus();
  const selected = useFwStore((s) => s.selectedBlock);
  const fxModules = useFwStore((s) => s.fxModules);
  const fxLoaded = useFwStore((s) => s.fxLoaded);
  const order = chainOrder(fields);
  const lvb = useMemo(() => parseLvb(fields.lvb), [fields.lvb]);

  const activeId: InstId = order.includes(selected) ? selected : (order[0] ?? "amp");
  const block = instBlock(activeId);
  const isOn = block.on ? (num(fields, block.on) ?? 1) > 0.5 : true;
  const typeParam = block.type;
  const typeIdx = typeParam ? Math.round(num(fields, typeParam.key) ?? typeParam.def ?? 0) : 0;
  const blockLevels = lvb?.get(activeId) ?? null;

  const typeChoices = useMemo(
    () =>
      typeParam
        ? typeChoicesForBlock(block.kind, typeParam.labels, fxModules, typeIdx, fxLoaded)
        : [],
    [block.kind, typeParam, fxModules, typeIdx, fxLoaded]
  );

  const visibleParams = useMemo(() => {
    if (isInstalledNum(typeIdx)) {
      const m = findInstalledModule(block.kind, fxModules, typeIdx);
      return m ? m.knobs.slice(0, 8).map((k, j) => knobParam(k, knobKey(activeId, j))) : [];
    }
    return typeParam && typeParam.hi != null && typeIdx > typeParam.hi ? [] : block.params(typeIdx);
  }, [block, typeIdx, typeParam, fxModules, activeId]);
  const knobs = visibleParams.filter((p) => p.fmt !== "onoff" && p.fmt !== "list");
  const extras = visibleParams.filter((p) => p.fmt === "onoff" || p.fmt === "list");

  const activeSubtitle =
    activeId === "amp"
      ? (fields.nam ?? "—").replace(/_/g, " ")
      : activeId === "cab"
        ? (fields.ir ?? "—").replace(/_/g, " ")
        : typeParam
          ? resolveTypeLabel(block.kind, typeParam.labels, fxModules, typeIdx, fxLoaded)
          : block.name;

  return (
    <>
      <HeroPresetBar />
      <SignalChain lvb={lvb} />

      <div
        className={`detail-card ${isOn ? "" : "detail-card-off"}`}
        data-module={block.module}
      >
        <div className="card-head" style={{ marginBottom: 0 }}>
          <div>
            <div className="detail-eyebrow">{block.name}</div>
            <h2 className="detail-heading">{activeSubtitle}</h2>
          </div>
          {block.on && (
            <button
              type="button"
              className="switch"
              role="switch"
              aria-checked={isOn}
              aria-label={`Toggle ${block.name}`}
              onClick={() => fwSet(block.on!, isOn ? 0 : 1)}
            />
          )}
        </div>

        <div className="params-area" style={{ display: "flex", flexDirection: "column", gap: 14 }}>
          {blockLevels && (
            <div className="block-meters">
              <div className="meter-row">
                <span className="meter-label">In</span>
                <LevelMeter db={blockLevels[0]} horizontal />
                <span className="meter-val">{meterText(blockLevels[0])}</span>
              </div>
              <div className="meter-row">
                <span className="meter-label">Out</span>
                <LevelMeter db={blockLevels[1]} horizontal />
                <span className="meter-val">{meterText(blockLevels[1])}</span>
              </div>
            </div>
          )}

          {isSlotBlock(activeId) && <SlotPicker id={activeId} />}

          {typeParam && typeChoices.length > 0 && (
            <div className="type-strip" style={{ marginBottom: 0 }}>
              {typeChoices.map((c) => (
                <button
                  key={`${c.value}-${c.label}`}
                  className={`type-pill ${typeIdx === c.value ? "active" : ""}`}
                  onClick={() => fwSet(typeParam.key, c.value)}
                >
                  {c.label}
                </button>
              ))}
            </div>
          )}

          <div className="grid-knobs">
            {knobs.map((p) => (
              <Knob
                key={p.key}
                param={p}
                value={num(fields, p.key)}
                color="var(--mod)"
                onChange={(v) => fwSet(p.key, v)}
              />
            ))}
          </div>

          {extras.length > 0 && (
            <div className="detail-extras">
              {extras.map((p) => (
                <ParamControl
                  key={p.key}
                  param={p}
                  value={num(fields, p.key)}
                  onChange={(v) => fwSet(p.key, v)}
                />
              ))}
            </div>
          )}
        </div>
      </div>
    </>
  );
}

function EqView() {
  const fields = useFwStatus();
  const eqBlock = instBlock("eq");
  const typeParam = eqBlock.type!;
  const eqType = Math.round(num(fields, typeParam.key) ?? 0);
  const eqOn = eqBlock.on ? (num(fields, eqBlock.on) ?? 1) > 0.5 : true;

  const activeParams = useMemo(() => eqBlock.params(eqType), [eqBlock, eqType]);
  const curveValues = activeParams.map((p) => num(fields, p.key) ?? p.def ?? 0);
  const presets = EQ_PRESETS[eqType] ?? [];

  return (
    <div className={`detail-card ${eqOn ? "" : "detail-card-off"}`} data-module="eq">
      <div className="card-head" style={{ marginBottom: 0 }}>
        <div>
          <div className="detail-eyebrow">Equalizer</div>
          <h2 className="detail-heading">{EQ_TYPES[eqType] ?? "Parametric"}</h2>
        </div>
        {eqBlock.on && (
          <button
            type="button"
            className="switch"
            role="switch"
            aria-checked={eqOn}
            aria-label="Toggle EQ"
            onClick={() => fwSet(eqBlock.on!, eqOn ? 0 : 1)}
          />
        )}
      </div>

      <div className="params-area">
        <div className="type-strip">
          {EQ_TYPES.map((lbl, i) => (
            <button
              key={lbl}
              className={`type-pill ${eqType === i ? "active" : ""}`}
              onClick={() => fwSet(typeParam.key, i)}
            >
              {lbl}
            </button>
          ))}
        </div>

        <EqCurve type={eqType} values={curveValues} />

        {presets.length > 0 && (
          <div className="type-strip">
            {presets.map((pr) => (
              <button
                key={pr.name}
                className="btn btn-sm"
                onClick={() => {
                  activeParams.forEach((p, idx) => {
                    const val = pr.values[idx];
                    if (val != null) fwSet(p.key, val);
                  });
                }}
              >
                {pr.name}
              </button>
            ))}
          </div>
        )}

        <div className="eq-grid">
          {activeParams.map((p) => (
            <Knob
              key={p.key}
              param={p}
              value={num(fields, p.key)}
              color="var(--mod-eq)"
              onChange={(v) => fwSet(p.key, v)}
            />
          ))}
        </div>
      </div>
    </div>
  );
}

function PresetsView() {
  const presets = useFwStore((s) => s.presets);
  const fields = useFwStatus();
  const active = Math.round(num(fields, "preset") ?? 1);
  const [name, setName] = useState("");
  const [filter, setFilter] = useState("");

  const q = filter.trim().toLowerCase();
  const items = presets
    .map((n, i) => ({ id: i + 1, name: n }))
    .filter((p) => (!q ? true : String(p.id).includes(q) || (p.name ?? "").toLowerCase().includes(q)));

  return (
    <>
      <div className="card">
        <div className="card-head">
          <h2 className="card-title">Current Preset P{String(active).padStart(2, "0")}</h2>
          <span className="card-sub">{presets[active - 1] ?? "(empty)"}</span>
        </div>
        <div className="row">
          <input
            className="input"
            style={{ flex: 1, minWidth: 160 }}
            placeholder="New preset name (max 23 chars)…"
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
            <FloppyDiskIcon size={15} /> Save
          </button>
          <button
            className="btn"
            disabled={!name.trim()}
            onClick={() => {
              renamePreset(active, name);
              setName("");
            }}
          >
            Rename
          </button>
          <button className="btn" onClick={() => newPreset(active, true)}>
            New Free
          </button>
          <button className="btn btn-danger" onClick={() => deletePreset(active)}>
            <TrashIcon size={15} /> Delete
          </button>
        </div>
      </div>

      <div className="card">
        <div className="card-head">
          <h2 className="card-title">All Presets (1–100)</h2>
          <div className="search-box" style={{ minWidth: 200 }}>
            <MagnifyingGlassIcon size={15} />
            <input
              placeholder="Search presets…"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
            />
          </div>
        </div>
        <div className="preset-list">
          {items.map((p) => (
            <button
              key={p.id}
              className={`preset-item ${active === p.id ? "active" : ""}`}
              onClick={() => loadPreset(p.id)}
            >
              <span className="preset-num">{String(p.id).padStart(2, "0")}</span>
              <span>{p.name ?? "(empty)"}</span>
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
  const rawCents = num(fields, "tun_cents") ?? 0;
  const cents = Math.round(rawCents);
  const hz = num(fields, "tun_hz") ?? 0;
  const inTune = live && Math.abs(cents) <= 5;
  const pct = Math.max(0, Math.min(100, 50 + rawCents));

  return (
    <div className="card">
      <div className="card-head">
        <h2 className="card-title">Tuner</h2>
        <button className={`btn ${on ? "btn-active-tool" : "btn-primary"}`} onClick={() => setTuner(!on)}>
          <GaugeIcon size={16} />
          {on ? "Turn Off" : "Turn On"}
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
            ? `${inTune ? "In tune" : cents < 0 ? "Flat" : "Sharp"} · ${cents > 0 ? "+" : ""}${cents} cents${hz > 0 ? ` · ${hz.toFixed(1)} Hz` : ""}`
            : on
              ? "Play a string…"
              : "Turn on the tuner to start"}
        </div>
      </div>
    </div>
  );
}

function LooperView() {
  const fields = useFwStatus();
  const wave = useFwStore((s) => s.loopWave);
  const settings = useFwStore((s) => s.settings);
  const st = fields.loop ?? "empty";
  const len = num(fields, "loop_len_ms");
  const pos = num(fields, "loop_pos_ms");
  const undo = num(fields, "loop_undo") ?? 0;
  const playBits = num(fields, "loop_play") ?? 0;
  const canUndo = (undo & 1) !== 0;
  const canRedo = (undo & 2) !== 0;
  const rev = (playBits & 1) !== 0;
  const half = (playBits & 2) !== 0;
  const frac = len && len > 0 && pos != null ? Math.max(0, Math.min(1, pos / len)) : 0;

  const loopSettings = SETTINGS_GROUPS.find((g) => g.title === "Looper")?.settings ?? [];

  return (
    <div className="detail-card" data-module="loop">
      <div className="card-head" style={{ marginBottom: 0 }}>
        <div>
          <div className="detail-eyebrow">Looper</div>
          <h2 className="detail-heading">
            {LOOP_STATES[st] ?? st} · {loopSeconds(pos)} / {loopSeconds(len)}
          </h2>
        </div>
        <button className="btn btn-sm" onClick={requestLoopWave}>
          <WaveformIcon size={15} /> Load waveform
        </button>
      </div>

      {wave.length > 0 ? (
        <svg
          className={`looper-wave looper-wave-${st}`}
          viewBox={`0 0 ${wave.length} 48`}
          preserveAspectRatio="none"
        >
          <path
            className="looper-wave-rest"
            d={wave.map((p, i) => `M${i + 0.5} ${24 - Math.max(1, (p / 255) * 40) / 2}v${Math.max(1, (p / 255) * 40)}`).join("")}
          />
          <path
            className="looper-wave-played"
            d={wave
              .slice(0, Math.round(frac * wave.length))
              .map((p, i) => `M${i + 0.5} ${24 - Math.max(1, (p / 255) * 40) / 2}v${Math.max(1, (p / 255) * 40)}`).join("")}
          />
        </svg>
      ) : (
        <div className={`loop-bar loop-bar-${st}`}>
          <div className="loop-bar-fill" style={{ width: `${frac * 100}%` }} />
        </div>
      )}

      <div className="row">
        <button className="btn btn-primary" onClick={() => sendLoopAction("a")}>
          <RecordIcon size={15} weight="fill" /> Rec / Play / Overdub
        </button>
        <button className="btn" onClick={() => sendLoopAction("b")}>
          <StopIcon size={15} weight="fill" /> Stop / Play
        </button>
        <button className="btn" disabled={!canUndo && undo > 0} onClick={() => sendLoopAction("undo")}>
          <ArrowCounterClockwiseIcon size={15} /> Undo
        </button>
        <button className="btn" disabled={!canRedo && undo > 0} onClick={() => sendLoopAction("redo")}>
          <ArrowClockwiseIcon size={15} /> Redo
        </button>
        <button className="btn btn-danger" onClick={() => sendLoopAction("clear")}>
          <TrashIcon size={15} /> Clear
        </button>
      </div>

      <div className="row">
        <button
          className={`btn btn-sm ${half ? "btn-active-tool" : ""}`}
          onClick={() => sendLoopAction(half ? "half off" : "half on")}
        >
          ½ Speed {half ? "ON" : "OFF"}
        </button>
        <button
          className={`btn btn-sm ${rev ? "btn-active-tool" : ""}`}
          onClick={() => sendLoopAction(rev ? "rev off" : "rev on")}
        >
          <RewindIcon size={14} weight={rev ? "fill" : "regular"} /> Reverse {rev ? "ON" : "OFF"}
        </button>
      </div>

      {loopSettings.length > 0 && (
        <div>
          <h3 className="card-title" style={{ fontSize: 13, marginBottom: 8 }}>
            Looper Settings
          </h3>
          {loopSettings.map((s) => (
            <ParamControl
              key={s.key}
              param={s}
              value={settings[s.key] ?? SETTING_DEFAULTS[s.key] ?? null}
              onChange={(v) => fwSet(s.key, v)}
            />
          ))}
        </div>
      )}
    </div>
  );
}

function DrumsView() {
  const fields = useFwStatus();
  const settings = useFwStore((s) => s.settings);
  const playing = fields.drums === "1";
  const pat = Math.round(settings.dr_pat ?? num(fields, "dr_pat") ?? 0);
  const bpm = settings.dr_bpm ?? num(fields, "dr_bpm") ?? 120;
  const level = settings.dr_level ?? num(fields, "dr_level") ?? -6;

  const taps = useRef<number[]>([]);
  const tap = () => {
    const now = performance.now();
    const t = taps.current;
    if (t.length && now - t[t.length - 1] > 2000) t.length = 0;
    t.push(now);
    if (t.length > 5) t.shift();
    if (t.length < 2) return;
    const calc = Math.round(60000 / ((t[t.length - 1] - t[0]) / (t.length - 1)));
    fwSet("dr_bpm", Math.min(240, Math.max(40, calc)));
  };

  const bpmParam: FwParam = { key: "dr_bpm", label: "Tempo", lo: 40, hi: 240, fmt: "bpm", step: 1 };
  const lvlParam: FwParam = { key: "dr_level", label: "Level", lo: -24, hi: 6, fmt: "db", step: 1 };

  return (
    <div className="detail-card" data-module="drum">
      <div className="card-head" style={{ marginBottom: 0 }}>
        <div>
          <div className="detail-eyebrow">Drum Machine</div>
          <h2 className="detail-heading">
            {DRUM_PATTERNS[pat] ?? `Pattern ${pat + 1}`} · {Math.round(bpm)} BPM
          </h2>
        </div>
        <div className="row">
          <button className="btn btn-sm" onClick={tap}>
            Tap
          </button>
          <button
            className={`btn ${playing ? "btn-active-tool" : "btn-primary"}`}
            onClick={() => setDrums(!playing)}
          >
            {playing ? (
              <>
                <StopIcon size={15} weight="fill" /> Stop
              </>
            ) : (
              <>
                <PlayIcon size={15} weight="fill" /> Play
              </>
            )}
          </button>
        </div>
      </div>

      <div>
        <Slider param={bpmParam} value={bpm} color="var(--mod-drum)" onChange={(v) => fwSet("dr_bpm", v)} />
        <Slider param={lvlParam} value={level} color="var(--mod-drum)" onChange={(v) => fwSet("dr_level", v)} />
      </div>

      <div className="pattern-grid" role="group" aria-label="Drum patterns">
        {DRUM_PATTERNS.map((name, i) => (
          <button
            key={name}
            className="pattern-btn"
            aria-pressed={i === pat}
            onClick={() => fwSet("dr_pat", i)}
          >
            {name}
          </button>
        ))}
      </div>
    </div>
  );
}

const MIX_META: { param: FwParam; meter: keyof Levels; sub: string }[] = [
  { param: MIXER_SETTINGS[0], meter: "out", sub: "Pedal sound" },
  { param: MIXER_SETTINGS[1], meter: "play", sub: "USB audio" },
  { param: MIXER_SETTINGS[2], meter: "loop", sub: "Loop playback" },
  { param: MIXER_SETTINGS[3], meter: "drums", sub: "Beat & click" },
];

function MixerView() {
  const fields = useFwStatus();
  const settings = useFwStore((s) => s.settings);
  const lv = useMemo(() => parseLv(fields.lv), [fields.lv]);
  const metersSetting = MIXER_SETTINGS[4];
  const metersOn = (settings[metersSetting.key] ?? SETTING_DEFAULTS[metersSetting.key] ?? 0) > 0.5;

  return (
    <div className="card">
      <div className="card-head">
        <div>
          <h2 className="card-title">Mixer</h2>
          <span className="card-sub">
            Double-click any fader to reset · Master knob sets overall output
          </span>
        </div>
        <div className="row">
          <span className="card-sub">Level meters</span>
          <button
            type="button"
            className="switch"
            role="switch"
            aria-checked={metersOn}
            aria-label="Level meters"
            onClick={() => fwSet(metersSetting.key, metersOn ? 0 : 1)}
          />
        </div>
      </div>

      <div className="mix-board">
        <div className="mix-group">
          <div className="mix-caption">This preset</div>
          <div className="mix-strips">
            <div className="mix-strip">
              <div className="mix-head">
                <span className="mix-name">{PRESET_VOLUME.label}</span>
                <span className="mix-sub">Saved w/ preset</span>
              </div>
              <div className="mix-body">
                <VerticalFader
                  param={PRESET_VOLUME}
                  value={num(fields, PRESET_VOLUME.key) ?? 0}
                  home={0}
                  onChange={(v) => fwSet(PRESET_VOLUME.key, v)}
                />
                {lv && <LevelMeter db={lv.out} label="Out" />}
              </div>
            </div>
          </div>
        </div>

        <div className="mix-group">
          <div className="mix-caption">Pedal levels</div>
          <div className="mix-strips">
            {MIX_META.map((ch) => (
              <div key={ch.param.key} className="mix-strip">
                <div className="mix-head">
                  <span className="mix-name">{ch.param.label}</span>
                  <span className="mix-sub">{ch.sub}</span>
                </div>
                <div className="mix-body">
                  <VerticalFader
                    param={ch.param}
                    value={settings[ch.param.key] ?? SETTING_DEFAULTS[ch.param.key] ?? null}
                    home={SETTING_DEFAULTS[ch.param.key] ?? 0}
                    onChange={(v) => fwSet(ch.param.key, v)}
                  />
                  {lv && <LevelMeter db={lv[ch.meter]} label={ch.param.label} />}
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

function SettingsView() {
  const fields = useFwStatus();
  const settings = useFwStore((s) => s.settings);
  const version = useFwStore((s) => s.version);
  const groupIdx = useFwStore((s) => s.settingsGroup);
  const [theme, setTheme] = useState(
    () => localStorage.getItem("os-web-theme") ?? "graphite"
  );

  const applyTheme = (t: string) => {
    setTheme(t);
    localStorage.setItem("os-web-theme", t);
    document.documentElement.setAttribute("data-theme", t);
  };

  const group = SETTINGS_GROUPS[groupIdx] ?? SETTINGS_GROUPS[0];

  return (
    <>
      <div className="card">
        <div className="card-head">
          <h2 className="card-title">Pedal Settings</h2>
          <span className="card-sub">Global settings stored on the pedal</span>
        </div>
        <div className="settings-layout">
          <div className="settings-nav">
            {SETTINGS_GROUPS.map((g, i) => (
              <button
                key={g.title}
                className={`btn btn-sm ${groupIdx === i ? "btn-primary" : ""}`}
                style={{ justifyContent: "flex-start" }}
                onClick={() => setSettingsGroup(i)}
              >
                {g.title}
              </button>
            ))}
          </div>
          <div>
            {group.settings.filter((s) => !s.newer || s.key in settings || !Object.keys(settings).length).map((s) => (
              <ParamControl
                key={s.key}
                param={s.key === "fs_left" || s.key === "fs_right" ? { ...s, labels: footswitchJobs("pos_drive4" in fields) } : s}
                value={settings[s.key] ?? SETTING_DEFAULTS[s.key] ?? null}
                onChange={(v) => fwSet(s.key, v)}
              />
            ))}
          </div>
        </div>
      </div>

      <div className="card">
        <div className="card-head">
          <h2 className="card-title">Appearance</h2>
          <span className="card-sub">All 9 Open Stomp Manager themes</span>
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
          <h2 className="card-title">Remote Control</h2>
          <span className="card-sub">Hardware encoder, buttons & footswitches</span>
        </div>
        <div className="row">
          <button className="btn btn-sm" onClick={() => sendUi("ccw")}>
            <ArrowCounterClockwiseIcon size={14} /> CCW
          </button>
          <button className="btn btn-sm" onClick={() => sendUi("cw")}>
            <ArrowClockwiseIcon size={14} /> CW
          </button>
          <button className="btn btn-sm" onClick={() => sendUi("press")}>Press</button>
          <button className="btn btn-sm" onClick={() => sendUi("back")}>Back</button>
          <button className="btn btn-sm" onClick={() => sendUi("sys")}>Sys</button>
          <button className="btn btn-sm" onClick={() => sendUi("savebtn")}>Save Btn</button>
          <button className="btn btn-sm" onClick={() => sendUi("geqbtn")}>GEQ Btn</button>
          <button className="btn btn-sm" onClick={() => sendUi("fsl")}>FS Left</button>
          <button className="btn btn-sm" onClick={() => sendUi("fsr")}>FS Right</button>
          <button className="btn btn-sm" onClick={() => sendUi("fsboth")}>FS Both</button>
          <button className="btn btn-sm" onClick={() => sendUi("fshold")}>FS Hold</button>
        </div>
      </div>

      <div className="card">
        <h2 className="card-title" style={{ marginBottom: 12 }}>Hardware Status</h2>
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
            <div className="info-label">Battery</div>
            <div className="info-val">{fields.bat ?? "—"}</div>
          </div>
          <div className="info-tile">
            <div className="info-label">Firmware</div>
            <div className="info-val" style={{ fontSize: 13 }}>{version ?? "—"}</div>
          </div>
        </div>
      </div>

      <CustomEffectsCard />
    </>
  );
}

function CustomEffectsCard() {
  const fxModules = useFwStore((s) => s.fxModules);
  const fxStore = useFwStore((s) => s.fxStore);
  const connected = useFwStore((s) => s.connected);

  return (
    <div className="card">
      <div className="card-head">
        <h2 className="card-title">Installed & Custom Effects</h2>
        <span className="card-sub">
          {fxStore
            ? `${fxModules.length} modules${
                fxStore.storeUsed != null && fxStore.storeCap != null
                  ? ` · store ${fxStore.storeUsed}/${fxStore.storeCap}`
                  : ""
              }`
            : "Loaded via fxlist / fxinfo"}
        </span>
      </div>
      {fxModules.length === 0 ? (
        <div className="card-sub" style={{ display: "block", padding: "6px 0" }}>
          {connected
            ? "No custom or installed effect modules reported by the pedal."
            : "Connect to the pedal to load installed effect modules."}
        </div>
      ) : (
        <div className="info-grid">
          {fxModules.map((m) => (
            <div key={`${m.index}-${m.id ?? m.name}`} className="info-tile">
              <div className="info-label">
                {[m.kind, m.origin].filter(Boolean).join(" · ") || `FX #${m.index}`}
              </div>
              <div className="info-val" style={{ fontSize: 13, fontWeight: 600 }}>
                {m.name}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function ConsoleView() {
  const log = useFwStore((s) => s.consoleLog);
  const [cmd, setCmd] = useState("");
  const [copied, setCopied] = useState(false);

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
        <h2 className="card-title">BLE Console</h2>
        <div className="row">
          <button className="btn btn-sm btn-primary" onClick={() => downloadDebugLog()}>
            <DownloadSimpleIcon size={15} /> Download log (.txt)
          </button>
          <button
            className="btn btn-sm"
            onClick={async () => {
              const ok = await copyDebugLog();
              if (ok) {
                setCopied(true);
                setTimeout(() => setCopied(false), 1800);
              }
            }}
          >
            {copied ? <CheckIcon size={15} /> : <CopyIcon size={15} />}
            {copied ? "Copied" : "Copy log"}
          </button>
          <button
            className="btn btn-sm"
            onClick={() => {
              clearConsole();
              clearDebugLog();
            }}
          >
            <TrashIcon size={15} /> Clear
          </button>
        </div>
      </div>
      <div className="type-strip">
        {QUICK_CMDS.map((q) => (
          <button key={q} className="type-pill" onClick={() => void sendCommand(q)}>
            {q}
          </button>
        ))}
      </div>
      <div className="console-log">
        {log.length === 0 ? (
          <div style={{ color: "var(--text-3)" }}>No messages yet…</div>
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
          placeholder="Raw command (e.g. version, help, presets, perf)…"
          value={cmd}
          onChange={(e) => setCmd(e.target.value)}
        />
        <button className="btn btn-primary" type="submit">
          <PaperPlaneRightIcon size={15} /> Send
        </button>
      </form>
    </div>
  );
}

export default function App() {
  const activeTab = useFwStore((s) => s.activeTab);
  const webMidiSupported = useFwStore((s) => s.webMidiSupported);
  const webBtSupported = useFwStore((s) => s.webBluetoothSupported);
  const error = useFwStore((s) => s.error);
  const { isOffline, updateReady } = usePwaState();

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
        <PresetSidebar />

        <main className="main-content">
          {updateReady && (
            <div className="pwa-banner pwa-banner-update" role="status">
              <span>A new version of Open Stomp Web Manager is ready.</span>
              <button className="btn btn-sm btn-primary" onClick={applyPwaUpdate}>
                Reload
              </button>
            </div>
          )}
          {isOffline && (
            <div className="pwa-banner pwa-banner-offline" role="status">
              <span>Offline mode — app loaded from local cache.</span>
            </div>
          )}
          {error && (
            <div className="banner-err">
              <span>{error}</span>
              <div className="row">
                <button className="btn btn-sm" onClick={() => downloadDebugLog()}>
                  <DownloadSimpleIcon size={14} /> Download log
                </button>
                <button className="btn btn-sm" onClick={clearError}>
                  OK
                </button>
              </div>
            </div>
          )}
          {!webMidiSupported && !webBtSupported && <NoMidiGuide />}
          {renderView()}
        </main>
      </div>

      <nav className="bottomnav" aria-label="Mobile navigation">
        {MOBILE_TABS.map(({ id, label, Icon }) => (
          <button
            key={id}
            className={`nav-btn ${activeTab === id ? "active" : ""}`}
            onClick={() => setTab(id)}
          >
            <Icon size={19} weight={activeTab === id ? "fill" : "regular"} />
            <span>{label}</span>
          </button>
        ))}
      </nav>
    </div>
  );
}
