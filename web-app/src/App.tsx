import { useEffect, useMemo, useRef, useState } from "react";
import { clearDebugLog, copyDebugLog, downloadDebugLog } from "./ble/debugLog";
import EqCurve from "./components/EqCurve";
import Knob from "./components/Knob";
import { LevelMeter } from "./components/LevelMeter";
import Slider from "./components/Slider";
import { meterText, parseLv, parseLvb } from "./fw/fwLevels";
import {
  ADD_KINDS,
  CHAIN_MAX,
  DRUM_PATTERNS,
  EQ_PRESETS,
  EQ_TYPES,
  formatValue,
  instBlock,
  isSlotBlock,
  LOOP_STATES,
  loopSeconds,
  MIXER_SETTINGS,
  nextOfKind,
  PRESET_VOLUME,
  SETTING_DEFAULTS,
  SETTING_HINTS,
  SETTINGS_GROUPS,
  SLOT_PICKERS,
  type FwParam,
  type InstId,
} from "./fw/fwParams";
import { locate, models, switchModel } from "./fw/fwSlots";
import {
  chainAction,
  chainOrder,
  clearConsole,
  clearError,
  connectBluetooth,
  connectPedal,
  deletePreset,
  disconnectPedal,
  fwSet,
  isFreeChain,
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
  setChainOrder,
  setDrums,
  setScene,
  setSelectedBlock,
  setSettingsGroup,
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
  connected: "BLE conectado",
  reconnecting: "Reconectando…",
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
  const [selectedPort, setSelectedPort] = useState("");

  useEffect(() => {
    void scanPorts();
  }, []);

  return (
    <header className="topbar">
      <div className="brand">
        <span className="brand-mark" aria-hidden="true" />
        <span>Open Stomp</span>
        <span className="status-pill">
          <span className={`status-dot ${status}`} />
          <span>{STATUS_LABELS[status] ?? status}</span>
        </span>
      </div>

      <nav className="top-nav" aria-label="Primary">
        {TABS.map((t) => (
          <button
            key={t.id}
            className={`top-nav-btn ${activeTab === t.id ? "active" : ""}`}
            onClick={() => setTab(t.id)}
          >
            <span className="top-nav-icon">{t.icon}</span>
            <span>{t.label}</span>
          </button>
        ))}
      </nav>

      <div className="row">
        {connected && (
          <>
            <button
              className={`btn btn-sm ${tunerOn ? "btn-active-tool" : ""}`}
              title="Tuner"
              onClick={() => {
                setTuner(!tunerOn);
                if (!tunerOn) setTab("tuner");
              }}
            >
              🎯
            </button>
            {drumsOn && (
              <button
                className="btn btn-sm btn-active-tool"
                onClick={() => setTab("drums")}
                title="Drums playing"
              >
                🥁
              </button>
            )}
            {loopActive && (
              <button
                className="btn btn-sm btn-active-tool"
                onClick={() => setTab("looper")}
                title="Looper active"
              >
                🔁
              </button>
            )}
          </>
        )}
        {!connected && webBt && (
          <button
            className="btn btn-sm btn-primary"
            title="Conectar directamente al servicio Bluetooth BLE-MIDI (recomendado en Windows/Android Chrome/Edge)"
            onClick={() => void connectBluetooth()}
          >
            Bluetooth directo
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
              Buscar MIDI
            </button>
            <button
              className={`btn btn-sm ${webBt ? "" : "btn-primary"}`}
              onClick={() => void connectPedal(selectedPort || undefined)}
            >
              Web MIDI
            </button>
          </>
        ) : (
          <>
            <button className="btn btn-sm" onClick={() => void refreshAll()}>
              ↻
            </button>
            <button className="btn btn-sm btn-danger" onClick={() => disconnectPedal()}>
              Salir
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
          <strong style={{ fontSize: 13 }}>Presets</strong>
          <button
            className="btn btn-sm"
            style={{ minHeight: 28, padding: "0 8px" }}
            onClick={() => setTab("presets")}
          >
            Gestionar
          </button>
        </div>
        <input
          className="input"
          style={{ minHeight: 34, fontSize: 12 }}
          placeholder="Buscar preset…"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
      </div>
      <div className="preset-sidebar-list">
        {items.map((p) => (
          <button
            key={p.id}
            className={`preset-row ${active === p.id ? "active" : ""}`}
            onClick={() => loadPreset(p.id)}
          >
            <span className="preset-num">{String(p.id).padStart(2, "0")}</span>
            <span className="preset-row-name">{p.name ?? "(vacío)"}</span>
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
  const active = Math.round(num(fields, "preset") ?? 1);
  const scene = Math.round(num(fields, "scene") ?? 1);
  const name = presets[active - 1] ?? `Preset ${active}`;
  const pVol = num(fields, PRESET_VOLUME.key);

  return (
    <div className="hero-preset">
      <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
        <div className="hero-preset-name">
          <span className="hero-preset-num">{String(active).padStart(2, "0")}</span>
          <span>{name}</span>
          {dirty && <span className="dirty-dot" title="Cambios sin guardar" />}
        </div>
        <div className="card-sub">
          Escena {scene} · Vol preset: {pVol == null ? "0.0 dB" : formatValue(PRESET_VOLUME, pVol)}
        </div>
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
        <button className="btn btn-sm" onClick={() => savePreset(active, name)}>
          💾 Guardar
        </button>
      </div>
    </div>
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
      <div className="card-sub" style={{ marginBottom: 12 }}>
        Conecta la pedalera y pulsa refrescar (↻) para cargar la lista de {isAmp ? "modelos NAM" : "IRs"}.
      </div>
    );
  }

  return (
    <div className="picker-row">
      <div className="picker-field">
        <span className="picker-label">{isAmp ? "Modelo NAM" : "Cab / IR"}</span>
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
      {group && group.variants.length > 1 && (
        <div className="picker-field">
          <span className="picker-label">Variante</span>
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
  const order = chainOrder(fields);
  const free = isFreeChain(fields);
  const lvb = useMemo(() => parseLvb(fields.lvb), [fields.lvb]);

  const activeId: InstId = order.includes(selected) ? selected : (order[0] ?? "amp");
  const block = instBlock(activeId);
  const isOn = block.on ? (num(fields, block.on) ?? 1) > 0.5 : true;
  const typeParam = block.type;
  const typeIdx = typeParam ? Math.round(num(fields, typeParam.key) ?? typeParam.def ?? 0) : 0;
  const blockLevels = lvb?.get(activeId) ?? null;

  const visibleParams = useMemo(() => block.params(typeIdx), [block, typeIdx]);

  const knobs = visibleParams.filter((p) => p.fmt !== "onoff" && p.fmt !== "list");
  const extras = visibleParams.filter((p) => p.fmt === "onoff" || p.fmt === "list");

  const idxInOrder = order.indexOf(activeId);
  const moveBlock = (dir: -1 | 1) => {
    const nextIdx = idxInOrder + dir;
    if (idxInOrder < 0 || nextIdx < 0 || nextIdx >= order.length) return;
    const next = [...order];
    const [item] = next.splice(idxInOrder, 1);
    next.splice(nextIdx, 0, item);
    setChainOrder(next);
  };
  const removeBlock = () => {
    if (!free || order.length <= 1) return;
    setChainOrder(order.filter((id) => id !== activeId));
  };
  const addBlock = (kindId: string) => {
    const nextId = nextOfKind(kindId as any, order);
    if (!nextId || order.length >= CHAIN_MAX) return;
    setChainOrder([...order, nextId]);
    setSelectedBlock(nextId);
  };

  return (
    <>
      <HeroPresetBar />

      <div className="card">
        <div className="card-head">
          <div>
            <h2 className="card-title">Cadena de señal</h2>
            <span className="card-sub">
              Pulsa el LED para activar/bypass · {free ? "Cadena libre" : "Cadena fija"} ({order.length} bloques)
            </span>
          </div>
          <div className="row">
            <button
              className={`btn btn-sm ${!free ? "btn-primary" : ""}`}
              onClick={() => chainAction("fixed")}
            >
              Fixed
            </button>
            <button
              className={`btn btn-sm ${free ? "btn-primary" : ""}`}
              onClick={() => chainAction("free")}
            >
              Free
            </button>
          </div>
        </div>

        <div className="chain">
          {order.map((id, idx) => {
            const b = instBlock(id);
            const on = b.on ? (num(fields, b.on) ?? 1) > 0.5 : true;
            const modelText =
              id === "amp"
                ? (fields.nam ?? "—").replace(/_/g, " ")
                : id === "cab"
                  ? (fields.ir ?? "—").replace(/_/g, " ")
                  : b.type?.labels
                    ? (b.type.labels[Math.round(num(fields, b.type.key) ?? 0)] ?? "")
                    : on
                      ? "Active"
                      : "Bypass";
            return (
              <div
                key={id}
                className={`chain-slot ${idx > 0 ? "chain-wired" : ""}`}
                data-module={b.module}
              >
                <div
                  role="button"
                  tabIndex={0}
                  className={`block ${on ? "block-on" : ""} ${activeId === id ? "block-selected" : ""}`}
                  onClick={() => setSelectedBlock(id)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") setSelectedBlock(id);
                  }}
                >
                  <div className="block-top">
                    {b.on && (
                      <button
                        type="button"
                        className="block-light"
                        aria-label={`Toggle ${b.name}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          fwSet(b.on!, on ? 0 : 1);
                        }}
                      />
                    )}
                    <span className="block-name">{b.name}</span>
                  </div>
                  <div className="block-model">{modelText}</div>
                </div>
              </div>
            );
          })}
        </div>

        {free && (
          <div className="chain-actions">
            <button className="btn btn-sm" disabled={idxInOrder <= 0} onClick={() => moveBlock(-1)}>
              ← Mover izq.
            </button>
            <button
              className="btn btn-sm"
              disabled={idxInOrder < 0 || idxInOrder >= order.length - 1}
              onClick={() => moveBlock(1)}
            >
              Mover der. →
            </button>
            <button className="btn btn-sm btn-danger" disabled={order.length <= 1} onClick={removeBlock}>
              Quitar bloque
            </button>
            <select
              className="select"
              style={{ minHeight: 36, fontSize: 12 }}
              defaultValue=""
              onChange={(e) => {
                if (e.target.value) {
                  addBlock(e.target.value);
                  e.target.value = "";
                }
              }}
            >
              <option value="">+ Añadir bloque…</option>
              {ADD_KINDS.map((k) => (
                <option key={k.module + k.name} value={k.module === "odfx" ? "drive" : k.module === "reverb" ? "rev" : k.module}>
                  {k.name}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>

      <div className="card" data-module={block.module}>
        <div className="card-head">
          <div>
            <h2 className="card-title" style={{ color: "var(--mod-ink)" }}>
              {block.name}
            </h2>
            <span className="card-sub">
              {blockLevels
                ? `IN ${meterText(blockLevels[0])} · OUT ${meterText(blockLevels[1])}`
                : "Parámetros reales del firmware"}
            </span>
          </div>
          {block.on && (
            <button
              className={`btn btn-sm ${isOn ? "btn-primary" : ""}`}
              onClick={() => fwSet(block.on!, isOn ? 0 : 1)}
            >
              {isOn ? "Activo" : "Bypass"}
            </button>
          )}
        </div>

        {blockLevels && (
          <div style={{ display: "flex", flexDirection: "column", gap: 4, marginBottom: 14 }}>
            <div className="meter-row">
              <span className="meter-label">Block In</span>
              <LevelMeter db={blockLevels[0]} horizontal />
              <span className="meter-val">{meterText(blockLevels[0])}</span>
            </div>
            <div className="meter-row">
              <span className="meter-label">Block Out</span>
              <LevelMeter db={blockLevels[1]} horizontal />
              <span className="meter-val">{meterText(blockLevels[1])}</span>
            </div>
          </div>
        )}

        {isSlotBlock(activeId) && <SlotPicker id={activeId} />}

        {typeParam?.labels && (
          <div className="type-strip">
            {typeParam.labels.map((lbl, i) => (
              <button
                key={lbl}
                className={`type-pill ${typeIdx === i ? "active" : ""}`}
                onClick={() => fwSet(typeParam.key, i)}
              >
                {lbl}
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
          <div style={{ marginTop: 14 }}>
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
    <div className="card" data-module="eq">
      <div className="card-head">
        <div>
          <h2 className="card-title" style={{ color: "var(--mod-ink)" }}>
            EQ · {EQ_TYPES[eqType] ?? "Parametric"}
          </h2>
          <span className="card-sub">Curva de respuesta real · Doble toque en un knob para reset</span>
        </div>
        <div className="row">
          {eqBlock.on && (
            <button
              className={`btn btn-sm ${eqOn ? "btn-primary" : ""}`}
              onClick={() => fwSet(eqBlock.on!, eqOn ? 0 : 1)}
            >
              {eqOn ? "Activo" : "Bypass"}
            </button>
          )}
        </div>
      </div>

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
          <button className="btn" onClick={() => newPreset(active, true)}>
            Nuevo Free
          </button>
          <button className="btn btn-danger" onClick={() => deletePreset(active)}>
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
  const rawCents = num(fields, "tun_cents") ?? 0;
  const cents = Math.round(rawCents);
  const hz = num(fields, "tun_hz") ?? 0;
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
            ? `${inTune ? "In tune" : cents < 0 ? "Flat" : "Sharp"} · ${cents > 0 ? "+" : ""}${cents} cents${hz > 0 ? ` · ${hz.toFixed(1)} Hz` : ""}`
            : on
              ? "Play a string…"
              : "Activa el afinador para empezar"}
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
    <div className="card" data-module="loop">
      <div className="card-head">
        <div>
          <h2 className="card-title" style={{ color: "var(--mod-ink)" }}>
            Looper · {LOOP_STATES[st] ?? st}
          </h2>
          <span className="card-sub">
            {loopSeconds(pos)} / {loopSeconds(len)}
          </span>
        </div>
        <button className="btn btn-sm" onClick={requestLoopWave}>
          Leer forma de onda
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
              .map((p, i) => `M${i + 0.5} ${24 - Math.max(1, (p / 255) * 40) / 2}v${Math.max(1, (p / 255) * 40)}`)
              .join("")}
          />
        </svg>
      ) : (
        <div className={`loop-bar loop-bar-${st}`}>
          <div className="loop-bar-fill" style={{ width: `${frac * 100}%` }} />
        </div>
      )}

      <div className="row" style={{ marginBottom: 12 }}>
        <button className="btn btn-primary" onClick={() => sendLoopAction("a")}>
          ● Rec / Play / Overdub
        </button>
        <button className="btn" onClick={() => sendLoopAction("b")}>
          ■ Stop / Play
        </button>
        <button className="btn" disabled={!canUndo && undo > 0} onClick={() => sendLoopAction("undo")}>
          ↶ Undo
        </button>
        <button className="btn" disabled={!canRedo && undo > 0} onClick={() => sendLoopAction("redo")}>
          ↷ Redo
        </button>
        <button className="btn btn-danger" onClick={() => sendLoopAction("clear")}>
          Clear
        </button>
      </div>

      <div className="row" style={{ marginBottom: loopSettings.length > 0 ? 14 : 0 }}>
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
          Reverse {rev ? "ON" : "OFF"}
        </button>
      </div>

      {loopSettings.length > 0 && (
        <div>
          <h3 className="card-title" style={{ fontSize: 13, marginBottom: 8 }}>
            Ajustes del Looper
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
    <div className="card" data-module="drum">
      <div className="card-head">
        <div>
          <h2 className="card-title" style={{ color: "var(--mod-ink)" }}>
            Drums · {DRUM_PATTERNS[pat] ?? `Pattern ${pat + 1}`}
          </h2>
          <span className="card-sub">
            {playing ? "Playing" : "Stopped"} · {Math.round(bpm)} BPM
          </span>
        </div>
        <div className="row">
          <button className="btn btn-sm" onClick={tap}>
            Tap Tempo
          </button>
          <button
            className={`btn ${playing ? "btn-active-tool" : "btn-primary"}`}
            onClick={() => setDrums(!playing)}
          >
            {playing ? "■ Stop" : "▶ Play"}
          </button>
        </div>
      </div>

      <Slider param={bpmParam} value={bpm} color="var(--mod-drum)" onChange={(v) => fwSet("dr_bpm", v)} />
      <Slider param={lvlParam} value={level} color="var(--mod-drum)" onChange={(v) => fwSet("dr_level", v)} />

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

function MixerView() {
  const fields = useFwStatus();
  const settings = useFwStore((s) => s.settings);
  const lv = useMemo(() => parseLv(fields.lv), [fields.lv]);

  return (
    <div className="card">
      <div className="card-head">
        <h2 className="card-title">Mixer & Niveles</h2>
        <span className="card-sub">
          {lv ? "Medidores en vivo (dBFS)" : "Activa Level meters en Settings › Display"}
        </span>
      </div>

      {lv && (
        <div style={{ display: "flex", flexDirection: "column", gap: 6, marginBottom: 18 }}>
          <div className="meter-row">
            <span className="meter-label">Input</span>
            <LevelMeter db={lv.in} horizontal />
            <span className="meter-val">{meterText(lv.in)}</span>
          </div>
          <div className="meter-row">
            <span className="meter-label">Output</span>
            <LevelMeter db={lv.out} horizontal />
            <span className="meter-val">{meterText(lv.out)}</span>
          </div>
          <div className="meter-row">
            <span className="meter-label">Playback</span>
            <LevelMeter db={lv.play} horizontal />
            <span className="meter-val">{meterText(lv.play)}</span>
          </div>
          <div className="meter-row">
            <span className="meter-label">Looper</span>
            <LevelMeter db={lv.loop} horizontal />
            <span className="meter-val">{meterText(lv.loop)}</span>
          </div>
          <div className="meter-row">
            <span className="meter-label">Drums</span>
            <LevelMeter db={lv.drums} horizontal />
            <span className="meter-val">{meterText(lv.drums)}</span>
          </div>
        </div>
      )}

      <Slider
        param={PRESET_VOLUME}
        value={num(fields, PRESET_VOLUME.key) ?? 0}
        onChange={(v) => fwSet(PRESET_VOLUME.key, v)}
      />
      {MIXER_SETTINGS.map((s) => (
        <ParamControl
          key={s.key}
          param={s}
          value={settings[s.key] ?? SETTING_DEFAULTS[s.key] ?? null}
          onChange={(v) => fwSet(s.key, v)}
        />
      ))}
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
          <span className="card-sub">Ajustes globales guardados en la pedalera</span>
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
            {group.settings.map((s) => (
              <ParamControl
                key={s.key}
                param={s}
                value={settings[s.key] ?? SETTING_DEFAULTS[s.key] ?? null}
                onChange={(v) => fwSet(s.key, v)}
              />
            ))}
          </div>
        </div>
      </div>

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
          <h2 className="card-title">Control remoto</h2>
          <span className="card-sub">Encoder, botones y footswitches vía BLE</span>
        </div>
        <div className="row">
          <button className="btn btn-sm" onClick={() => sendUi("ccw")}>↶ CCW</button>
          <button className="btn btn-sm" onClick={() => sendUi("cw")}>↷ CW</button>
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
        <h2 className="card-title">Consola BLE</h2>
        <div className="row">
          <button
            className="btn btn-sm btn-primary"
            onClick={() => downloadDebugLog()}
          >
            Descargar log (.txt)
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
            {copied ? "Copiado ✓" : "Copiar log"}
          </button>
          <button
            className="btn btn-sm"
            onClick={() => {
              clearConsole();
              clearDebugLog();
            }}
          >
            Limpiar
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
        <PresetSidebar />

        <main className="main-content">
          {error && (
            <div className="banner-err">
              <span>{error}</span>
              <div className="row">
                <button className="btn btn-sm" onClick={() => downloadDebugLog()}>
                  Descargar log
                </button>
                <button className="btn btn-sm" onClick={clearError}>
                  OK
                </button>
              </div>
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
