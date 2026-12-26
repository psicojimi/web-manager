export interface PickerOption {
  value: string | number;
  label: string;
  disabled?: boolean;
}

/** Whether all the options can be on screen at once; longer lists stay as a drop-down. */
const fits = (options: PickerOption[]) =>
  options.length <= 5 || (options.length <= 16 && options.reduce((n, o) => n + o.label.length, 0) <= 160);

/** One of a list: every option in view, or a drop-down when there are too many. */
export default function Picker({
  label,
  value,
  options,
  onPick,
}: {
  label: string;
  value: string | number;
  options: PickerOption[];
  onPick: (value: string) => void;
}) {
  if (!fits(options))
    return (
      <select className="select" aria-label={label} value={value} onChange={(e) => onPick(e.target.value)}>
        {options.map((o) => (
          <option key={o.value} value={o.value} disabled={o.disabled}>
            {o.label}
          </option>
        ))}
      </select>
    );
  return (
    <div className="segmented options" role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button key={o.value} type="button" role="radio" aria-checked={o.value === value} disabled={o.disabled} onClick={() => o.value !== value && onPick(String(o.value))}>
          {o.label}
        </button>
      ))}
    </div>
  );
}
