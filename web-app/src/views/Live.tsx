import { CaretLeftIcon, CaretRightIcon, XIcon } from "@phosphor-icons/react";
import { useEffect, useRef, useState } from "react";
import { SCENE_NAMES, sceneNameKey, SCENES } from "../fw/fwParams";
import { num, sendCommand, setLive, setScene, setTuner, stepPreset, useFwField, useFwStatus, useFwStore } from "../store/fwStore";
import { slotText, useActivePreset, useEdited } from "./Presets";
import { useTuner } from "./Tools";

/** How long the Tap button stays lit. */
const FLASH_MS = 120;

function Tap() {
  const bpm = Math.round(Number(useFwField("bpm")) || 0);
  const connected = useFwStore((s) => s.connected);
  const [lit, setLit] = useState(false);
  const timer = useRef(0);
  useEffect(() => () => clearTimeout(timer.current), []);
  return (
    <button
      className={`live-tap ${lit ? "live-lit" : ""}`}
      disabled={!connected}
      // (as the finger comes down: the tempo is what the pedal hears between taps)
      onPointerDown={() => {
        void sendCommand("tap");
        setLit(true);
        clearTimeout(timer.current);
        timer.current = window.setTimeout(() => setLit(false), FLASH_MS);
      }}
      onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && !e.repeat && void sendCommand("tap")}
    >
      <b>Tap</b>
      <span>{bpm > 0 ? `${bpm} BPM` : "Tempo"}</span>
    </button>
  );
}

function LiveTuner() {
  const { on, live, note, shown, cents, inTune, says } = useTuner();
  const connected = useFwStore((s) => s.connected);
  return (
    <button className={`live-tuner ${on ? "live-on" : ""} ${inTune ? "live-in-tune" : ""}`} aria-pressed={on} aria-label="Tuner" disabled={!connected} onClick={() => setTuner(!on)}>
      <b>{live ? note : on ? "–" : "Tuner"}</b>
      <span>{live ? `${says} (${shown > 0 ? "+" : ""}${shown})` : on ? "Play a string" : "Off"}</span>
      {on && <i aria-hidden="true">{live && <em style={{ left: `${Math.max(0, Math.min(100, 50 + cents))}%` }} />}</i>}
    </button>
  );
}

/** For playing: only what is needed on stage, big enough to hit without looking. */
export function LiveView() {
  const f = useFwStatus();
  const connected = useFwStore((s) => s.connected);
  const active = useActivePreset();
  const edited = useEdited();
  const scene = Math.round(num(f, "scene") ?? 1);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !document.querySelector("dialog[open]")) setLive(false);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  return (
    <main className="live" aria-label="Live">
      <header className="live-preset">
        <button className="live-step" aria-label="Previous preset" disabled={!connected} onClick={() => stepPreset(-1)}>
          <CaretLeftIcon weight="bold" />
        </button>
        <h1>
          <small>
            {slotText(active.id)}
            {edited && " · Not saved"}
            {!connected && " · Not connected"}
          </small>
          {active.name}
        </h1>
        <button className="live-step" aria-label="Next preset" disabled={!connected} onClick={() => stepPreset(1)}>
          <CaretRightIcon weight="bold" />
        </button>
      </header>
      <div className="live-scenes" role="radiogroup" aria-label="Scene">
        {Array.from({ length: SCENES }, (_, i) => i + 1).map((s) => {
          const name = Math.round(num(f, sceneNameKey(s)) ?? 0);
          return (
            <button key={s} role="radio" aria-checked={scene === s} disabled={!connected} onClick={() => setScene(s)}>
              <b>{s}</b>
              <span>{name > 0 ? SCENE_NAMES[name] : `Scene ${s}`}</span>
            </button>
          );
        })}
      </div>
      <div className="live-tools">
        <Tap />
        <LiveTuner />
        <button className="live-close" aria-label="Leave live mode" onClick={() => setLive(false)}>
          <XIcon />
        </button>
      </div>
    </main>
  );
}
