import { useMemo } from "react";
import { response } from "../fw/fwEq";

interface EqCurveProps {
  type: number;
  values: number[];
  maxDb?: number;
}

const W = 600;
const H = 180;
const PAD_X = 36;
const PAD_Y = 18;
const F_MIN = 20;
const F_MAX = 20000;
const FREQ_GRID = [31, 63, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];

function xOf(hz: number): number {
  const f = Math.log(hz / F_MIN) / Math.log(F_MAX / F_MIN);
  return PAD_X + f * (W - PAD_X * 2);
}

function yOf(db: number, maxDb: number): number {
  const c = Math.max(-maxDb, Math.min(maxDb, db));
  return PAD_Y + (1 - (c + maxDb) / (maxDb * 2)) * (H - PAD_Y * 2);
}

const SAMPLE_HZ = Array.from({ length: 120 }, (_, i) =>
  F_MIN * (F_MAX / F_MIN) ** (i / 119)
);

export default function EqCurve({ type, values, maxDb = 18 }: EqCurveProps) {
  const d = useMemo(() => {
    const db = response(type, values, SAMPLE_HZ);
    return db
      .map((val, i) => `${i === 0 ? "M" : "L"} ${xOf(SAMPLE_HZ[i]).toFixed(1)} ${yOf(val, maxDb).toFixed(1)}`)
      .join(" ");
  }, [type, values, maxDb]);

  const fillD = `${d} L ${xOf(F_MAX).toFixed(1)} ${yOf(0, maxDb).toFixed(1)} L ${xOf(F_MIN).toFixed(1)} ${yOf(0, maxDb).toFixed(1)} Z`;

  return (
    <svg
      className="eq-curve"
      viewBox={`0 0 ${W} ${H}`}
      preserveAspectRatio="xMidYMid meet"
      role="img"
      aria-label="EQ frequency response"
    >
      {FREQ_GRID.map((hz) => {
        const x = xOf(hz);
        return (
          <g key={hz}>
            <line x1={x} y1={PAD_Y} x2={x} y2={H - PAD_Y} stroke="var(--line)" strokeWidth="1" strokeDasharray="2 3" />
            <text x={x} y={H - 4} fill="var(--text-3)" fontSize="10" textAnchor="middle">
              {hz >= 1000 ? `${hz / 1000}k` : hz}
            </text>
          </g>
        );
      })}
      {[-maxDb, 0, maxDb].map((db) => (
        <g key={db}>
          <line
            x1={PAD_X}
            y1={yOf(db, maxDb)}
            x2={W - PAD_X}
            y2={yOf(db, maxDb)}
            stroke={db === 0 ? "var(--text-3)" : "var(--line)"}
            strokeWidth={db === 0 ? "1.2" : "1"}
          />
          <text x={PAD_X - 6} y={yOf(db, maxDb) + 3} fill="var(--text-3)" fontSize="10" textAnchor="end">
            {db > 0 ? `+${db}` : db}
          </text>
        </g>
      ))}
      <path d={fillD} fill="color-mix(in srgb, var(--mod-eq) 16%, transparent)" />
      <path d={d} fill="none" stroke="var(--mod-eq)" strokeWidth="2.5" strokeLinejoin="round" />
    </svg>
  );
}
