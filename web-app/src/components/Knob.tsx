import { useRef, useState } from "react";
import {
  formatValue,
  fromPosition,
  positions,
  resetValue,
  toPosition,
  type FwParam,
} from "../fw/fwParams";

interface ParamKnobProps {
  param: FwParam;
  value: number | null;
  color?: string;
  disabled?: boolean;
  onChange: (value: number) => void;
}

const SWEEP = 270;
const START = -135;
const R = 25;
const C = 32;

function polar(deg: number): [number, number] {
  const a = ((deg - 90) * Math.PI) / 180;
  return [C + R * Math.cos(a), C + R * Math.sin(a)];
}

function arc(from: number, to: number): string {
  const [a0, a1] = from <= to ? [from, to] : [to, from];
  const [x0, y0] = polar(a0);
  const [x1, y1] = polar(a1);
  return `M ${x0} ${y0} A ${R} ${R} 0 ${a1 - a0 > 180 ? 1 : 0} 1 ${x1} ${y1}`;
}

export default function Knob({ param, value, color, disabled = false, onChange }: ParamKnobProps) {
  const maxPos = Math.max(1, positions(param));
  const [localPos, setLocalPos] = useState<number | null>(null);
  const drag = useRef<{ y: number; p: number } | null>(null);
  const raf = useRef<number | null>(null);
  const pending = useRef<number | null>(null);

  const curVal = value ?? param.def ?? param.lo;
  const shownPos = Math.max(0, Math.min(maxPos, localPos ?? toPosition(param, curVal)));
  const shownVal = localPos != null ? fromPosition(param, shownPos) : curVal;

  const angle = START + (shownPos / maxPos) * SWEEP;
  const bipolar = param.lo < 0 && param.hi > 0;
  const origin = bipolar ? START + (toPosition(param, 0) / maxPos) * SWEEP : START;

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
    <div
      className={`knob ${disabled ? "knob-disabled" : ""} ${localPos != null ? "knob-active" : ""}`}
      role="slider"
      tabIndex={disabled ? -1 : 0}
      aria-label={param.label}
      aria-valuemin={0}
      aria-valuemax={maxPos}
      aria-valuenow={shownPos}
      aria-valuetext={formatValue(param, shownVal)}
      style={color ? ({ "--mod": color } as React.CSSProperties) : undefined}
      onPointerDown={(e) => {
        if (disabled || (e.button !== 0 && e.pointerType === "mouse")) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.current = { y: e.clientY, p: shownPos };
        setLocalPos(shownPos);
      }}
      onPointerMove={(e) => {
        if (!drag.current) return;
        const sens = e.shiftKey ? 0.15 : 0.65;
        const next = Math.max(
          0,
          Math.min(maxPos, Math.round(drag.current.p + (drag.current.y - e.clientY) * (maxPos / 100) * sens))
        );
        if (next !== shownPos) {
          setLocalPos(next);
          scheduleSend(next);
        }
      }}
      onPointerUp={() => {
        if (!drag.current) return;
        drag.current = null;
        if (pending.current !== null) {
          onChange(fromPosition(param, pending.current));
          pending.current = null;
        }
        setLocalPos(null);
      }}
      onPointerCancel={() => {
        drag.current = null;
        setLocalPos(null);
      }}
      onDoubleClick={() => {
        if (disabled) return;
        const home = resetValue(param);
        if (home != null) onChange(home);
      }}
    >
      <div className="knob-dial">
        <svg viewBox="0 0 64 64">
          <path className="knob-track" d={arc(START, START + SWEEP)} />
          <path className="knob-value" d={arc(origin, angle)} />
          <circle className="knob-cap" cx={C} cy={C} r={17} />
          <line
            className="knob-pointer"
            x1={C}
            y1={C - 6}
            x2={C}
            y2={C - 14}
            transform={`rotate(${angle} ${C} ${C})`}
          />
        </svg>
      </div>
      <div className="knob-text">{value == null && localPos == null ? "—" : formatValue(param, shownVal)}</div>
      <div className="knob-label">{param.label}</div>
    </div>
  );
}
