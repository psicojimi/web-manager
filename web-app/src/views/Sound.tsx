import { Normalize } from "./MacExtras";
import { blockParams, copyBlock, pasteBlock, useClip } from "../fw/blockClip";
import { importForBlock } from "../desktop/library";
import { onMac } from "../desktop/tauri";
import { parseNote } from "../ble/fwProto";
import Picker from "../components/Picker";
import { ArrowCounterClockwiseIcon, ArrowLeftIcon, ArrowRightIcon, CaretDownIcon, CaretLeftIcon, CaretRightIcon, SlidersHorizontalIcon, TrashIcon, PlusIcon } from "@phosphor-icons/react";
import { memo, useEffect, useMemo, useRef, useState, useCallback } from "react";
import BlockIcon from "../components/BlockIcon";
import { BlockPedal } from "../components/Pedal";
import { DragGhost, useChainDrag } from "../components/chainDrag";
import EqEditor, { EqPresetPicker } from "../components/EqEditor";
import ViewPanel from "../components/ViewPanel";
import { parseView } from "../fw/fwView";
import Knob from "../components/Knob";
import { LevelMeter } from "../components/LevelMeter";
import { AddBlock } from "../components/AllEffects";
import SignalChain from "../components/SignalChain";
import Stepper from "../components/Stepper";
import EffectSearch from "../components/EffectSearch";
import { inEngine } from "../engine/engineLink";
import { Pedal } from "../components/Pedal";
import { findInstalledModule, isInstalledNum, knobKey, knobParam, typeChoicesForBlock, kindNumber } from "../fw/fwFx";
import { meterText, parseLvb } from "../fw/fwLevels";
import { EQ_PRESETS, instBlock, isSlotBlock, rowOk, SCENE_NAMES, sceneNameKey, SCENES, SLOT_PICKERS, type InstId, type FwParam, type SlotBlock } from "../fw/fwParams";
import { slotEntry, locate, models, switchModel, usbEntry } from "../fw/fwSlots";
import { fwSet, openSlots, num, savePreset, sendCommand, setBlockOn, setBlockOpen, setLive, setScene, setSelectedBlock, setTab, stepPreset, toggleCompare, undo, useFwField, useFwStatus, useFwStore } from "../store/fwStore";
import { laneList, laneOf, useChain, type Chain } from "../ui/chain";
import { blockTarget } from "../fw/midi";
import { ACT, MidiButton, useMidiTarget } from "../midi/Midi";
import { PHONE, SIDEWAYS, useMedia, SIDEBAR } from "../ui/hooks";
import { Switch } from "./Controls";
import { PresetOptionsSheet } from "./PresetOptions";
import { SaveAsSheet, slotText, useActivePreset, useEdited } from "./Presets";

function SceneButton({ scene, name, on, disabled }: { scene: number; name?: string; on: boolean; disabled: boolean }) {
  const midi = useMidiTarget({ act: ACT.scene(scene) });
  return (
    <button {...midi} role="radio" aria-checked={on} aria-label={`Scene ${scene}${name ? `, ${name}` : ""}`} disabled={disabled} onClick={() => setScene(scene)}>
      {scene}
      {name && <small>{name}</small>}
    </button>
  );
}

function Scenes() {
  const fields = useFwStatus();
  const connected = useFwStore((s) => s.connected);
  const scene = Math.round(num(fields, "scene") ?? 1);
  const sceneName = (s: number) => {
    const at = Math.round(num(fields, sceneNameKey(s)) ?? 0);
    return at > 0 ? SCENE_NAMES[at] : undefined;
  };
  return (
    <div className="segmented scenes" role="radiogroup" aria-label="Scene">
      <span className="segmented-label">Scene</span>
      {Array.from({ length: SCENES }, (_, i) => i + 1).map((s) => (
        <SceneButton key={s} scene={s} name={sceneName(s)} on={scene === s} disabled={!connected} />
      ))}
    </div>
  );
}

function SaveButton() {
  const dirty = useEdited();
  const connected = useFwStore((s) => s.connected);
  const active = useActivePreset();
  return (
    <button
      className={`btn ${dirty ? "btn-primary" : ""}`}
      disabled={!connected}
      title={dirty ? "Unsaved changes (Ctrl+S)" : "Nothing has changed here since the last save"}
      onClick={() => savePreset(active.id, active.name)}
    >
      Save
    </button>
  );
}

function UndoButton() {
  const undoable = useFwStore((s) => s.undoable);
  return (
    <button className="icon-btn" aria-label="Undo" title="Undo the last change (Ctrl+Z)" disabled={!undoable} onClick={undo}>
      <ArrowCounterClockwiseIcon size={20} />
    </button>
  );
}

/** A: the saved sound; B: the one with the changes. */
function CompareButton() {
  const comparing = useFwStore((s) => s.comparing);
  const comparable = useFwStore((s) => s.comparable);
  const edited = useEdited();
  return (
    <button
      className="compare"
      aria-label="Compare with the saved sound"
      aria-pressed={comparing}
      title={comparing ? "A: the saved sound. Press for B, your changes" : "B: your changes. Press for A, the saved sound"}
      disabled={!comparing && !(edited && comparable)}
      onClick={toggleCompare}
    >
      <span className={comparing ? "compare-on" : ""}>A</span>
      <span className={comparing ? "" : "compare-on"}>B</span>
    </button>
  );
}

/** Phones, over a block's page: the scenes and Save, in the place of the app's name. */
export function BlockBar() {
  return (
    <div className="block-bar">
      <Scenes />
      <SaveButton />
    </div>
  );
}

function PresetBar() {
  const prev = useMidiTarget({ act: ACT.prevPreset });
  const next = useMidiTarget({ act: ACT.nextPreset });
  const connected = useFwStore((s) => s.connected);
  const active = useActivePreset();
  const [saveAs, setSaveAs] = useState(false);
  const [options, setOptions] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        if (connected) savePreset(active.id, active.name);
      } else if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === "z" && !(e.target instanceof HTMLInputElement)) {
        e.preventDefault();
        undo();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [connected, active.id, active.name]);

  const sidebar = useMedia(SIDEBAR);
  const listed = inEngine && sidebar;
  return (
    <section className="preset-bar" aria-label="Current preset">
      <div className="preset-now">
        <button {...prev} className="icon-btn" aria-label="Previous preset" disabled={!connected} onClick={() => stepPreset(-1)}>
          <CaretLeftIcon size={20} weight="bold" />
        </button>
        {/* (the single app: the list beside the page is enough) */}
        <button className="preset-title" title={listed ? undefined : "All presets"} disabled={listed} onClick={() => setTab("presets")}>
          <span className="preset-title-num">{slotText(active.no)}</span>
          <span className="preset-title-name">{active.name}</span>
          {!listed && <CaretDownIcon className="for-touch" size={14} weight="bold" aria-hidden="true" />}
        </button>
        <button {...next} className="icon-btn" aria-label="Next preset" disabled={!connected} onClick={() => stepPreset(1)}>
          <CaretRightIcon size={20} weight="bold" />
        </button>
      </div>

      <Scenes />

      <div className="preset-save">
        <button className="btn live-open" title="Large buttons for playing" onClick={() => setLive(true)}>
          Live
        </button>
        <MidiButton className="btn" />
        <UndoButton />
        <CompareButton />
        <button className="icon-btn" aria-label="Preset options" title="Preset options" disabled={!connected} onClick={() => setOptions(true)}>
          <SlidersHorizontalIcon size={20} />
        </button>
        <button className="btn btn-quiet save-as" disabled={!connected} onClick={() => setSaveAs(true)}>
          Save as
        </button>
        <SaveButton />
      </div>
      {options && (
        <PresetOptionsSheet
          onClose={() => setOptions(false)}
          onSaveAs={() => {
            setOptions(false);
            setSaveAs(true);
          }}
        />
      )}
      {saveAs && <SaveAsSheet onClose={() => setSaveAs(false)} />}
    </section>
  );
}

/** An Amp's model or a Cab's IR, with arrows to try the next one. */
function SlotPicker({ id }: { id: SlotBlock }) {
  const fields = useFwStatus();
  const isAmp = id === "amp" || id === "amp2";
  const slots = useFwStore((s) => (isAmp ? s.namSlots : s.irSlots));
  const key = SLOT_PICKERS[id];
  const entry = Math.round(num(fields, key) ?? 0);
  const list = useMemo(() => models(slots), [slots]);
  const at = locate(list, entry);
  const group = at ? list[at[0]] : null;
  const what = isAmp ? "NAM model" : "IR";
  const linked = useFwStore((s) => s.linkStatus === "connected");
  useEffect(() => {
    if (linked) openSlots();
  }, [linked]);

  if (list.length === 0 && !onMac) return <p className="empty">The pedal hasn't sent its list of {isAmp ? "NAM models" : "IRs"} yet.</p>;

  return (
    <>
      <Stepper
        what={what}
        value={at?.[0] ?? -1}
        options={list.map((m) => m.name.replace(/_/g, " "))}
        blank={entry === usbEntry(slots.length) ? "Last USB upload" : "Empty slot"}
        onPick={(g) => fwSet(key, switchModel(list, entry, g))}
      />
      {group && group.variants.length > 1 && (
        <Stepper
          what="Variant"
          value={group.variants.findIndex((v) => v.entry === entry)}
          options={group.variants.map((v) => v.variant)}
          onPick={(i) => fwSet(key, group.variants[i].entry)}
        />
      )}
    </>
  );
}

/** The Mac: a file straight into this block. */
function ImportHere({ kind, onDone }: { kind: "nam" | "ir"; onDone: (slot: number) => void }) {
  const [state, setState] = useState<{ busy: boolean; why?: string }>({ busy: false });
  const go = async () => {
    setState({ busy: true });
    try {
      const slot = await importForBlock(kind);
      if (slot != null) onDone(slot);
      setState({ busy: false });
    } catch (e) {
      setState({ busy: false, why: String(e) });
    }
  };
  return (
    <>
      <button className="btn" disabled={state.busy} onClick={() => void go()}>
        {state.busy ? "Importing…" : "Import…"}
      </button>
      {state.why && <p className="setting-hint">{state.why}</p>}
    </>
  );
}

/** Moving a block without dragging, and taking it out. */
function BlockTools({ chain, id, phone }: { chain: Chain; id: InstId; phone: boolean }) {
  const lane = laneOf(chain.lanes, id);
  const list = laneList(chain.lanes, lane);
  const at = list.indexOf(id);
  return (
    <div className="block-tools">
      {chain.split && rowOk(id) && phone && (
        <select className="select" aria-label="Path" value={lane} onChange={(e) => chain.toLane(id, Number(e.target.value) as 0 | 1 | 2)}>
          {(["Main", "A", "B"] as const).map((name, i) => (
            <option key={name} value={i} disabled={lane !== i && !chain.canEnter(id, i as 0 | 1 | 2)}>
              {name}
            </option>
          ))}
        </select>
      )}
      {chain.split && rowOk(id) && !phone && (
        <div className="segmented" role="radiogroup" aria-label="Path">
          {(["Main", "A", "B"] as const).map((name, i) => {
            const to = i as 0 | 1 | 2;
            return (
              <button key={name} role="radio" aria-checked={lane === to} disabled={!chain.canEnter(id, to)} onClick={() => chain.toLane(id, to)}>
                {name}
              </button>
            );
          })}
        </div>
      )}
      <button className="icon-btn" aria-label="Move left" title="Move left" disabled={at <= 0} onClick={() => chain.nudge(id, -1)}>
        <ArrowLeftIcon size={18} />
      </button>
      <button className="icon-btn" aria-label="Move right" title="Move right" disabled={at >= list.length - 1} onClick={() => chain.nudge(id, 1)}>
        <ArrowRightIcon size={18} />
      </button>
      <button className="icon-btn" aria-label="Remove from the chain" title="Remove from the chain" onClick={() => {
        chain.remove(id);
        // (the single app on a phone: back to the chain, not on to another block's page)
        if (inEngine && phone) setBlockOpen(false);
      }}>
        <TrashIcon size={18} />
      </button>
    </div>
  );
}

/** One of the block's switches or lists, as small as a knob. */
function Choice({ param, value, onChange }: { param: FwParam; value: number | null; onChange: (v: number) => void }) {
  const cur = value ?? param.def ?? param.lo;
  const midi = useMidiTarget({ key: param.key });
  return (
    <div className="choice" {...midi}>
      <span className="field-label">{param.label}</span>
      {param.fmt === "onoff" ? (
        <Switch on={cur > 0.5} label={param.label} onChange={(on) => onChange(on ? 1 : 0)} />
      ) : (
        <Picker label={param.label} value={Math.round(cur)} options={(param.labels ?? []).map((l, i) => ({ value: param.lo + i, label: l }))} onPick={(v) => onChange(Number(v))} />
      )}
    </div>
  );
}

/** Knobs side by side on a phone, by how many there are: upright, and where the screen is short. */
const columns = (n: number): [number, number] => [n < 4 ? n : n === 4 ? 2 : n === 8 || n > 9 ? 4 : 3, n < 6 ? n : Math.ceil(n / 2)];

function BlockLevels({ id }: { id: InstId }) {
  const text = useFwField("lvb");
  useFwField("t"); // (every line: the peaks fall while the levels stay put)
  const levels = useMemo(() => parseLvb(text)?.get(id), [text, id]);
  if (!levels) return null;
  return (
    <div className="block-levels">
      {(["In", "Out"] as const).map((name, i) => (
        <div key={name}>
          <span>{name}</span>
          <LevelMeter db={levels[i]} horizontal label={name} />
          <span>{meterText(levels[i])}</span>
        </div>
      ))}
    </div>
  );
}

/** How long the pedal listens at most for Auto Align before it gives up (di.h: 10 s), and its search after. */
const ALIGN_MS = 20000;

/** Build 209: the pedal listens to a few notes and sets the DI's Align and Polarity. It says how it went in `note=`. */
function AutoAlign() {
  const note = useFwStatus().note;
  const connected = useFwStore((s) => s.connected);
  const [asked, setAsked] = useState<{ note: string | undefined } | null>(null);
  const waiting = asked != null && asked.note === note;
  useEffect(() => {
    if (!asked) return;
    const t = setTimeout(() => setAsked(null), ALIGN_MS);
    return () => clearTimeout(t);
  }, [asked]);
  return (
    <div className="di-align">
      <button
        className="btn"
        disabled={!connected || waiting}
        onClick={() => {
          setAsked({ note });
          void sendCommand("chain align");
        }}
      >
        Auto Align
      </button>
      <span role="status">{waiting ? "Listening: play a few notes…" : asked && note ? parseNote(note) : ""}</span>
    </div>
  );
}

function BlockPanel({ chain, id }: { chain: Chain; id: InstId }) {
  const fields = chain.f;
  const fxModules = useFwStore((s) => s.fxModules);
  const fxLoaded = useFwStore((s) => s.fxLoaded);
  const phone = useMedia(PHONE);
  const sideways = useMedia(SIDEWAYS);
  // (the app: NAM's and IR's two lists take a line of their own, or their names are cut)
  const pickersBelow = (phone && !sideways) || (inEngine && isSlotBlock(id));
  const block = instBlock(id);
  const midi = useMidiTarget(block.on ? blockTarget(id, chain.names[id]) : null);
  const on = block.on ? (num(fields, block.on) ?? 1) > 0.5 : true;
  const type = block.type;
  const typeIdx = type ? Math.round(num(fields, type.key) ?? type.def ?? 0) : 0;
  const listed = type ? typeChoicesForBlock(block.kind, type.labels, fxModules, typeIdx, fxLoaded) : [];
  const choices = id === "gate" && listed.length < 2 ? [] : listed; // (no gate modules installed)
  // build 186: the type's short description
  const about = fxModules.find((m) => m.kindNum === kindNumber(block.kind) && m.val === typeIdx && m.place !== "replaced" && m.place !== "hidden")?.about;

  const params = blockParams(id, typeIdx, fxModules);
  // build 202: an installed effect's curve or microphone
  const module = isInstalledNum(typeIdx) ? findInstalledModule(block.kind, fxModules, typeIdx) : null;
  const view = module ? parseView(module.view, module.knobs.length) : null;
  const isChoice = (fmt: string) => fmt === "onoff" || fmt === "list";
  const dials = params.filter((p) => !isChoice(p.fmt));
  const extras = params.filter((p) => isChoice(p.fmt));
  const eqPresets = block.kind === "eq" ? EQ_PRESETS[typeIdx] : undefined;
  const get = (k: string) => num(fields, k);
  const [cols, colsShort] = columns(dials.length);

  const clip = useClip();
  const connected = useFwStore((s) => s.connected);
  const [searching, setSearching] = useState(false);
  const openSearch = useCallback(() => setSearching(true), []);
  const typeOptions = () =>
    choices
      .filter((c) => !c.missing)
      .map((c) => ({
        label: c.label,
        about: c.module?.about,
        words: [c.module?.tags, c.module?.about, c.module?.author, block.name],
        current: c.value === typeIdx,
        pedal: inEngine ? <Pedal kind={block.kind} module={c.module} fallback={<BlockIcon module={block.module} />} /> : undefined,
        pick: () => fwSet(type!.key, c.value),
      }));

  const pickers = (isSlotBlock(id) || choices.length > 0) && (
    <div className={`pickers ${eqPresets ? "pickers-eq" : ""} ${isSlotBlock(id) ? "pickers-slot" : ""}`}>
      {isSlotBlock(id) && <SlotPicker id={id} />}
      {type && choices.length > 0 && (
        <Stepper
          what={type.label}
          value={choices.findIndex((c) => c.value === typeIdx)}
          options={choices.map((c) => c.label)}
          blank="Missing"
          onPick={(i) => fwSet(type.key, choices[i].value)}
          // (the single app: the type itself opens the search, so it needs no button of its own)
          onSearch={!inEngine && choices.length > 1 ? openSearch : undefined}
          onList={inEngine ? openSearch : undefined}
        />
      )}
      {eqPresets && <EqPresetPicker params={params} get={get} presets={eqPresets} onSet={fwSet} />}
    </div>
  );

  return (
    <section className={`panel block-panel ${on ? "" : "block-off"}`} data-module={block.module} aria-label={chain.names[id]}>
      <header className="block-head">
        <span className="badge">
          <BlockPedal id={id} name={chain.names[id]} on={on} fallback={<BlockIcon module={block.module} />} />
        </span>
        <h2>{chain.names[id]}</h2>
        {!pickersBelow && pickers}
        {chain.free && <BlockTools chain={chain} id={id} phone={phone} />}
        {block.on && (
          <span {...midi} className="midi-switch">
            <Switch on={on} label={`${chain.names[id]} on`} onChange={(v) => setBlockOn(block.on, v)} />
          </span>
        )}
      </header>

      <div className="block-body">
        {pickersBelow && pickers}
        {/* (the Mac's own: a line of their own, so the header stays one) */}
        {onMac && isSlotBlock(id) && (
          <div className="slot-tools">
            <ImportHere key={id} kind={id === "amp" || id === "amp2" ? "nam" : "ir"} onDone={(slot) => fwSet(SLOT_PICKERS[id], slotEntry(slot))} />
            {(id === "amp" || id === "amp2") && <Normalize amp={id === "amp2" ? 2 : 1} />}
          </div>
        )}
        {about && <p className="block-about">{about}</p>}
        {eqPresets ? (
          <EqEditor type={typeIdx} params={params} get={get} flat={eqPresets[0]} onSet={fwSet} />
        ) : (
          <div className="controls">
            {view && <ViewPanel view={view} params={params} values={params.map((p) => get(p.key))} onSet={fwSet} />}
            {dials.length > 0 && (
              <div className="knob-grid" style={{ "--cols": cols, "--cols-short": sideways && dials.length < 10 ? dials.length : colsShort } as React.CSSProperties}>
                {dials.map((p) => (
                  <Knob key={p.key} param={p} value={get(p.key)} onChange={(v) => fwSet(p.key, v)} />
                ))}
              </div>
            )}
            {block.kind === "ampsim" && params.length === 0 && (
              <p className="empty">
                {choices.length > 1 ? "Choose an amp above." : "The pedal has no amps yet. Install one with Open Stomp Manager on a computer."}
              </p>
            )}
            {block.kind === "di" && <AutoAlign />}
            {extras.length > 0 && (
              <div className="choices">
                {extras.map((p) => (
                  <Choice key={p.key} param={p} value={get(p.key)} onChange={(v) => fwSet(p.key, v)} />
                ))}
              </div>
            )}
          </div>
        )}

        <BlockLevels id={id} />
        {id !== "split" && (
          <div className="clip-tools">
            <button className="btn btn-quiet" disabled={!connected} onClick={() => copyBlock(chain, id)}>
              {clip?.id === id && clip.name === chain.names[id] ? "Copy again" : "Copy settings"}
            </button>
            {clip?.kind === block.kind && (
              <button className="btn btn-quiet" disabled={!connected} title="Undo takes it back" onClick={() => pasteBlock(chain)}>
                Paste {clip.name}
              </button>
            )}
          </div>
        )}
      </div>
      {searching && type && <EffectSearch options={typeOptions()} list={inEngine ? type.label : undefined} onClose={() => setSearching(false)} />}
    </section>
  );
}

const isOn = (chain: Chain, id: InstId) => {
  const { on } = instBlock(id);
  return on ? (num(chain.f, on) ?? 1) > 0.5 : true;
};
/** All that the strip shows. */
const stripKey = (c: Chain) => JSON.stringify([c.free, c.liveKey, c.lanes, c.activeId, c.order.map((id) => [c.names[id], isOn(c, id)])]);

/** Phones: the way back to the chain, and every block one tap away. */
const BlockStrip = memo(function BlockStrip({ chain, onAdd }: { chain: Chain; onAdd: () => void }) {
  const { lanes, names, activeId } = chain;
  const row = useRef<HTMLElement>(null);
  const { drag, press, dragged, mark } = useChainDrag(chain, row);
  useEffect(() => {
    row.current?.querySelector("[aria-current]")?.scrollIntoView({ block: "nearest", inline: "center" });
  }, [activeId, chain.liveKey]);

  const stop = (id: InstId) => {
    const b = instBlock(id);
    const on = isOn(chain, id);
    return (
      <button
        key={id}
        data-id={id}
        className={`${on ? "strip-on" : ""} ${mark(id)}`}
        data-module={b.module}
        aria-label={names[id]}
        aria-current={id === activeId || undefined}
        onPointerDown={(e) => press(id, e)}
        onClick={() => dragged.current || setSelectedBlock(id)}
      >
        <BlockPedal id={id} name={names[id]} on={on} fallback={<BlockIcon module={b.module} />} />
      </button>
    );
  };
  const at = lanes.main.indexOf("split");
  return (
    <header className="block-strip">
      <button className="icon-btn" aria-label="Back to the chain" onClick={() => setBlockOpen(false)}>
        <ArrowLeftIcon size={22} weight="bold" />
      </button>
      <nav ref={row} aria-label="Blocks">
        {lanes.main.slice(0, at + 1).map(stop)}
        {at >= 0 && (
          <div className="strip-lanes">
            {([1, 2] as const).map((l) => (
              <div key={l} data-lane={l} className={`strip-row ${drag?.drop.lane === l ? "lane-target" : ""}`} role="group" aria-label={`Row ${l === 1 ? "A" : "B"}`}>
                {laneList(lanes, l).map(stop)}
              </div>
            ))}
          </div>
        )}
        {lanes.main.slice(at + 1).map(stop)}
        {inEngine && chain.free && (
          <button className="strip-add" aria-label="Add a block" onClick={onAdd}>
            <PlusIcon size={18} weight="bold" />
          </button>
        )}
      </nav>
      <MidiButton className="btn" />
      <UndoButton />
      <DragGhost drag={drag} name={drag ? names[drag.id] : ""} />
    </header>
  );
}, (a, b) => stripKey(a.chain) === stripKey(b.chain));

export function SoundView() {
  const chain = useChain();
  const phone = useMedia(PHONE);
  const open = useFwStore((s) => s.blockOpen);
  const id = chain.activeId;
  const panel = id && <BlockPanel key={id} chain={chain} id={id} />;
  const [adding, setAdding] = useState(false);
  const add = useCallback(() => setAdding(true), []);
  // (the single app: the last block taken out from its own page leaves no page to be on)
  useEffect(() => {
    if (inEngine && open && !id) setBlockOpen(false);
  }, [open, id]);

  if (phone && open && panel)
    return (
      <div className="block-page">
        <BlockStrip chain={chain} onAdd={add} />
        {panel}
        {adding && <AddBlock chain={chain} lane={0} onClose={() => setAdding(false)} />}
      </div>
    );
  return (
    <>
      <PresetBar />
      <SignalChain chain={chain} />
      {!panel ? (
        <section className="panel empty">This chain has no blocks yet. Add one with the + button.</section>
      ) : phone ? (
        <p className="chain-tip">Tap a block to change its sound, or its light to turn it on or off.</p>
      ) : (
        panel
      )}
    </>
  );
}
