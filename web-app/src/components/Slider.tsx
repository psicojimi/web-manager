import { useRef, useState } from "react";

interface SliderProps {
  label: string;
  value: number;
  min?: number;
  max?: number;
  centred?: boolean;
  format?: (v: number) => string;
  onChange: (value: number) => void;
}

export default function Slider({
  label,
  value,
  min = 0,
  max = 100,
  centred = false,
  format = (v) => String(Math.round(v)),
  onChange,
}: SliderProps) {
  const [local, setLocal] = useState<number | null>(null);
  const track = useRef<HTMLDivElement>(null);
  const dragging = useRef(false);
  const raf = useRef<number | null>(null);
  const pending = useRef<number | null>(null);

  const shown = Math.max(min, Math.min(max, local ?? value));
  const frac = (shown - min) / (max - min || 1);

  const at = (clientX: number) => {
    const r = track.current!.getBoundingClientRect();
    const f = Math.max(0, Math.min(1, (clientX - r.left) / (r.width || 1)));
    return min + f * (max - min);
  };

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

  const fillStyle = centred
    ? { left: `${Math.min(frac, 0.5) * 100}%`, width: `${Math.abs(frac - 0.5) * 100}%` }
    : { left: "0%", width: `${frac * 100}%` };

  return (
    <div className="slider">
      <span className="slider-label">{label}</span>
      <div
        ref={track}
        className="slider-track"
        role="slider"
        tabIndex={0}
        aria-label={label}
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuenow={Math.round(shown)}
        onPointerDown={(e) => {
          if (e.button !== 0 && e.pointerType === "mouse") return;
          e.currentTarget.setPointerCapture(e.pointerId);
          dragging.current = true;
          const v = at(e.clientX);
          setLocal(v);
          scheduleSend(v);
        }}
        onPointerMove={(e) => {
          if (!dragging.current) return;
          const v = at(e.clientX);
          setLocal(v);
          scheduleSend(v);
        }}
        onPointerUp={() => {
          if (!dragging.current) return;
          dragging.current = false;
          if (pending.current !== null) {
            onChange(pending.current);
            pending.current = null;
          }
          setLocal(null);
        }}
        onPointerCancel={() => {
          dragging.current = false;
          setLocal(null);
        }}
      >
        <div className="slider-rail">
          <div className="slider-fill" style={fillStyle} />
          <div className="slider-thumb" style={{ left: `${frac * 100}%` }} />
        </div>
      </div>
      <span className="slider-value">{format(shown)}</span>
    </div>
  );
}
