import { useState } from "react";
import Sheet, { ConfirmSheet } from "../components/Sheet";
import { inEngine } from "../engine/engineLink";
import { MAP_OWN, onoffParam, PRESET_VOLUME, SCENES, sceneNameKey, sceneNameParam } from "../fw/fwParams";
import { chainAction, deletePreset, fwSet, isFreeChain, loadPreset, num, renamePreset, savePreset, useFwStatus } from "../store/fwStore";
import { NameForm, ParamControl } from "./Controls";
import { slotText, useActivePreset, useEdited } from "./Presets";

const FOLLOW = onoffParam("follow", "Follow global mappings");

/** What belongs to the preset in use: the pedal's own Preset options page. */
export function PresetOptionsSheet({ onClose, onSaveAs }: { onClose: () => void; onSaveAs: () => void }) {
  const f = useFwStatus();
  const active = useActivePreset();
  const edited = useEdited();
  const [asking, setAsking] = useState<"discard" | "clear" | "delete" | null>(null);
  const free = isFreeChain(f);
  const mapOwn = num(f, MAP_OWN);

  if (asking === "discard")
    return (
      <ConfirmSheet
        title="Discard the changes?"
        text={`“${active.name}” goes back to how it was last saved.`}
        yes="Discard"
        onYes={() => loadPreset(active.id)}
        onClose={onClose}
      />
    );
  if (asking === "clear")
    return (
      <ConfirmSheet title="Clear the chain?" text="Every block leaves the chain. The saved preset stays as it is until you save." yes="Clear" onYes={() => chainAction("clear")} onClose={onClose} />
    );
  if (asking === "delete")
    return (
      <ConfirmSheet
        title="Delete this preset?"
        text={`“${active.name}” is removed from the pedal. This can't be undone.`}
        yes="Delete"
        onYes={() => deletePreset(active.id)}
        onClose={onClose}
      />
    );

  return (
    <Sheet title={`Preset ${slotText(active.no)}`} onClose={onClose}>
      <div className="preset-options">
        <NameForm key={active.id} initial={active.name} yes="Rename" onSubmit={(name) => renamePreset(active.id, name)} />
        <div className="settings">
          <ParamControl param={{ ...PRESET_VOLUME, label: "Volume" }} value={num(f, PRESET_VOLUME.key)} onChange={(v) => fwSet(PRESET_VOLUME.key, v)} />
          {sceneNameKey(1) in f &&
            Array.from({ length: SCENES }, (_, i) => i + 1).map((s) => (
              <ParamControl key={s} param={sceneNameParam(s)} value={num(f, sceneNameKey(s))} onChange={(v) => fwSet(sceneNameKey(s), v)} />
            ))}
          <div className="setting">
            <span className="setting-label">Chain</span>
            <div className="segmented" role="radiogroup" aria-label="Chain">
              {(["Free", "Fixed"] as const).map((m) => (
                <button key={m} role="radio" aria-checked={free === (m === "Free")} onClick={() => free !== (m === "Free") && chainAction(m === "Free" ? "free" : "fixed")}>
                  {m}
                </button>
              ))}
            </div>
          </div>
          {mapOwn != null && (
            <ParamControl param={FOLLOW} value={mapOwn > 0.5 ? 0 : 1} hint="Off: this preset's own MIDI and expression mappings" onChange={(v) => fwSet(MAP_OWN, v > 0.5 ? 0 : 1)} />
          )}
        </div>
        <p className="setting-hint">Except for the name, changes are kept when you save the preset.</p>
        <button className={`btn ${edited ? "btn-primary" : ""}`} onClick={() => savePreset(active.id, active.name)}>
          Save
        </button>
        <div className="menu">
          <button onClick={onSaveAs}>Save as…</button>
          <button disabled={!edited} onClick={() => setAsking("discard")}>
            Discard changes
          </button>
          {/* (the pedal clears a free chain only, and says nothing about a fixed one) */}
          <button className="menu-danger" disabled={inEngine && !free} onClick={() => setAsking("clear")}>
            Clear the chain
          </button>
          <button className="menu-danger" onClick={() => setAsking("delete")}>
            Delete preset
          </button>
        </div>
      </div>
    </Sheet>
  );
}
