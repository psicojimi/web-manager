import { useRef, useState } from "react";
import { formatValue, fromPosition, positions, toPosition, type FwParam } from "../fw/fwParams";

interface VerticalFaderProps {
  param: FwParam;
  value: number | null;
  home?: number;
  disabled?: boolean;
  onChange: (v: number) => void;
}

export default function VerticalFader({
  param,
  value,
  home = param.def ?? 0,
  disabled = false,
  onChange,
}: VerticalFaderProps) {
  const maxPos = Math.max(1, positions(param));
  const [localPos, setLocalPos] = useState<number | null>(null);
  const track = useRef<HTMLDivElement>(null);
  const drag = useRef<boolean>(false);
  const raf = useRef<number | null>(null);
  const pending = useRef<number | null>(null);

  const curVal = value ?? home;
  const shownPos = Math.max(0, Math.min(maxPos, localPos ?? toPosition(param, curVal)));
  const shownVal = localPos != null ? fromPosition(param, shownPos) : curVal;
  const frac = shownPos / maxPos;
  const homeFrac = toPosition(param, home) / maxPos;

  const at = (clientY: number) => {
    const r = track.current!.getBoundingClientRect();
    const f = Math.max(0, Math.min(1, (r.bottom - clientY) / (r.height || 1)));
    return Math.round(f * maxPos);
  };

  const scheduleSend = (pos: number) => {
    pending.current = pos;
    if (raf.current !== null) return;
    raf.current = requestAnimationFrame(() => {
      raf.current = null;
      if (pending.current !== null) {
        onChange(fromPosition(param, pending.current));
        pending.current = null;
      }
    });
  };

  return (
    <div className="vfader">
      <div
        ref={track}
        className="vfader-track"
        role="slider"
        tabIndex={disabled ? -1 : 0}
        aria-label={param.label}
        aria-orientation="vertical"
        aria-valuemin={0}
        aria-valuemax={maxPos}
        aria-valuenow={shownPos}
        aria-valuetext={formatValue(param, shownVal)}
        title={`Double-click to reset to ${formatValue(param, home)}`}
        onPointerDown={(e) => {
          if (disabled || (e.button !== 0 && e.pointerType === "mouse")) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          drag.current = true;
          const p = at(e.clientY);
          setLocalPos(p);
          scheduleSend(p);
        }}
        onPointerMove={(e) => {
          if (!drag.current) return;
          const p = at(e.clientY);
          setLocalPos(p);
          scheduleSend(p);
        }}
        onPointerUp={() => {
          if (!drag.current) return;
          drag.current = false;
          if (pending.current !== null) {
            onChange(fromPosition(param, pending.current));
            pending.current = null;
          }
          setLocalPos(null);
        }}
        onPointerCancel={() => {
          drag.current = false;
          setLocalPos(null);
        }}
        onDoubleClick={() => {
          if (disabled) return;
          onChange(home);
        }}
      >
        <span className="vfader-groove" />
        <span className="vfader-fill" style={{ height: `${frac * 100}%` }} />
        <span className="vfader-home" style={{ bottom: `${homeFrac * 100}%` }} />
        <span className="vfader-cap" style={{ bottom: `${frac * 100}%` }} />
      </div>
      <span className="vfader-val">
        {value == null && localPos == null ? "—" : formatValue(param, shownVal)}
      </span>
    </div>
  );
}
