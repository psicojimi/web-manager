// Assigning MIDI from the app: a right click (a long press on a phone) on a control, or the MIDI button for several in a
// row. The same file in app/src/midi and web-app/src/midi: what differs between the two apps is in host.tsx.

import { useEffect, useState } from "react";
import {
  ACT,
  actGroups,
  actName,
  Button,
  controlOf,
  Dialog,
  isBlockAct,
  msgText,
  percentText,
  sameTarget,
  Toggle,
  useHost,
  type Assign,
  type Control,
  type Host,
  type Msg,
  type Target,
} from "./host";
import { clearMidiError, closeSheet, editAssign, openSheet, pick, presetChanged, refresh, removeAssign, resolveTaken, setContext, setMode, setSession, startLearn, stopLearn, undoMidi, useMidi, type Learn } from "./store";
import "./midi.css";

const code = (t: Target) => ("key" in t ? `k:${t.key}` : `a:${t.act}`);
const decode = (s: string): Target => (s.startsWith("a:") ? { act: Number(s.slice(2)) } : { key: s.slice(2) });

/** What a control needs to be assignable: spread it on its element. mouse: only by a right click (it has a use of its own for a long press). */
export function useMidiTarget(to: Target | null, mouse = false): Record<string, string | undefined> {
  const id = to && code(to);
  const ok = useMidi((s) => s.supported === true && id != null && (id.startsWith("a:") || s.targets.has(id.slice(2))));
  const on = useMidi((s) =>
    ok && s.mode && !mouse
      ? s.list
          .filter((a) => code(a.to) === id && a.live)
          .map((a) => msgText(a.msg))
          .join(", ")
      : ""
  );
  const now = useMidi((s) => ok && s.mode && s.learn != null && code(s.learn.to) === id);
  if (!ok) return {};
  return { "data-midi": id!, "data-midi-mouse": mouse ? "" : undefined, "data-midi-on": on || undefined, "data-midi-now": now ? "" : undefined };
}

/** What a message moves, by its names: the block (null: none) and the control. */
function describe(to: Target, h: Host, pin = 0): Control & { name: string } {
  if ("act" in to) {
    const label = actName(to.act);
    return { block: null, param: null, label, name: label };
  }
  const c = controlOf(to.key, pin, h.typeOf, h.knobsOf);
  return { ...c, name: c.block ? `${h.names[c.block]}: ${c.label}` : c.label };
}

/** Assign several in a row. */
export function MidiButton({ className }: { className?: string }) {
  const supported = useMidi((s) => s.supported);
  const mode = useMidi((s) => s.mode);
  if (!supported) return null;
  return (
    <button className={`${className ?? ""} midi-button`} aria-pressed={mode} title={mode ? "Done assigning" : "Assign a MIDI controller to the knobs and buttons (or right-click any of them)"} onClick={() => setMode(!mode)}>
      MIDI
    </button>
  );
}

const HOLD_MS = 600;
const MOVED_PX = 8;

/** Right clicks, long presses, and while assigning several, clicks on anything assignable. */
function useGestures(mode: boolean) {
  useEffect(() => {
    let timer = 0;
    let at: { x: number; y: number } | null = null;
    let swallow = 0;
    const hit = (e: Event) => (e.target instanceof Element ? e.target.closest<HTMLElement>("[data-midi]") : null);
    const stop = (e: Event) => {
      e.preventDefault();
      e.stopPropagation();
    };
    const release = () => {
      clearTimeout(timer);
      at = null;
    };
    const down = (e: PointerEvent) => {
      const el = hit(e);
      if (!el) return;
      if (mode && el.dataset.midiMouse == null) return stop(e);
      if (e.pointerType === "mouse" || el.dataset.midiMouse != null) return;
      at = { x: e.clientX, y: e.clientY };
      clearTimeout(timer);
      timer = window.setTimeout(() => {
        at = null;
        swallow = Date.now() + 1000; // (what the finger does as it leaves)
        el.dispatchEvent(new PointerEvent("pointercancel", { bubbles: true, pointerId: e.pointerId, pointerType: e.pointerType }));
        navigator.vibrate?.(15);
        openSheet(decode(el.dataset.midi!));
      }, HOLD_MS);
    };
    const move = (e: PointerEvent) => {
      if (at && Math.hypot(e.clientX - at.x, e.clientY - at.y) > MOVED_PX) release();
    };
    const click = (e: MouseEvent) => {
      if (Date.now() < swallow) {
        swallow = 0;
        return stop(e);
      }
      const el = hit(e);
      if (!mode || !el || el.dataset.midiMouse != null) return;
      stop(e);
      pick(decode(el.dataset.midi!));
    };
    const menu = (e: MouseEvent) => {
      const el = hit(e);
      if (!el) return;
      const touch = (e as PointerEvent).pointerType === "touch";
      if (touch && el.dataset.midiMouse != null) return;
      e.preventDefault();
      if (!touch) openSheet(decode(el.dataset.midi!));
    };
    const key = (e: KeyboardEvent) => {
      if (!mode || document.querySelector("dialog[open], .modal")) return;
      const el = hit(e);
      if (e.key === "Escape") setMode(false);
      else if ((e.key === "Enter" || e.key === " ") && el && el.dataset.midiMouse == null) {
        stop(e);
        pick(decode(el.dataset.midi!));
      }
    };
    const all: [string, (e: never) => void][] = [
      ["pointerdown", down],
      ["pointermove", move],
      ["pointerup", release],
      ["pointercancel", release],
      ["click", click],
      ["contextmenu", menu],
      ["keydown", key],
    ];
    for (const [name, f] of all) document.addEventListener(name, f as EventListener, true);
    document.documentElement.toggleAttribute("data-midi-mode", mode);
    return () => {
      release();
      for (const [name, f] of all) document.removeEventListener(name, f as EventListener, true);
      document.documentElement.removeAttribute("data-midi-mode");
    };
  }, [mode]);
}

/** Once in the app, over everything: the gestures, the bar while assigning several, and a control's assignments. */
export function MidiLayer() {
  const h = useHost();
  const mode = useMidi((s) => s.mode);
  const sheet = useMidi((s) => s.sheet);
  const supported = useMidi((s) => s.supported);
  useEffect(() => setSession(h.connected), [h.connected]);
  useEffect(() => presetChanged(), [h.preset]);
  useEffect(() => setContext({ rx: h.rx, pcOff: h.pcOff, nameOf: (t) => describe(t, h).name }));
  useGestures(mode);
  if (!supported) return null;
  return (
    <>
      {mode && !sheet && <ModeBar h={h} />}
      {sheet && <Sheet to={sheet} h={h} />}
    </>
  );
}

/** What is arriving from the controller, as it moves. */
function Arriving({ learn, name }: { learn: Learn; name: string }) {
  return (
    <div className="midi-listen" role="status">
      <span className="midi-pulse" aria-hidden="true" />
      <span>
        <b>Move or press it on your controller</b>
        <small>{learn.last ? `${msgText(learn.last)}: ${learn.value}` : `It will control ${name}`}</small>
      </span>
    </div>
  );
}

const list = (names: string[]) => (names.length < 3 ? names.join(" and ") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`);

function Taken({ learn, name }: { learn: Learn; name: string }) {
  return (
    <div className="midi-taken" role="alert">
      <p>
        <b>{msgText(learn.msg!)}</b> already controls {list(learn.conflict!.names)}.
      </p>
      <div className="midi-row">
        {learn.conflict!.others.length > 0 && <Button onClick={() => resolveTaken(false)}>Keep both</Button>}
        <Button main onClick={() => resolveTaken(true)}>
          Use it for {name}
        </Button>
      </div>
    </div>
  );
}

function ModeBar({ h }: { h: Host }) {
  const learn = useMidi((s) => s.learn);
  const undoable = useMidi((s) => s.undoable);
  const error = useMidi((s) => s.error);
  const name = learn ? describe(learn.to, h).name : "";
  return (
    <div className="midi-ui midi-bar" role="region" aria-label="Assign MIDI">
      <div className="midi-bar-text">
        {error ? (
          <p className="midi-bad">{error}</p>
        ) : !learn ? (
          <p>
            <b>Pick a knob or a button</b>
            <small>Then move it on your controller</small>
          </p>
        ) : learn.phase === "listen" ? (
          <Arriving learn={learn} name={name} />
        ) : learn.phase === "taken" ? (
          <Taken learn={learn} name={name} />
        ) : learn.phase === "none" ? (
          <p className="midi-bad">{learn.problem}</p>
        ) : (
          <p>
            <b>
              {msgText(learn.msg!, h.rx)} → {name}
            </b>
            <small>Pick the next one</small>
          </p>
        )}
      </div>
      <div className="midi-row">
        {learn?.phase === "none" && <Button onClick={() => void startLearn(learn.to)}>Try again</Button>}
        {learn?.phase === "done" && <Button onClick={() => openSheet(learn.to)}>Adjust</Button>}
        {undoable > 0 && learn?.phase !== "listen" && learn?.phase !== "taken" && (
          <Button
            onClick={() => {
              stopLearn();
              undoMidi();
            }}
          >
            Undo
          </Button>
        )}
        {(learn?.phase === "listen" || learn?.phase === "taken") && <Button onClick={stopLearn}>Cancel</Button>}
        <Button main={!learn || learn.phase === "done"} onClick={() => setMode(false)}>
          Done
        </Button>
      </div>
      {error && (
        <button className="midi-link" onClick={clearMidiError}>
          Dismiss
        </button>
      )}
    </div>
  );
}

function Sheet({ to, h }: { to: Target; h: Host }) {
  const all = useMidi((s) => s.list);
  const learn = useMidi((s) => s.learn);
  const undoable = useMidi((s) => s.undoable);
  const error = useMidi((s) => s.error);
  const mine = all.filter((a) => sameTarget(a.to, to));
  const { name } = describe(to, h);
  const waiting = learn && learn.phase !== "done";
  return (
    <Dialog title={`MIDI: ${name}`} onClose={closeSheet}>
      <div className="midi-ui midi-sheet">
        {error && <p className="midi-bad">{error}</p>}
        {!waiting && mine.map((a) => <Entry key={`${a.pre}${a.msg.kind}${a.msg.num},${a.msg.ch},${a.pin}`} a={a} h={h} />)}
        {learn?.phase === "listen" && <Arriving learn={learn} name={name} />}
        {learn?.phase === "taken" && <Taken learn={learn} name={name} />}
        {learn?.phase === "none" && <p className="midi-bad">{learn.problem}</p>}
        {!waiting && mine.some((a) => a.pre) && <p className="midi-note">Save the preset to keep what is only for this preset.</p>}
        <div className="midi-row midi-end">
          {!waiting && undoable > 0 && <Button onClick={undoMidi}>Undo</Button>}
          {!waiting && <Button onClick={() => void startLearn(to)}>{mine.length ? "Add another" : "Assign"}</Button>}
          {learn?.phase === "none" && <Button onClick={() => void startLearn(to, learn.instead)}>Try again</Button>}
          {waiting && <Button onClick={() => (mine.length ? stopLearn() : closeSheet())}>Cancel</Button>}
          {!waiting && (
            <Button main onClick={closeSheet}>
              Done
            </Button>
          )}
        </div>
      </div>
    </Dialog>
  );
}

/** One assignment of a control: what moves it, how far, and where it works. */
function Entry({ a, h }: { a: Assign; h: Host }) {
  const act = "act" in a.to ? a.to.act : null;
  const param = act == null ? describe(a.to, h, a.pin).param : null;
  const edit = (patch: Partial<Assign>) => editAssign(a, { ...a, ...patch });
  return (
    <section className="midi-entry">
      <div className="midi-row">
        <b className="midi-chip">{msgText(a.msg, h.rx)}</b>
        {!a.live && <span className="midi-note">Off now: another effect or assignment is in its place</span>}
        <span className="midi-gap" />
        <Button onClick={() => void startLearn(a.to, a)}>Change</Button>
        <Button onClick={() => removeAssign(a)}>Remove</Button>
      </div>
      <div className="midi-field">
        <span>Works in</span>
        <div className="midi-pick" role="radiogroup" aria-label="Works in">
          {["All presets", "Only this one"].map((t, i) => (
            <button key={t} role="radio" aria-checked={a.pre === (i === 1)} disabled={i === 1 && !h.preset} onClick={() => a.pre !== (i === 1) && edit({ pre: i === 1 })}>
              {t}
            </button>
          ))}
        </div>
      </div>
      {act == null ? (
        <>
          <Range label="Minimum" value={a.from} text={(v) => percentText(param, v)} onChange={(from) => edit({ from })} />
          <Range label="Maximum" value={a.till} text={(v) => percentText(param, v)} onChange={(till) => edit({ till })} />
          <div className="midi-field">
            <span>Invert</span>
            <Toggle on={a.from > a.till} label="Invert" onChange={() => edit({ from: a.till, till: a.from })} />
          </div>
        </>
      ) : (
        a.msg.kind !== "pc" && (
          <div className="midi-field">
            <span>
              {isBlockAct(act) ? "Only while held" : "Latching button"}
              <small>{isBlockAct(act) ? "On while the button is down" : "For a button that stays on until its next press"}</small>
            </span>
            <Toggle on={a.held} label={isBlockAct(act) ? "Only while held" : "Latching button"} onChange={(held) => edit({ held })} />
          </div>
        )
      )}
      <Advanced a={a} h={h} edit={edit} />
    </section>
  );
}

/** One end of the range: sent when it is let go. */
function Range({ label, value, text, onChange }: { label: string; value: number; text: (v: number) => string; onChange: (v: number) => void }) {
  const [now, setNow] = useState(value);
  useEffect(() => setNow(value), [value]);
  const send = () => now !== value && onChange(now);
  return (
    <label className="midi-field midi-range">
      <span>{label}</span>
      <input type="range" min={0} max={100} value={now} aria-valuetext={text(now)} onChange={(e) => setNow(Number(e.target.value))} onPointerUp={send} onKeyUp={send} onBlur={send} />
      <output>{text(now)}</output>
    </label>
  );
}

const KINDS: [Msg["kind"], string][] = [
  ["cc", "CC"],
  ["note", "Note"],
  ["pc", "Program change"],
];

/** The message by hand. */
function Advanced({ a, h, edit }: { a: Assign; h: Host; edit: (patch: Partial<Assign>) => void }) {
  const [text, setText] = useState(String(a.msg.num));
  useEffect(() => setText(String(a.msg.num)), [a.msg.num]);
  const { msg } = a;
  const act = "act" in a.to;
  const num = () => {
    const n = Math.round(Number(text));
    if (text.trim() && n >= 0 && n <= 127) n !== msg.num && edit({ msg: { ...msg, num: n } });
    else setText(String(msg.num));
  };
  return (
    <details className="midi-more">
      <summary>Advanced</summary>
      <div className="midi-row">
        {act && (
          <label>
            Message
            <select value={msg.kind} onChange={(e) => edit({ msg: { ...msg, kind: e.target.value as Msg["kind"] } })}>
              {KINDS.map(([k, name]) => (
                <option key={k} value={k}>
                  {name}
                </option>
              ))}
            </select>
          </label>
        )}
        <label>
          {act ? "Number" : "CC number"}
          <input type="number" inputMode="numeric" min={0} max={127} value={text} onChange={(e) => setText(e.target.value)} onBlur={num} onKeyDown={(e) => e.key === "Enter" && num()} />
        </label>
        <label>
          Channel
          <select value={msg.ch} onChange={(e) => edit({ msg: { ...msg, ch: Number(e.target.value) } })}>
            {!act && <option value={0}>{h.rx ? `The pedal's (${h.rx})` : "Any"}</option>}
            {Array.from({ length: 16 }, (_, i) => (
              <option key={i} value={i + 1}>
                {i + 1}
              </option>
            ))}
          </select>
        </label>
      </div>
    </details>
  );
}

/** Settings: every assignment by block, and all that can be done with a button. */
export function MidiPage() {
  const h = useHost();
  const supported = useMidi((s) => s.supported);
  const all = useMidi((s) => s.list);
  useEffect(() => void (supported && refresh()), [supported]);
  if (!supported) return null;
  const chips = (l: Assign[]) =>
    l.map((a) => (
      <span key={`${a.pre}${a.msg.kind}${a.msg.num},${a.msg.ch},${a.pin}`} className={`midi-chip ${a.live ? "" : "midi-off"}`}>
        {msgText(a.msg, h.rx)}
        {a.pre && <small>this preset</small>}
      </span>
    ));
  const controls = new Map<string, { to: Target; c: Control; list: Assign[] }>();
  for (const a of all)
    if ("key" in a.to) {
      const c = describe(a.to, h, a.pin);
      const id = `${a.to.key}|${c.label}`;
      const e = controls.get(id) ?? { to: a.to, c, list: [] };
      e.list.push(a);
      controls.set(id, e);
    }
  const groups = new Map<string, { to: Target; c: Control; list: Assign[] }[]>();
  const rank = (c: Control) => (c.block ? (h.order.indexOf(c.block) + 1 || 90) : 99);
  for (const e of [...controls.values()].sort((a, b) => rank(a.c) - rank(b.c))) {
    const title = e.c.block ? h.names[e.c.block] : "Pedal";
    groups.set(title, [...(groups.get(title) ?? []), e]);
  }
  const acts = actGroups(h.order, h.names, all.flatMap((a) => ("act" in a.to ? [a.to.act] : [])));
  return (
    <div className="midi-ui midi-page">
      <h3>Assignments</h3>
      {groups.size === 0 && <p className="midi-note">No knob is assigned yet. Right-click a knob (on a phone, press and hold it), then move it on your controller.</p>}
      {[...groups].map(([title, rows]) => (
        <div key={title} className="midi-group">
          <h4>{title}</h4>
          {rows.map((r) => (
            <button key={`${code(r.to)}${r.c.label}`} className="midi-item" onClick={() => openSheet(r.to)}>
              <span>
                {r.c.label}
                <small>{r.list.map((a) => `${percentText(r.c.param, a.from)} to ${percentText(r.c.param, a.till)}`).join(", ")}</small>
              </span>
              {chips(r.list)}
            </button>
          ))}
        </div>
      ))}
      <h3>Actions</h3>
      {acts.map((g) => (
        <div key={g.title} className="midi-group">
          <h4>{g.title}</h4>
          {g.acts.map((act) => {
            const mine = all.filter((a) => "act" in a.to && a.to.act === act);
            return (
              <button key={act} className="midi-item" onClick={() => openSheet({ act })}>
                <span>{actName(act)}</span>
                {mine.length ? chips(mine) : <span className="midi-none">Assign</span>}
              </button>
            );
          })}
        </div>
      ))}
    </div>
  );
}

export { ACT };
