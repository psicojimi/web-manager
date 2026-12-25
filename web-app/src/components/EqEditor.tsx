import { useState } from "react";
import { matchEqPreset, type EqPreset, type FwParam } from "../fw/fwParams";
import EqCurve, { EQ_BANDS } from "./EqCurve";
import Knob from "./Knob";
import Stepper from "./Stepper";
import VerticalFader from "./VerticalFader";

type Get = (key: string) => number | null;
type Set = (key: string, value: number) => void;

/** The Parametric EQ's controls as a table: a band to a column, its gain, frequency and Q down the rows. */
const TABLE = [0, 1, 3, 6, 9, 12, 14, 2, 4, 7, 10, 13, 15, null, 5, 8, 11, null];

export function EqPresetPicker({ params, get, presets, onSet }: { params: FwParam[]; get: Get; presets: EqPreset[]; onSet: Set }) {
  const match = matchEqPreset(presets, params.map((p) => get(p.key)));
  return (
    <Stepper
      what="EQ preset"
      value={presets.findIndex((p) => p.name === match)}
      options={presets.map((p) => p.name)}
      blank="Custom"
      onPick={(i) => params.forEach((p, k) => presets[i].values[k] != null && onSet(p.key, presets[i].values[k]))}
    />
  );
}

/** The curve and all its controls: knobs for the Parametric EQ, faders for the graphic ones. */
export default function EqEditor({ type, params, get, flat, onSet }: { type: number; params: FwParam[]; get: Get; flat?: EqPreset; onSet: Set }) {
  const [band, setBand] = useState(3);
  // the Flat preset is what the pedal itself starts from
  const raw = params.map((p) => get(p.key));
  const values = raw.map((v, i) => v ?? flat?.values[i] ?? 0);

  return (
    <div className="eq">
      <EqCurve type={type} params={params} values={values} band={band} onBand={setBand} onSet={(p, v) => onSet(p.key, v)} />
      {type === 0 ? (
        <div className="eq-knobs">
          {TABLE.map((i, cell) =>
            i == null ? (
              <span key={`gap${cell}`} />
            ) : (
              <Knob key={params[i].key} param={params[i]} value={raw[i]} onGrab={() => setBand(EQ_BANDS.findIndex((b) => b.at.includes(i)))} onChange={(v) => onSet(params[i].key, v)} />
            )
          )}
        </div>
      ) : (
        <div className="eq-faders">
          {params.map((p, i) => (
            <div key={p.key} className="eq-fader">
              <VerticalFader param={p} value={raw[i]} home={0} onChange={(v) => onSet(p.key, v)} />
              <span>{p.label.replace(" kHz", "k").replace(" Hz", "")}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
