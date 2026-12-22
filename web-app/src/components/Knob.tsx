import { useRef, useState } from "react";

interface KnobProps {
  label: string;
  value: number; // 0..100
  min?: number;
  max?: number;
  bipolar?: boolean;
  color?: string;
  format?: (v: number) => string;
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

export default function Knob({
  label,
  value,
  min = 0,
  max = 100,
  bipolar = false,
  color,
  format,
  onChange,
}: KnobProps) {
  const [local, setLocal] = useState<number | null>(null);
  const drag = useRef<{ y: number; v: number } | null>(null);
  const raf = useRef<number | null>(null);
  const pending = useRef<number | null>(null);

  const clamped = Math.max(min, Math.min(max, local ?? value));
  const norm = (clamped - min) / (max - min || 1);
  const angle = START + norm * SWEEP;
  const origin = bipolar ? 0 : START;

  const scheduleSend = (v: number) => {
    pending.current = v;
    if (raf.current !== null) return;
    raf.current = requestAnimationFrame(() => {
      raf.current = null;
      if (pending.current !== null) {
        onChange(pending.current);
        pending.current = null;
      }
    });
  };

  return (
    <div
      className="knob"
      role="slider"
      tabIndex={0}
      aria-label={label}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={Math.round(clamped)}
      style={color ? ({ "--mod": color } as React.CSSProperties) : undefined}
      onPointerDown={(e) => {
        if (e.button !== 0 && e.pointerType === "mouse") return;
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.current = { y: e.clientY, v: clamped };
        setLocal(clamped);
      }}
      onPointerMove={(e) => {
        if (!drag.current) return;
        const range = max - min;
        const next = Math.max(
          min,
          Math.min(max, drag.current.v + ((drag.current.y - e.clientY) / 140) * range)
        );
        setLocal(next);
        scheduleSend(next);
      }}
      onPointerUp={() => {
        if (!drag.current) return;
        drag.current = null;
        if (pending.current !== null) {
          onChange(pending.current);
          pending.current = null;
        }
        setLocal(null);
      }}
      onPointerCancel={() => {
        drag.current = null;
        setLocal(null);
      }}
      onDoubleClick={() => {
        const home = bipolar ? (min + max) / 2 : min;
        onChange(home);
      }}
    >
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
      <div className="knob-text">{format ? format(clamped) : Math.round(clamped)}</div>
      <div className="knob-label">{label}</div>
    </div>
  );
}
