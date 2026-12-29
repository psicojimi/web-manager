import { useCallback, useRef } from "react";
import { resetValue, toPosition, type FwParam } from "../fw/fwParams";
import { isCentred, useDoubleTap, usePosition } from "../ui/hooks";

interface SliderProps {
  param: FwParam;
  value: number | null;
  home?: number | null;
  onChange: (value: number) => void;
}

/**
 * A wide row whose whole surface is the control. A mouse sets the value where it clicks; a finger moves it from where
 * it is, sideways only, so scrolling past a slider never changes the sound.
 */
export default function Slider({ param, value, home = resetValue(param), onChange }: SliderProps) {
  const c = usePosition(param, value, onChange, home);
  const el = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; pos: number; touch: boolean; moved: boolean } | null>(null);
  const tap = useDoubleTap(c.reset);
  const { wheelRef } = c;
  const both = useCallback(
    (n: HTMLDivElement | null) => {
      el.current = n;
      wheelRef(n);
    },
    [wheelRef],
  );
  const zero = isCentred(param) ? toPosition(param, 0) / c.max : 0;

  const at = (x: number) => {
    const r = el.current!.getBoundingClientRect();
    return ((x - r.left) / (r.width || 1)) * c.max;
  };

  return (
    <div
      ref={both}
      className={`slider ${c.active ? "slider-active" : ""}`}
      tabIndex={0}
      {...c.aria}
      onKeyDown={c.onKeyDown}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        const touch = e.pointerType !== "mouse";
        drag.current = { x: e.clientX, pos: c.pos, touch, moved: false };
        if (!touch) {
          e.currentTarget.setPointerCapture(e.pointerId);
          c.move(at(e.clientX));
        }
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (!d) return;
        if (!d.touch) return c.move(at(e.clientX));
        const dx = e.clientX - d.x;
        if (!d.moved) {
          if (Math.abs(dx) < 6) return;
          d.moved = true;
          d.x = e.clientX;
          e.currentTarget.setPointerCapture(e.pointerId);
          c.hold();
          return;
        }
        c.move(d.pos + (dx / (el.current!.clientWidth || 1)) * c.max);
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
      onDoubleClick={(e) => {
        if ((e.nativeEvent as PointerEvent).pointerType !== "touch") c.reset();
      }}
    >
      <span className="slider-label">{param.label}</span>
      <span className="slider-value">{c.text}</span>
      <span className="slider-rail">
        <span
          className="slider-fill"
          style={{ left: `${Math.min(c.frac, zero) * 100}%`, width: `${Math.abs(c.frac - zero) * 100}%` }}
        />
        <span className="slider-thumb" style={{ left: `${c.frac * 100}%` }} />
      </span>
    </div>
  );
}
