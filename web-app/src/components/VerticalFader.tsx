import { useCallback, useRef } from "react";
import { formatValue, toPosition, type FwParam } from "../fw/fwParams";
import { isCentred, useDoubleTap, usePosition } from "../ui/hooks";

interface VerticalFaderProps {
  param: FwParam;
  value: number | null;
  home?: number;
  onChange: (v: number) => void;
}

export default function VerticalFader({ param, value, home = param.def ?? 0, onChange }: VerticalFaderProps) {
  const c = usePosition(param, value, onChange, home);
  const el = useRef<HTMLDivElement>(null);
  const drag = useRef<{ y: number; pos: number; touch: boolean; moved: boolean } | null>(null);
  const tap = useDoubleTap(c.reset);
  const { wheelRef } = c;
  const both = useCallback(
    (n: HTMLDivElement | null) => {
      el.current = n;
      wheelRef(n);
    },
    [wheelRef],
  );
  const homeAt = toPosition(param, home) / c.max;
  const from = isCentred(param) ? homeAt : 0;

  const at = (y: number) => {
    const r = el.current!.getBoundingClientRect();
    return ((r.bottom - y) / (r.height || 1)) * c.max;
  };

  return (
    <div className="vfader">
      <span className="vfader-val">{c.text}</span>
      <div
        ref={both}
        className="vfader-track"
        tabIndex={0}
        {...c.aria}
        aria-orientation="vertical"
        title={`Double-click to reset to ${formatValue(param, home)}`}
        onKeyDown={c.onKeyDown}
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          const touch = e.pointerType !== "mouse";
          e.currentTarget.setPointerCapture(e.pointerId);
          drag.current = { y: e.clientY, pos: c.pos, touch, moved: false };
          if (!touch) c.move(at(e.clientY));
        }}
        onPointerMove={(e) => {
          const d = drag.current;
          if (!d) return;
          if (!d.touch) return c.move(at(e.clientY));
          const dy = d.y - e.clientY;
          if (!d.moved && Math.abs(dy) < 4) return;
          d.moved = true;
          c.move(d.pos + (dy / (el.current!.clientHeight || 1)) * c.max);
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
        <span className="vfader-groove" />
        <span className="vfader-fill" style={{ bottom: `${Math.min(c.frac, from) * 100}%`, height: `${Math.abs(c.frac - from) * 100}%` }} />
        <span className="vfader-home" style={{ bottom: `${homeAt * 100}%` }} />
        <span className="vfader-cap" style={{ bottom: `${c.frac * 100}%` }} />
      </div>
    </div>
  );
}
