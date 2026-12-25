import { useEffect, useMemo, useRef, useState } from "react";
import { response } from "../fw/fwEq";
import { fromPosition, toPosition, type FwParam } from "../fw/fwParams";

const PAD_L = 30;
const PAD_R = 14;
const PAD_T = 14;
const PAD_B = 22;
const F_MIN = 20;
const F_MAX = 20000;
const MAX_DB = 18;
const LOG_SPAN = Math.log(F_MAX / F_MIN);
const SAMPLE_HZ = Array.from({ length: 140 }, (_, i) => F_MIN * (F_MAX / F_MIN) ** (i / 139));

/** The Parametric EQ's bands, as places in its list of controls (fwParams parametric()). */
export const EQ_BANDS: { name: string; at: number[]; hz?: number; db?: number }[] = [
  { name: "Low cut", at: [0], hz: 0 },
  { name: "Bass", at: [1, 2], db: 1, hz: 2 },
  { name: "Low mid", at: [3, 4, 5], db: 3, hz: 4 },
  { name: "Mid", at: [6, 7, 8], db: 6, hz: 7 },
  { name: "High mid", at: [9, 10, 11], db: 9, hz: 10 },
  { name: "Treble", at: [12, 13], db: 12, hz: 13 },
  { name: "High cut", at: [14], hz: 14 },
  { name: "Level", at: [15] },
];

interface EqCurveProps {
  type: number;
  params: FwParam[];
  values: number[];
  band: number;
  onBand: (i: number) => void;
  onSet: (param: FwParam, value: number) => void;
}

const snap = (p: FwParam, v: number) =>
  fromPosition(p, Math.round(toPosition(p, Math.max(p.lo, Math.min(p.hi, v)))));

export default function EqCurve({ type, params, values, band, onBand, onSet }: EqCurveProps) {
  const svg = useRef<SVGSVGElement>(null);
  const [{ w, h }, setSize] = useState({ w: 600, h: 220 });
  const [drag, setDrag] = useState<number | null>(null);

  useEffect(() => {
    const ob = new ResizeObserver(([{ contentRect: r }]) => setSize({ w: Math.max(200, Math.round(r.width)), h: Math.max(60, Math.round(r.height)) }));
    ob.observe(svg.current!);
    return () => ob.disconnect();
  }, []);

  const xOf = (hz: number) => PAD_L + (Math.log(hz / F_MIN) / LOG_SPAN) * (w - PAD_L - PAD_R);
  const yOf = (db: number) =>
    PAD_T + (1 - (Math.max(-MAX_DB, Math.min(MAX_DB, db)) + MAX_DB) / (MAX_DB * 2)) * (h - PAD_T - PAD_B);

  const key = values.join();
  const d = useMemo(
    () =>
      response(type, values, SAMPLE_HZ)
        .map((v, i) => `${i ? "L" : "M"}${xOf(SAMPLE_HZ[i]).toFixed(1)} ${yOf(v).toFixed(1)}`)
        .join(""),
    [type, key, w, h]
  );
  const grid = w < 500 ? [50, 200, 1000, 5000] : [31, 63, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];

  const moveTo = (i: number, e: React.PointerEvent) => {
    const r = svg.current!.getBoundingClientRect();
    const b = EQ_BANDS[i];
    const hz = F_MIN * Math.exp(((e.clientX - r.left - PAD_L) / (w - PAD_L - PAD_R)) * LOG_SPAN);
    const db = (1 - (e.clientY - r.top - PAD_T) / (h - PAD_T - PAD_B)) * MAX_DB * 2 - MAX_DB;
    for (const [at, v] of [[b.hz, hz], [b.db, db]] as const) {
      if (at == null) continue;
      const next = snap(params[at], v);
      if (next !== values[at]) onSet(params[at], next);
    }
  };

  return (
    <svg ref={svg} className="eq-curve" role="group" aria-label="EQ frequency response">
      {grid.map((hz) => (
        <g key={hz}>
          <line x1={xOf(hz)} y1={PAD_T} x2={xOf(hz)} y2={h - PAD_B} className="eq-grid-line" />
          <text x={xOf(hz)} y={h - 7} textAnchor="middle">
            {hz >= 1000 ? `${hz / 1000}k` : hz}
          </text>
        </g>
      ))}
      {[-12, 0, 12].map((db) => (
        <g key={db}>
          <line x1={PAD_L} y1={yOf(db)} x2={w - PAD_R} y2={yOf(db)} className={db ? "eq-grid-line" : "eq-zero-line"} />
          <text x={PAD_L - 6} y={yOf(db) + 4} textAnchor="end">
            {db > 0 ? `+${db}` : db}
          </text>
        </g>
      ))}
      <path d={`${d}L${xOf(F_MAX)} ${yOf(0)}L${xOf(F_MIN)} ${yOf(0)}Z`} className="eq-area" />
      <path d={d} className="eq-line" />
      {type === 0 &&
        EQ_BANDS.map((b, i) =>
          b.hz == null ? null : (
            <g
              key={b.name}
              className={`eq-handle ${band === i ? "eq-handle-on" : ""}`}
              transform={`translate(${xOf(values[b.hz])} ${yOf(b.db == null ? 0 : values[b.db])})`}
              onPointerDown={(e) => {
                e.currentTarget.setPointerCapture(e.pointerId);
                onBand(i);
                setDrag(i);
              }}
              onPointerMove={(e) => drag === i && moveTo(i, e)}
              onPointerUp={() => setDrag(null)}
              onPointerCancel={() => setDrag(null)}
            >
              <title>{b.name}</title>
              <circle r={20} className="eq-handle-hit" />
              <circle r={band === i ? 8 : 6} className="eq-handle-dot" />
            </g>
          )
        )}
    </svg>
  );
}
