import { useChain } from "../ui/chain";
import { instBlock, type InstId } from "../fw/fwParams";
import { BlockPedal } from "../components/Pedal";
import BlockIcon from "../components/BlockIcon";
import { CaretLeftIcon, CaretRightIcon, XIcon } from "@phosphor-icons/react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { SCENE_NAMES, sceneNameKey, SCENES } from "../fw/fwParams";
import { num, sendCommand, setBlockOn, setLive, setScene, setTuner, stepPreset, useFwField, useFwStatus, useFwStore } from "../store/fwStore";
import { ACT, useMidiTarget } from "../midi/Midi";
import { slotText, useActivePreset, useEdited } from "./Presets";
import { useTuner } from "./Tools";

/** How long the Tap button stays lit. */
const FLASH_MS = 120;

function Tap() {
  const bpm = Math.round(Number(useFwField("bpm")) || 0);
  const connected = useFwStore((s) => s.connected);
  const [lit, setLit] = useState(false);
  const timer = useRef(0);
  const midi = useMidiTarget({ act: ACT.tap });
  useEffect(() => () => clearTimeout(timer.current), []);
  return (
    <button
      {...midi}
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
  const midi = useMidiTarget({ act: ACT.tuner });
  return (
    <button {...midi} className={`live-tuner ${on ? "live-on" : ""} ${inTune ? "live-in-tune" : ""}`} aria-pressed={on} aria-label="Tuner" disabled={!connected} onClick={() => setTuner(!on)}>
      <b>{live ? note : on ? "–" : "Tuner"}</b>
      <span>{live ? `${says} (${shown > 0 ? "+" : ""}${shown})` : on ? "Play a string" : "Off"}</span>
      {on && <i aria-hidden="true">{live && <em style={{ left: `${Math.max(0, Math.min(100, 50 + cents))}%` }} />}</i>}
    </button>
  );
}

const NAME_MIN = 24;
const NAME_MAX = 190;

/** The preset's name as large as its space allows, on as many lines as that takes. */
function BigName({ name }: { name: string }) {
  const box = useRef<HTMLDivElement>(null);
  const text = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const fit = () => {
      const [b, t] = [box.current!, text.current!];
      t.style.overflowWrap = "";
      let [low, high] = [NAME_MIN, NAME_MAX];
      while (low < high) {
        const size = Math.ceil((low + high) / 2);
        t.style.fontSize = `${size}px`;
        if (t.scrollWidth <= b.clientWidth && t.offsetHeight <= b.clientHeight) low = size;
        else high = size - 1;
      }
      t.style.fontSize = `${low}px`;
      if (t.scrollWidth > b.clientWidth) t.style.overflowWrap = "anywhere"; // (one very long word)
    };
    fit();
    void document.fonts.ready.then(() => box.current && fit());
    const seen = new ResizeObserver(fit);
    seen.observe(box.current!);
    return () => seen.disconnect();
  }, [name]);
  return (
    <div className="live-name" ref={box}>
      <span ref={text}>{name}</span>
    </div>
  );
}

function LiveScene({ scene, name, on, disabled }: { scene: number; name: string; on: boolean; disabled: boolean }) {
  const midi = useMidiTarget({ act: ACT.scene(scene) });
  return (
    <button {...midi} role="radio" aria-checked={on} disabled={disabled} onClick={() => setScene(scene)}>
      <b>{scene}</b>
      <span>{name}</span>
    </button>
  );
}

/** The chain: tap a pedal to switch it on or off. Nothing here moves or opens anything. */
function LiveChain() {
  const chain = useChain();
  const connected = useFwStore((s) => s.connected);
  const block = (id: InstId) => {
    const b = instBlock(id);
    const on = b.on ? (num(chain.f, b.on) ?? 1) > 0.5 : true;
    return (
      <button key={id} className="live-block" data-module={b.module} aria-pressed={on} disabled={!connected || !b.on} onClick={() => setBlockOn(b.on, !on)}>
        <BlockPedal id={id} name={chain.names[id]} on={on} fallback={<BlockIcon module={b.module} />} />
        <span>{chain.names[id]}</span>
      </button>
    );
  };
  const { main, a, b } = chain.lanes;
  const at = main.indexOf("split");
  if (!chain.order.length) return null;
  return (
    <div className="live-chain" aria-label="Effects">
      {(at < 0 ? main : main.slice(0, at)).map(block)}
      {at >= 0 && (
        <div className="live-split">
          <div>
            <small>A</small>
            {a.map(block)}
          </div>
          <div>
            <small>B</small>
            {b.map(block)}
          </div>
        </div>
      )}
      {at >= 0 && main.slice(at + 1).map(block)}
    </div>
  );
}

/** For playing: only what is needed on stage, big enough to hit without looking. */
export function LiveView() {
  const f = useFwStatus();
  const connected = useFwStore((s) => s.connected);
  const active = useActivePreset();
  const edited = useEdited();
  const prev = useMidiTarget({ act: ACT.prevPreset });
  const next = useMidiTarget({ act: ACT.nextPreset });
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
      <h1 className="live-preset">
        <small>{!connected ? "Not connected" : edited ? "Not saved" : ""}</small>
        <b>{slotText(active.no)}</b>
        <BigName name={active.name} />
      </h1>
      <button {...prev} className="live-step live-prev" aria-label="Previous preset" disabled={!connected} onClick={() => stepPreset(-1)}>
        <CaretLeftIcon weight="bold" />
      </button>
      <button {...next} className="live-step live-next" aria-label="Next preset" disabled={!connected} onClick={() => stepPreset(1)}>
        <CaretRightIcon weight="bold" />
      </button>
      <div className="live-scenes" role="radiogroup" aria-label="Scene">
        {Array.from({ length: SCENES }, (_, i) => i + 1).map((s) => {
          const name = Math.round(num(f, sceneNameKey(s)) ?? 0);
          return (
            <LiveScene key={s} scene={s} name={name > 0 ? SCENE_NAMES[name] : `Scene ${s}`} on={scene === s} disabled={!connected} />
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
      <LiveChain />
    </main>
  );
}
