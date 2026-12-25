import { CaretLeftIcon, CaretRightIcon } from "@phosphor-icons/react";

/** A list with arrows to try the next one. */
export default function Stepper({ what, value, options, blank, onPick }: { what: string; value: number; options: string[]; blank?: string; onPick: (i: number) => void }) {
  const n = options.length;
  return (
    <div className="stepper" role="group" aria-label={what}>
      <button className="icon-btn" aria-label={`Previous ${what}`} onClick={() => onPick((Math.max(value, 0) - 1 + n) % n)}>
        <CaretLeftIcon size={18} weight="bold" />
      </button>
      <select className="select" aria-label={what} title={what} value={value < 0 ? "" : value} onChange={(e) => onPick(Number(e.target.value))}>
        {value < 0 && <option value="">{blank}</option>}
        {options.map((o, i) => (
          <option key={o + i} value={i}>
            {o}
          </option>
        ))}
      </select>
      <button className="icon-btn" aria-label={`Next ${what}`} onClick={() => onPick((value + 1) % n)}>
        <CaretRightIcon size={18} weight="bold" />
      </button>
    </div>
  );
}
