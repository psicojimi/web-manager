import {
  ArrowClockwiseIcon,
  ArrowCounterClockwiseIcon,
  MinusIcon,
  PlayIcon,
  PlusCircleIcon,
  PlusIcon,
  RecordIcon,
  RewindIcon,
  StopIcon,
  TrashIcon,
} from "@phosphor-icons/react";
import { useEffect, useMemo, useRef, useState } from "react";
import { onMac } from "../desktop/tauri";
import { LoopFile } from "./MacExtras";
import { LevelMeter } from "../components/LevelMeter";
import { ConfirmSheet } from "../components/Sheet";
import Slider from "../components/Slider";
import VerticalFader from "../components/VerticalFader";
import { parseLv, type Levels } from "../fw/fwLevels";
import { DRUM_PATTERNS, LOOP_STATES, loopSeconds, MIXER_SETTINGS, PRESET_VOLUME, SETTING_DEFAULTS, SETTINGS_GROUPS, type FwParam } from "../fw/fwParams";
import { fwSet, num, requestLoopWave, sendLoopAction, setDrums, setTuner, useFwField, useFwStatus, useFwStore } from "../store/fwStore";
import { ACT, useMidiTarget } from "../midi/Midi";
import { SettingControl, shownSettings, Switch } from "./Controls";

const TICKS = Array.from({ length: 21 }, (_, i) => (i - 10) * 5);

/** What the tuner hears. */
export function useTuner() {
  const f = useFwStatus();
  const on = f.tuner === "1";
  const note = f.tun_note && f.tun_note !== "-" ? f.tun_note : null;
  const live = on && f.tun_live === "1" && note != null;
  const cents = num(f, "tun_cents") ?? 0;
  const shown = Math.round(cents);
  const hz = num(f, "tun_hz") ?? 0;
  const inTune = live && Math.abs(shown) <= 5;
  const says = !live ? "" : inTune ? "In tune" : shown < 0 ? "Flat: tune up" : "Sharp: tune down";
  return { on, note, live, cents, shown, hz, inTune, says };
}

export function TunerView() {
  const { on, note, live, cents, shown, hz, inTune, says } = useTuner();
  const connected = useFwStore((s) => s.connected);
  const midi = useMidiTarget({ act: ACT.tuner });

  return (
    <section className={`panel page-narrow tuner ${inTune ? "tuner-in" : ""}`}>
      <header className="page-head">
        <h1 className="page-title">Tuner</h1>
        <span {...midi} className="midi-switch">
          <Switch on={on} label="Tuner" disabled={!connected} onChange={setTuner} />
        </span>
      </header>
      <div className="tuner-note">{live ? note : "–"}</div>
      <div className="tuner-scale">
        {TICKS.map((t) => (
          <span key={t} className={t === 0 ? "tick tick-zero" : t % 25 === 0 ? "tick tick-long" : "tick"} />
        ))}
        {live && <span className="tuner-needle" style={{ left: `${Math.max(0, Math.min(100, 50 + cents))}%` }} />}
      </div>
      <p className="tuner-says" role="status">
        {live ? says : on ? "Play a string" : "Turn the tuner on to start"}
      </p>
      <p className="tuner-detail">{live ? `${shown > 0 ? "+" : ""}${shown} cents${hz > 0 ? ` · ${hz.toFixed(1)} Hz` : ""}` : "\u00a0"}</p>
    </section>
  );
}

function wavePath(peaks: number[], from: number, to: number): string {
  let d = "";
  for (let i = from; i < to; i++) {
    const h = Math.max(1, (peaks[i] / 255) * 44);
    d += `M${i + 0.5} ${24 - h / 2}v${h}`;
  }
  return d;
}

const LOOP_SETTINGS = SETTINGS_GROUPS.find((g) => g.title === "Looper")?.settings ?? [];

export function LooperView() {
  const f = useFwStatus();
  const wave = useFwStore((s) => s.loopWave);
  const settings = useFwStore((s) => s.settings);
  const connected = useFwStore((s) => s.connected);
  const [clearing, setClearing] = useState(false);
  const midiRec = useMidiTarget({ act: ACT.loopRec });
  const midiStop = useMidiTarget({ act: ACT.loopStop });
  const midiUndo = useMidiTarget({ act: ACT.loopUndo });
  const midiClear = useMidiTarget({ act: ACT.loopClear });
  const st = f.loop ?? "empty";
  const len = num(f, "loop_len_ms");
  const at = Number.parseFloat(useFwField("loop_pos_ms") ?? "");
  const pos = Number.isFinite(at) ? at : null;
  const undo = num(f, "loop_undo") ?? 0;
  const play = num(f, "loop_play") ?? 0;
  const rev = (play & 1) !== 0;
  const half = (play & 2) !== 0;
  const empty = st === "empty";
  const frac = len && pos != null ? Math.max(0, Math.min(1, pos / len)) : 0;
  const hasLoop = st === "play" || st === "stop";

  // a new take, or a layer more or less: its waveform
  useEffect(() => {
    if (connected && hasLoop) requestLoopWave();
  }, [connected, hasLoop, len, undo]);

  // what the pedal's left and right footswitches do now, as in the desktop Manager (FwLooper.tsx)
  const main = empty
    ? "Record"
    : st === "arm"
      ? "Record now"
      : st === "play" || (st === "rec" && (settings.loop_after ?? 0) > 0.5)
        ? "Overdub"
        : "Play";
  const stop = st === "stop" ? "Play" : st === "arm" ? "Cancel" : "Stop";
  const MainIcon = main === "Overdub" ? PlusCircleIcon : main === "Play" ? PlayIcon : RecordIcon;
  const lit = Math.round(frac * wave.length);

  return (
    <section className="panel page-narrow looper" data-module="loop">
      <header className="page-head">
        <h1 className="page-title">Looper</h1>
        <span className={`loop-state loop-${st}`}>{LOOP_STATES[st] ?? st}</span>
      </header>

      <div className={`loop-wave loop-${st}`}>
        {wave.length > 0 && !empty ? (
          <svg viewBox={`0 0 ${wave.length} 48`} preserveAspectRatio="none" role="img" aria-label="The loop's waveform">
            <path className="loop-rest" d={wavePath(wave, lit, wave.length)} />
            <path className="loop-played" d={wavePath(wave, 0, lit)} />
          </svg>
        ) : (
          <p>{empty ? "Nothing recorded yet" : ""}</p>
        )}
        {!empty && <span className="loop-head" style={{ left: `${frac * 100}%` }} />}
      </div>
      <p className="loop-time">
        {loopSeconds(pos)} <span>/ {loopSeconds(len)}</span>
      </p>

      <div className="transport">
        <button {...midiRec} className={`transport-btn ${main.startsWith("Rec") ? "transport-rec" : "transport-main"}`} disabled={!connected} onClick={() => sendLoopAction("a")}>
          <MainIcon size={26} weight="fill" />
          {main}
        </button>
        <button {...midiStop} className="transport-btn" disabled={!connected || empty} onClick={() => sendLoopAction("b")}>
          {stop === "Play" ? <PlayIcon size={26} weight="fill" /> : <StopIcon size={26} weight="fill" />}
          {stop}
        </button>
      </div>

      <div className="loop-tools">
        <button {...midiUndo} className="btn" disabled={!connected || !(undo & 1)} onClick={() => sendLoopAction("undo")}>
          <ArrowCounterClockwiseIcon size={16} /> Undo
        </button>
        <button className="btn" disabled={!connected || !(undo & 2)} onClick={() => sendLoopAction("redo")}>
          <ArrowClockwiseIcon size={16} /> Redo
        </button>
        <button className="btn" aria-pressed={half} disabled={!connected || empty} onClick={() => sendLoopAction(half ? "half off" : "half on")}>
          ½ speed
        </button>
        <button className="btn" aria-pressed={rev} disabled={!connected || empty} onClick={() => sendLoopAction(rev ? "rev off" : "rev on")}>
          <RewindIcon size={16} /> Reverse
        </button>
        <button {...midiClear} className="btn btn-danger" disabled={!connected || empty} onClick={() => setClearing(true)}>
          <TrashIcon size={16} /> Clear
        </button>
      </div>

      {onMac && <LoopFile empty={empty} />}

      <details className="more">
        <summary>Looper settings</summary>
        <div className="settings">
          {shownSettings(LOOP_SETTINGS, settings).map((s) => (
            <SettingControl key={s.key} setting={s} />
          ))}
        </div>
      </details>

      {clearing && (
        <ConfirmSheet
          title="Clear the loop?"
          text="The loop and its overdubs are gone. This can't be undone."
          yes="Clear loop"
          onYes={() => sendLoopAction("clear")}
          onClose={() => setClearing(false)}
        />
      )}
    </section>
  );
}

const DRUM_LEVEL: FwParam = { key: "dr_level", label: "Level", lo: -24, hi: 6, fmt: "db", step: 1 };
const clampBpm = (v: number) => Math.min(240, Math.max(40, Math.round(v)));

export function DrumsView() {
  const f = useFwStatus();
  const settings = useFwStore((s) => s.settings);
  const connected = useFwStore((s) => s.connected);
  const playing = f.drums === "1";
  const read = (key: string) => settings[key] ?? num(f, key) ?? SETTING_DEFAULTS[key];
  const pattern = Math.round(read("dr_pat"));
  const bpm = Math.round(read("dr_bpm"));

  const taps = useRef<number[]>([]);
  const tap = () => {
    const now = performance.now();
    const t = taps.current;
    if (t.length && now - t[t.length - 1] > 2000) t.length = 0;
    t.push(now);
    if (t.length > 5) t.shift();
    if (t.length > 1) fwSet("dr_bpm", clampBpm(60000 / ((now - t[0]) / (t.length - 1))));
  };

  return (
    <section className="panel page-narrow drums" data-module="drum">
      <header className="page-head">
        <h1 className="page-title">Drums</h1>
      </header>
      <div className="tempo">
        <button className="icon-btn icon-btn-filled" aria-label="Slower" onClick={() => fwSet("dr_bpm", clampBpm(bpm - 1))}>
          <MinusIcon size={20} weight="bold" />
        </button>
        <div className="tempo-value">
          <b>{bpm}</b>
          <span>BPM</span>
        </div>
        <button className="icon-btn icon-btn-filled" aria-label="Faster" onClick={() => fwSet("dr_bpm", clampBpm(bpm + 1))}>
          <PlusIcon size={20} weight="bold" />
        </button>
      </div>
      <div className="transport">
        <button className="transport-btn transport-main" disabled={!connected} onClick={() => setDrums(!playing)}>
          {playing ? <StopIcon size={26} weight="fill" /> : <PlayIcon size={26} weight="fill" />}
          {playing ? "Stop" : "Play"}
        </button>
        <button className="transport-btn" onClick={tap}>
          <span className="tap-dot" />
          Tap tempo
        </button>
      </div>
      <Slider param={DRUM_LEVEL} value={read("dr_level")} home={SETTING_DEFAULTS.dr_level} onChange={(v) => fwSet("dr_level", v)} />
      <div className="field">
        <span className="field-label">Pattern</span>
        <div className="patterns">
          {DRUM_PATTERNS.map((name, i) => (
            <button key={name} className="pill" aria-pressed={i === pattern} onClick={() => fwSet("dr_pat", i)}>
              {name}
            </button>
          ))}
        </div>
      </div>
    </section>
  );
}

const METERS = MIXER_SETTINGS[4];
const CHANNELS: { param: FwParam; meter: keyof Levels; name: string }[] = [
  { param: MIXER_SETTINGS[0], meter: "out", name: "Guitar" },
  { param: MIXER_SETTINGS[1], meter: "play", name: "USB" },
  { param: MIXER_SETTINGS[2], meter: "loop", name: "Looper" },
  { param: MIXER_SETTINGS[3], meter: "drums", name: "Drums" },
];

export function MixerView() {
  const f = useFwStatus();
  const settings = useFwStore((s) => s.settings);
  const levels = useFwField("lv");
  useFwField("t"); // (every line: the peaks fall while the levels stay put)
  const lv = useMemo(() => parseLv(levels), [levels]);
  const meters = (settings[METERS.key] ?? 0) > 0.5;
  const master = num(f, "level");

  const strip = (name: string, param: FwParam, value: number | null, home: number, db: number | null) => (
    <div className="strip" key={param.key}>
      <span className="strip-name">{name}</span>
      <div className="strip-body">
        <VerticalFader param={{ ...param, label: name }} value={value} home={home} onChange={(v) => fwSet(param.key, v)} />
        {lv && <LevelMeter db={db} label={name} />}
      </div>
    </div>
  );

  return (
    <section className="panel page-narrow mixer">
      <header className="page-head">
        <h1 className="page-title">Mixer</h1>
        <label className="inline-switch">
          Meters
          <Switch on={meters} label="Level meters" onChange={(on) => fwSet(METERS.key, on ? 1 : 0)} />
        </label>
      </header>
      <div className="strips">
        {strip("Preset", PRESET_VOLUME, num(f, PRESET_VOLUME.key), 0, lv?.out ?? null)}
        {CHANNELS.map((c) =>
          strip(c.name, c.param, settings[c.param.key] ?? SETTING_DEFAULTS[c.param.key] ?? null, SETTING_DEFAULTS[c.param.key] ?? 0, lv?.[c.meter] ?? null)
        )}
      </div>
      <p className="page-note">
        Preset is saved with the preset; the others are the pedal's own.
        {master != null && ` The pedal's master knob is at ${Math.round(master * 100)}%.`}
      </p>
    </section>
  );
}
