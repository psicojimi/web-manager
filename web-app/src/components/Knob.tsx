import { memo, useId, useRef } from "react";
import { resetValue, toPosition, type FwParam } from "../fw/fwParams";
import { useMidiTarget } from "../midi/Midi";
import { isCentred, useDoubleTap, usePosition } from "../ui/hooks";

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

/** How far a drag goes from end to end, in pixels. */
const TRAVEL = 160;

/** Up or right turns it up. A second tap or a double-click puts it back to its default. */
const sameParam = (a: FwParam, b: FwParam) =>
  a === b || (a.key === b.key && a.label === b.label && a.lo === b.lo && a.hi === b.hi && a.fmt === b.fmt && a.step === b.step && a.unit === b.unit && a.log === b.log && a.def === b.def);

function Knob({ param, value, onChange }: KnobProps) {
  const c = usePosition(param, value, onChange, resetValue(param));
  const midi = useMidiTarget({ key: param.key });
  const drag = useRef<{ x: number; y: number; pos: number; touch: boolean; moved: boolean } | null>(null);
  const tap = useDoubleTap(c.reset);
  const touched = useRef(false);
  const cap = useId();
  const angle = START + c.frac * SWEEP;
  const origin = isCentred(param) ? START + (toPosition(param, 0) / c.max) * SWEEP : START;

  return (
    <div
      ref={c.wheelRef}
      className={`knob ${c.active ? "knob-active" : ""}`}
      tabIndex={0}
      {...c.aria}
      {...midi}
      title="Drag up or down · Shift for fine steps · Double-click to reset · Right-click for MIDI"
      onKeyDown={c.onKeyDown}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.current = { x: e.clientX, y: e.clientY, pos: c.pos, touch: e.pointerType !== "mouse", moved: false };
        touched.current = drag.current.touch;
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (!d) return;
        const by = e.clientX - d.x + (d.y - e.clientY);
        if (!d.moved) {
          if (Math.hypot(e.clientX - d.x, e.clientY - d.y) < (d.touch ? 5 : 2)) return;
          d.moved = true;
          c.hold();
        }
        c.move(d.pos + by * (c.max / TRAVEL) * (e.shiftKey ? 0.2 : 1));
      }}
      onPointerUp={() => {
        const d = drag.current;
        drag.current = null;
        c.release();
        if (d?.touch && !d.moved) tap();
      }}
      onPointerCancel={() => {
        drag.current = null;
        c.release();
      }}
      onDoubleClick={() => {
        if (!touched.current) c.reset();
      }}
    >
      <svg viewBox="0 0 64 60" preserveAspectRatio="xMidYMax meet" aria-hidden="true">
        <linearGradient id={cap} x1="0" y1="0" x2="0" y2="1">
          <stop className="knob-cap-top" offset="0" />
          <stop className="knob-cap-bottom" offset="1" />
        </linearGradient>
        <path className="knob-track" d={arc(START, START + SWEEP)} />
        <path className="knob-value" d={arc(origin, angle)} />
        <circle className="knob-cap" cx={C} cy={C} r={20} fill={`url(#${cap})`} />
        <line className="knob-pointer" x1={C} y1={C - 9} x2={C} y2={C - 16} transform={`rotate(${angle} ${C} ${C})`} />
      </svg>
      <div className="knob-text">{c.text}</div>
      <div className="knob-label">{param.label}</div>
    </div>
  );
}

/** Drawn again only for a new value: what its callbacks do depends on its param alone. */
export default memo(Knob, (a, b) => a.value === b.value && sameParam(a.param, b.param));
