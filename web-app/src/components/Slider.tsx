import { useRef, useState } from "react";
import { formatValue, fromPosition, positions, toPosition, type FwParam } from "../fw/fwParams";

interface SliderProps {
  param: FwParam;
  value: number | null;
  color?: string;
  disabled?: boolean;
  onChange: (value: number) => void;
}

export default function Slider({ param, value, color, disabled = false, onChange }: SliderProps) {
  const maxPos = Math.max(1, positions(param));
  const [localPos, setLocalPos] = useState<number | null>(null);
  const track = useRef<HTMLDivElement>(null);
  const dragging = useRef(false);
  const raf = useRef<number | null>(null);
  const pending = useRef<number | null>(null);

  const curVal = value ?? param.def ?? param.lo;
  const shownPos = Math.max(0, Math.min(maxPos, localPos ?? toPosition(param, curVal)));
  const shownVal = localPos != null ? fromPosition(param, shownPos) : curVal;
  const frac = shownPos / maxPos;
  const centred = param.lo < 0 && param.hi > 0;
  const zeroFrac = centred ? toPosition(param, 0) / maxPos : 0;

  const at = (clientX: number) => {
    const r = track.current!.getBoundingClientRect();
    const f = Math.max(0, Math.min(1, (clientX - r.left) / (r.width || 1)));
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

  const fillStyle = centred
    ? {
        left: `${Math.min(frac, zeroFrac) * 100}%`,
        width: `${Math.abs(frac - zeroFrac) * 100}%`,
      }
    : { left: "0%", width: `${frac * 100}%` };

  return (
    <div
      className={`slider ${disabled ? "slider-off" : ""} ${localPos != null ? "slider-active" : ""}`}
      style={color ? ({ "--mod": color } as React.CSSProperties) : undefined}
    >
      <span className="slider-label">{param.label}</span>
      <div
        ref={track}
        className="slider-track"
        role="slider"
        tabIndex={disabled ? -1 : 0}
        aria-label={param.label}
        aria-valuemin={0}
        aria-valuemax={maxPos}
        aria-valuenow={shownPos}
        aria-valuetext={formatValue(param, shownVal)}
        onPointerDown={(e) => {
          if (disabled || (e.button !== 0 && e.pointerType === "mouse")) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          dragging.current = true;
          const p = at(e.clientX);
          setLocalPos(p);
          scheduleSend(p);
        }}
        onPointerMove={(e) => {
          if (!dragging.current) return;
          const p = at(e.clientX);
          setLocalPos(p);
          scheduleSend(p);
        }}
        onPointerUp={() => {
          if (!dragging.current) return;
          dragging.current = false;
          if (pending.current !== null) {
            onChange(fromPosition(param, pending.current));
            pending.current = null;
          }
          setLocalPos(null);
        }}
        onPointerCancel={() => {
          dragging.current = false;
          setLocalPos(null);
        }}
      >
        <div className="slider-rail">
          <div className="slider-fill" style={fillStyle} />
          <div className="slider-thumb" style={{ left: `${frac * 100}%` }} />
        </div>
      </div>
      <span className="slider-value">
        {value == null && localPos == null ? "—" : formatValue(param, shownVal)}
      </span>
    </div>
  );
}
