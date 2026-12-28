import { CaretLeftIcon, CaretRightIcon, MagnifyingGlassIcon } from "@phosphor-icons/react";
import { memo, useCallback, useEffect, useRef } from "react";

interface StepperProps {
  what: string;
  value: number;
  options: string[];
  blank?: string;
  onPick: (i: number) => void;
  /** A button to search the list (the same function on every draw). */
  onSearch?: () => void;
  /** The app's own list in place of the system's, which can't show the pedals. */
  onList?: () => void;
}

/** A list with arrows to try the next one. */
export default function Stepper({ onPick, ...rest }: StepperProps) {
  const pick = useRef(onPick);
  useEffect(() => {
    pick.current = onPick;
  });
  return <List {...rest} onPick={useCallback((i) => pick.current(i), [])} />;
}

/** (up to a hundred options: drawn again only when one of them changed) */
const List = memo(
  function List({ what, value, options, blank, onPick, onSearch, onList }: StepperProps) {
  const n = options.length;
  return (
    <div className="stepper" role="group" aria-label={what}>
      <button className="icon-btn" aria-label={`Previous ${what}`} onClick={() => onPick((Math.max(value, 0) - 1 + n) % n)}>
        <CaretLeftIcon size={18} weight="bold" />
      </button>
      {onList ? (
        <button className="select stepper-list" aria-label={what} title={what} aria-haspopup="dialog" onClick={onList}>
          {value < 0 ? blank : options[value]}
        </button>
      ) : (
        <select className="select" aria-label={what} title={what} value={value < 0 ? "" : value} onChange={(e) => onPick(Number(e.target.value))}>
          {value < 0 && <option value="">{blank}</option>}
          {options.map((o, i) => (
            <option key={o + i} value={i}>
              {o}
            </option>
          ))}
        </select>
      )}
      <button className="icon-btn" aria-label={`Next ${what}`} onClick={() => onPick((value + 1) % n)}>
        <CaretRightIcon size={18} weight="bold" />
      </button>
      {onSearch && (
        <button className="icon-btn" aria-label={`Search ${what}`} title="Search by name, pedal or style" onClick={onSearch}>
          <MagnifyingGlassIcon size={18} weight="bold" />
        </button>
      )}
    </div>
  );
},
  (a, b) => a.what === b.what && a.value === b.value && a.blank === b.blank && a.options.length === b.options.length && a.options.every((o, i) => o === b.options[i])
);
