import { useState } from "react";
import { resetValue, SETTING_DEFAULTS, SETTING_HINTS, type FwParam, type FwSetting } from "../fw/fwParams";
import { fwSet, useFwStore } from "../store/fwStore";
import Slider from "../components/Slider";

export function Switch({ on, label, disabled, onChange }: { on: boolean; label: string; disabled?: boolean; onChange: (on: boolean) => void }) {
  return (
    <button type="button" className="switch" role="switch" aria-checked={on} aria-label={label} disabled={disabled} onClick={() => onChange(!on)} />
  );
}

/** One value as the control that suits it: a switch, a list or a slider. */
export function ParamControl({
  param,
  value,
  hint,
  home = resetValue(param),
  onChange,
}: {
  param: FwParam;
  value: number | null;
  hint?: string;
  home?: number | null;
  onChange: (v: number) => void;
}) {
  const cur = value ?? param.def ?? param.lo;
  if (param.fmt !== "onoff" && !(param.fmt === "list" && param.labels)) {
    return (
      <div className="setting-slider">
        <Slider param={param} value={value} home={home} onChange={onChange} />
        {hint && <p className="setting-hint">{hint}</p>}
      </div>
    );
  }
  return (
    <div className="setting">
      <div className="setting-text">
        <span className="setting-label">{param.label}</span>
        {hint && <span className="setting-hint">{hint}</span>}
      </div>
      {param.fmt === "onoff" ? (
        <Switch on={cur > 0.5} label={param.label} onChange={(on) => onChange(on ? 1 : 0)} />
      ) : (
        <select className="select" aria-label={param.label} value={Math.round(cur)} onChange={(e) => onChange(Number(e.target.value))}>
          {/* a blank label: a value the pedal no longer has (the styles taken out) */}
          {param.labels!.map((l, i) => l && (
            <option key={l} value={param.lo + i}>
              {l}
            </option>
          ))}
        </select>
      )}
      {/* phones: a value too long for any list box is also said under it, whole */}
      {param.fmt !== "onoff" && (param.labels?.[Math.round(cur) - param.lo]?.length ?? 0) > 30 && <p className="setting-full">{param.labels![Math.round(cur) - param.lo]}</p>}
    </div>
  );
}

/** A pedal setting, read from and written to the pedal. */
export function SettingControl({ setting, labels }: { setting: FwSetting; labels?: readonly string[] }) {
  const settings = useFwStore((s) => s.settings);
  const themes = useFwStore((s) => s.themes);
  const { key, bit } = setting;
  const stored = settings[key] ?? SETTING_DEFAULTS[key] ?? null;
  const packed = Math.round(stored ?? 0);
  return (
    <ParamControl
      param={{ ...setting, labels: setting.themes ? themes : (labels ?? setting.labels) }}
      value={bit == null ? stored : (packed >> bit) & 1}
      home={SETTING_DEFAULTS[key] ?? null}
      hint={SETTING_HINTS[key]}
      onChange={(v) => fwSet(key, bit == null ? v : v > 0.5 ? packed | (1 << bit) : packed & ~(1 << bit))}
    />
  );
}

/** The settings this pedal has, in the form its firmware has them. */
export const shownSettings = (list: FwSetting[], settings: Record<string, number>): FwSetting[] => {
  const known = Object.keys(settings).length > 0;
  return list
    .map((s) => (known && s.needs && s.fallback && !(s.needs in settings) ? s.fallback : s))
    .filter((s) => (!s.newer || !known || s.key in settings) && !(s.without && s.without in settings));
};

/** A text field with its own button, for names. */
export function NameForm({
  initial,
  yes,
  onSubmit,
  label = "Preset name",
}: {
  initial: string;
  yes: string;
  onSubmit: (name: string) => void;
  label?: string;
}) {
  const [name, setName] = useState(initial);
  return (
    <form
      className="name-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (name.trim()) onSubmit(name);
      }}
    >
      <input className="input" aria-label={label} placeholder={label} maxLength={23} value={name} onChange={(e) => setName(e.target.value)} />
      <button className="btn btn-primary" disabled={!name.trim()}>
        {yes}
      </button>
    </form>
  );
}
