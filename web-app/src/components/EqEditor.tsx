import { useState } from "react";
import { matchEqPreset, type EqPreset, type FwParam } from "../fw/fwParams";
import { useTouchLayout } from "../ui/hooks";
import EqCurve, { EQ_BANDS } from "./EqCurve";
import Knob from "./Knob";
import Slider from "./Slider";
import VerticalFader from "./VerticalFader";

/** The curve, its presets, and the controls: by band for the Parametric EQ, faders for the graphic ones. */
export default function EqEditor({
  type,
  params,
  get,
  presets,
  onSet,
}: {
  type: number;
  params: FwParam[];
  get: (key: string) => number | null;
  presets: EqPreset[];
  onSet: (key: string, value: number) => void;
}) {
  const [band, setBand] = useState(3);
  const touch = useTouchLayout();
  // the Flat preset is what the pedal itself starts from
  const raw = params.map((p) => get(p.key));
  const values = raw.map((v, i) => v ?? presets[0]?.values[i] ?? 0);
  const match = matchEqPreset(presets, raw);
  const Control = touch ? Slider : Knob;

  return (
    <div className="eq">
      <EqCurve type={type} params={params} values={values} band={band} onBand={setBand} onSet={(p, v) => onSet(p.key, v)} />

      {type === 0 ? (
        <>
          <div className="scroller" role="tablist" aria-label="EQ band">
            {EQ_BANDS.map((b, i) => (
              <button key={b.name} role="tab" aria-selected={band === i} className="pill" onClick={() => setBand(i)}>
                {b.name}
              </button>
            ))}
          </div>
          <div className={touch ? "slider-list" : "knob-grid"}>
            {EQ_BANDS[band].at.map((i) => (
              <Control key={params[i].key} param={params[i]} value={raw[i]} onChange={(v) => onSet(params[i].key, v)} />
            ))}
          </div>
        </>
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

      <div className="field">
        <span className="field-label">Start from a preset</span>
        <div className="scroller">
          {presets.map((pr) => (
            <button
              key={pr.name}
              className="pill"
              aria-pressed={match === pr.name}
              onClick={() => params.forEach((p, i) => pr.values[i] != null && onSet(p.key, pr.values[i]))}
            >
              {pr.name}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
