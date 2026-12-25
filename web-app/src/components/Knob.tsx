import { useRef } from "react";
import { resetValue, toPosition, type FwParam } from "../fw/fwParams";
import { isCentred, usePosition } from "../ui/hooks";

interface KnobProps {
  param: FwParam;
  value: number | null;
  onChange: (value: number) => void;
}

const SWEEP = 270;
const START = -135;
const R = 27;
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

export default function Knob({ param, value, onChange }: KnobProps) {
  const c = usePosition(param, value, onChange, resetValue(param));
  const drag = useRef<{ y: number; pos: number } | null>(null);
  const angle = START + c.frac * SWEEP;
  const origin = isCentred(param) ? START + (toPosition(param, 0) / c.max) * SWEEP : START;

  return (
    <div
      className={`knob ${c.active ? "knob-active" : ""}`}
      tabIndex={0}
      {...c.aria}
      title="Drag up or down · Shift for fine steps · Double-click to reset"
      onKeyDown={c.onKeyDown}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.current = { y: e.clientY, pos: c.pos };
        c.hold();
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (d) c.move(d.pos + (d.y - e.clientY) * (c.max / 100) * (e.shiftKey ? 0.15 : 0.65));
      }}
      onPointerUp={() => {
        drag.current = null;
        c.release();
      }}
      onPointerCancel={() => {
        drag.current = null;
        c.release();
      }}
      onDoubleClick={c.reset}
    >
      <svg viewBox="0 0 64 64" aria-hidden="true">
        <path className="knob-track" d={arc(START, START + SWEEP)} />
        <path className="knob-value" d={arc(origin, angle)} />
        <circle className="knob-cap" cx={C} cy={C} r={19} />
        <line className="knob-pointer" x1={C} y1={C - 8} x2={C} y2={C - 16} transform={`rotate(${angle} ${C} ${C})`} />
      </svg>
      <div className="knob-text">{c.text}</div>
      <div className="knob-label">{param.label}</div>
    </div>
  );
}
