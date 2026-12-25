import { ArrowLeftIcon, ArrowRightIcon, CaretDownIcon, CaretLeftIcon, CaretRightIcon, TrashIcon } from "@phosphor-icons/react";
import { useEffect, useMemo, useState } from "react";
import BlockIcon from "../components/BlockIcon";
import EqEditor from "../components/EqEditor";
import Knob from "../components/Knob";
import { LevelMeter } from "../components/LevelMeter";
import SignalChain from "../components/SignalChain";
import Slider from "../components/Slider";
import { findInstalledModule, isInstalledNum, knobKey, knobParam, typeChoicesForBlock } from "../fw/fwFx";
import { meterText, parseLvb } from "../fw/fwLevels";
import { EQ_PRESETS, instBlock, isSlotBlock, PRESET_VOLUME, rowOk, SCENES, SLOT_PICKERS, type InstId, type SlotBlock } from "../fw/fwParams";
import { locate, models, switchModel } from "../fw/fwSlots";
import { fwSet, loadPreset, num, savePreset, setBlockOn, setScene, setTab, useFwStatus, useFwStore } from "../store/fwStore";
import { laneList, laneOf, useChain, type Chain } from "../ui/chain";
import { useMedia, useTouchLayout } from "../ui/hooks";
import { ParamControl, Switch } from "./Controls";
import { SaveAsSheet, slotText, useActivePreset } from "./Presets";

function PresetBar() {
  const fields = useFwStatus();
  const presets = useFwStore((s) => s.presets);
  const dirty = useFwStore((s) => s.dirty);
  const connected = useFwStore((s) => s.connected);
  const active = useActivePreset();
  const scene = Math.round(num(fields, "scene") ?? 1);
  const [saveAs, setSaveAs] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        if (connected) savePreset(active.id, active.name);
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [connected, active.id, active.name]);

  /** The next preset that holds something, round the end. */
  const step = (by: 1 | -1) => {
    const n = presets.length;
    for (let i = 1; i <= n; i++) {
      const at = (((active.id - 1 + by * i) % n) + n) % n;
      if (presets[at]) return loadPreset(at + 1);
    }
  };

  return (
    <section className="preset-bar" aria-label="Current preset">
      <div className="preset-now">
        <button className="icon-btn" aria-label="Previous preset" disabled={!connected} onClick={() => step(-1)}>
          <CaretLeftIcon size={20} weight="bold" />
        </button>
        <button className="preset-title" title="All presets" onClick={() => setTab("presets")}>
          <span className="preset-title-num">{slotText(active.id)}</span>
          <span className="preset-title-name">{active.name}</span>
          <CaretDownIcon className="for-touch" size={14} weight="bold" aria-hidden="true" />
        </button>
        <button className="icon-btn" aria-label="Next preset" disabled={!connected} onClick={() => step(1)}>
          <CaretRightIcon size={20} weight="bold" />
        </button>
      </div>

      <div className="segmented scenes" role="radiogroup" aria-label="Scene">
        <span className="segmented-label">Scene</span>
        {Array.from({ length: SCENES }, (_, i) => i + 1).map((s) => (
          <button key={s} role="radio" aria-checked={scene === s} aria-label={`Scene ${s}`} disabled={!connected} onClick={() => setScene(s)}>
            {s}
          </button>
        ))}
      </div>

      <div className="preset-save">
        <button className="btn btn-quiet" disabled={!connected} onClick={() => setSaveAs(true)}>
          Save as
        </button>
        <button
          className={`btn ${dirty ? "btn-primary" : ""}`}
          disabled={!connected}
          title={dirty ? "Unsaved changes (Ctrl+S)" : "Nothing has changed here since the last save"}
          onClick={() => savePreset(active.id, active.name)}
        >
          Save
        </button>
      </div>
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

  if (list.length === 0) return <p className="empty">The pedal hasn't sent its list of {isAmp ? "NAM models" : "IRs"} yet.</p>;

  const pick = (g: number) => fwSet(key, switchModel(list, entry, (g + list.length) % list.length));
  return (
    <div className="picker">
      <label className="field">
        <span className="field-label">{what}</span>
        <span className="stepper">
          <button className="icon-btn" aria-label={`Previous ${what}`} onClick={() => pick((at?.[0] ?? 0) - 1)}>
            <CaretLeftIcon size={18} weight="bold" />
          </button>
          <select className="select" value={at?.[0] ?? ""} onChange={(e) => pick(Number(e.target.value))}>
            {!at && <option value="">{entry === slots.length ? "Last USB upload" : "Empty slot"}</option>}
            {list.map((m, i) => (
              <option key={m.name + i} value={i}>
                {m.name.replace(/_/g, " ")}
              </option>
            ))}
          </select>
          <button className="icon-btn" aria-label={`Next ${what}`} onClick={() => pick((at?.[0] ?? -1) + 1)}>
            <CaretRightIcon size={18} weight="bold" />
          </button>
        </span>
      </label>
      {group && group.variants.length > 1 && (
        <div className="field">
          <span className="field-label">Variant</span>
          <div className="scroller">
            {group.variants.map((v) => (
              <button key={v.entry} className="pill" aria-pressed={v.entry === entry} onClick={() => fwSet(key, v.entry)}>
                {v.variant}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

/** Moving a block without dragging, and taking it out. */
function BlockTools({ chain, id }: { chain: Chain; id: InstId }) {
  const lane = laneOf(chain.lanes, id);
  const list = laneList(chain.lanes, lane);
  const at = list.indexOf(id);
  return (
    <div className="block-tools">
      {chain.split && rowOk(id) && (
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
      <button className="icon-btn" aria-label="Remove from the chain" title="Remove from the chain" onClick={() => chain.remove(id)}>
        <TrashIcon size={18} />
      </button>
    </div>
  );
}

/** More types than this and the pills become a list. */
const PILLS_MAX = 14;

function BlockPanel({ chain, id, levels }: { chain: Chain; id: InstId; levels: [number, number] | null }) {
  const fields = chain.f;
  const fxModules = useFwStore((s) => s.fxModules);
  const fxLoaded = useFwStore((s) => s.fxLoaded);
  const touch = useTouchLayout();
  const phone = useMedia("(max-width: 819px)");
  const block = instBlock(id);
  const on = block.on ? (num(fields, block.on) ?? 1) > 0.5 : true;
  const type = block.type;
  const typeIdx = type ? Math.round(num(fields, type.key) ?? type.def ?? 0) : 0;
  const choices = type ? typeChoicesForBlock(block.kind, type.labels, fxModules, typeIdx, fxLoaded) : [];

  const params = isInstalledNum(typeIdx)
    ? (findInstalledModule(block.kind, fxModules, typeIdx)?.knobs ?? []).slice(0, 8).map((k, j) => knobParam(k, knobKey(id, j)))
    : type && typeIdx > type.hi
      ? []
      : block.params(typeIdx);
  const isChoice = (fmt: string) => fmt === "onoff" || fmt === "list";
  const dials = params.filter((p) => !isChoice(p.fmt));
  const extras = params.filter((p) => isChoice(p.fmt));
  const Dial = touch ? Slider : Knob;

  return (
    <section className={`panel block-panel ${on ? "" : "block-off"}`} data-module={block.module} aria-label={chain.names[id]}>
      <header className="block-head">
        <span className="badge">
          <BlockIcon module={block.module} />
        </span>
        <h2>{chain.names[id]}</h2>
        {chain.free && !phone && <BlockTools chain={chain} id={id} />}
        {block.on && <Switch on={on} label={`${chain.names[id]} on`} onChange={(v) => setBlockOn(block.on, v)} />}
      </header>

      <div className="block-body">
        {isSlotBlock(id) && <SlotPicker id={id} />}

        {type && choices.length > 0 && (
          <div className="field">
            <span className="field-label">{type.label}</span>
            {choices.length > PILLS_MAX ? (
              <select className="select" aria-label={type.label} value={typeIdx} onChange={(e) => fwSet(type.key, Number(e.target.value))}>
                {choices.map((c) => (
                  <option key={`${c.value}-${c.label}`} value={c.value}>
                    {c.label}
                  </option>
                ))}
              </select>
            ) : (
              <div className="scroller">
                {choices.map((c) => (
                  <button key={`${c.value}-${c.label}`} className="pill" aria-pressed={typeIdx === c.value} onClick={() => fwSet(type.key, c.value)}>
                    {c.label}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {block.kind === "eq" && EQ_PRESETS[typeIdx] ? (
          <EqEditor type={typeIdx} params={params} get={(k) => num(fields, k)} presets={EQ_PRESETS[typeIdx]} onSet={fwSet} />
        ) : (
          <>
            {dials.length > 0 && (
              <div className={touch ? "slider-list" : "knob-grid"}>
                {dials.map((p) => (
                  <Dial key={p.key} param={p} value={num(fields, p.key)} onChange={(v) => fwSet(p.key, v)} />
                ))}
              </div>
            )}
            {extras.length > 0 && (
              <div className="settings">
                {extras.map((p) => (
                  <ParamControl key={p.key} param={p} value={num(fields, p.key)} onChange={(v) => fwSet(p.key, v)} />
                ))}
              </div>
            )}
          </>
        )}

        {levels && (
          <div className="block-levels">
            {(["In", "Out"] as const).map((name, i) => (
              <div key={name}>
                <span>{name}</span>
                <LevelMeter db={levels[i]} horizontal label={name} />
                <span>{meterText(levels[i])}</span>
              </div>
            ))}
          </div>
        )}
      </div>
      {chain.free && phone && <BlockTools chain={chain} id={id} />}
    </section>
  );
}

export function SoundView() {
  const chain = useChain();
  const lvb = useMemo(() => parseLvb(chain.f.lvb), [chain.f.lvb]);
  const id = chain.activeId;

  return (
    <>
      <PresetBar />
      <SignalChain chain={chain} lvb={lvb} />
      {id ? (
        <BlockPanel key={id} chain={chain} id={id} levels={lvb?.get(id) ?? null} />
      ) : (
        <section className="panel empty">This chain has no blocks yet. Add one with the + button.</section>
      )}
      <section className="panel preset-volume">
        <Slider param={{ ...PRESET_VOLUME, label: "Preset volume" }} value={num(chain.f, PRESET_VOLUME.key)} onChange={(v) => fwSet(PRESET_VOLUME.key, v)} />
      </section>
    </>
  );
}
