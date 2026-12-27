import { useState } from "react";
import { formatValue, matchEqPreset, type EqPreset, type FwParam } from "../fw/fwParams";
import EqCurve, { EQ_BANDS } from "./EqCurve";
import Knob from "./Knob";
import Stepper from "./Stepper";
import VerticalFader from "./VerticalFader";

type Get = (key: string) => number | null;
type Set = (key: string, value: number) => void;

/** The knobs of a band: the band's own name is on its button. */
const knobLabel = (p: FwParam) => (p.fmt === "q" ? "Q" : p.fmt === "hz" ? "Frequency" : p.fmt === "db" && !p.key.endsWith("_level") ? "Gain" : p.label);

/** Every band and what it is set to; the knobs are the chosen one's. */
function Bands({ params, raw, band, onBand, onSet }: { params: FwParam[]; raw: (number | null)[]; band: number; onBand: (i: number) => void; onSet: Set }) {
  const text = (i: number) => (raw[i] == null ? "—" : formatValue(params[i], raw[i]));
  return (
    <div className="eq-side">
      <div className="eq-bands" role="tablist" aria-label="EQ band">
        {EQ_BANDS.map((b, i) => {
          const [main, hz, q] = b.at;
          return (
            <button key={b.name} role="tab" aria-selected={band === i} onClick={() => onBand(i)}>
              <span>{b.name}</span>
              <b>{text(main)}</b>
              <small>
                {hz != null && text(hz)}
                {q != null && ` · Q ${text(q)}`}
              </small>
            </button>
          );
        })}
      </div>
      <div className="eq-dials" role="tabpanel" aria-label={EQ_BANDS[band].name}>
        {EQ_BANDS[band].at.map((i) => (
          <Knob key={params[i].key} param={{ ...params[i], label: knobLabel(params[i]) }} value={raw[i]} onChange={(v) => onSet(params[i].key, v)} />
        ))}
      </div>
    </div>
  );
}

export function EqPresetPicker({ params, get, presets, onSet, superlux }: { params: FwParam[]; get: Get; presets: EqPreset[]; onSet: Set; superlux?: number | null }) {
  const match = matchEqPreset(presets, params.map((p) => get(p.key)));
  const at = presets.findIndex((p) => p.name === match);
  // Global EQ: SUPERLUX is one more preset (geq_superlux); it leaves the knobs' values alone
  const extra = superlux == null ? [] : ["Custom", "SUPERLUX"];
  return (
    <Stepper
      what="EQ preset"
      value={extra.length ? (superlux! > 0.5 ? 1 : at < 0 ? 0 : at + 2) : at}
      options={[...extra, ...presets.map((p) => p.name)]}
      blank="Custom"
      onPick={(i) => {
        if (extra.length) onSet("geq_superlux", i === 1 ? 1 : 0);
        const to = presets[i - extra.length];
        if (to) params.forEach((p, k) => to.values[k] != null && onSet(p.key, to.values[k]));
      }}
    />
  );
}

/** The curve and its controls: by band for the Parametric EQ, faders for the graphic ones. */
export default function EqEditor({ type, params, get, flat, onSet }: { type: number; params: FwParam[]; get: Get; flat?: EqPreset; onSet: Set }) {
  const [band, setBand] = useState(3);
  // the Flat preset is what the pedal itself starts from
  const raw = params.map((p) => get(p.key));
  const values = raw.map((v, i) => v ?? flat?.values[i] ?? 0);

  return (
    <div className="eq">
      <EqCurve type={type} params={params} values={values} band={band} onBand={setBand} onSet={(p, v) => onSet(p.key, v)} />
      {type === 0 ? (
        <Bands params={params} raw={raw} band={band} onBand={setBand} onSet={onSet} />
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
