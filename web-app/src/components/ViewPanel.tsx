// Build 202: an installed effect's view, drawn and dragged: an EQ's curve with its points, or a microphone in front
// of a speaker. The knobs stay below as always.
import { useRef, useState } from "react";
import { bandDb, bandHz, viewResponse, type FxView } from "../fw/fwView";
import { fromPosition, toPosition, type FwParam } from "../fw/fwParams";
import "./ViewPanel.css";

interface Props {
  view: FxView;
  /** The module's knobs, in its order, and their values (null: not known). */
  params: FwParam[];
  values: (number | null)[];
  disabled?: boolean;
  onSet: (key: string, value: number) => void;
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const snap = (p: FwParam, v: number) => fromPosition(p, Math.round(toPosition(p, clamp(v, p.lo, p.hi))));

/** Pointer drags in an SVG, in its own units. */
function useDrag(disabled: boolean | undefined) {
  const at = useRef<((x: number, y: number) => void) | null>(null);
  const move = (e: React.PointerEvent<SVGElement>) => {
    const svg = e.currentTarget.closest("svg")!;
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(svg.getScreenCTM()!.inverse());
    at.current?.(p.x, p.y);
  };
  return (to: (x: number, y: number) => void, jump = false) => ({
    onPointerDown: (e: React.PointerEvent<SVGElement>) => {
      if (disabled) return;
      e.stopPropagation();
      e.currentTarget.setPointerCapture(e.pointerId);
      at.current = to;
      if (jump) move(e);
    },
    onPointerMove: (e: React.PointerEvent<SVGElement>) => e.currentTarget.hasPointerCapture(e.pointerId) && move(e),
  });
}

export default function ViewPanel({ view, params, values, disabled, onSet }: Props) {
  const v = params.map((p, i) => values[i] ?? p.def ?? p.lo);
  const set = (i: number | null, value: number) => {
    if (i == null || !params[i]) return;
    const next = snap(params[i], value);
    if (next !== v[i]) onSet(params[i].key, next);
  };
  return view.type === "eq" ? <Curve view={view} v={v} set={set} disabled={disabled} /> : <Mic view={view} params={params} v={v} set={set} disabled={disabled} />;
}

type SetKnob = (i: number | null, value: number) => void;

function Curve({ view, v, set, disabled }: { view: Extract<FxView, { type: "eq" }>; v: number[]; set: SetKnob; disabled?: boolean }) {
  const drag = useDrag(disabled);
  const [sel, setSel] = useState(0);
  const W = 360;
  const H = 210;
  const X = (hz: number) => 8 + (Math.log(hz / 20) / Math.log(1000)) * (W - 16);
  const Y = (db: number) => H / 2 - (clamp(db, -18, 18) / 18) * (H / 2 - 16);
  const hz = Array.from({ length: 140 }, (_, i) => 20 * 1000 ** (i / 139));
  const d = viewResponse(view, v, hz)
    .map((db, i) => `${i ? "L" : "M"}${X(hz[i]).toFixed(1)} ${Y(db).toFixed(1)}`)
    .join("");
  return (
    <svg className="view-panel view-curve" viewBox={`0 0 ${W} ${H}`} role="group" aria-label="EQ frequency response">
      {[50, 200, 1000, 5000].map((f) => (
        <g key={f}>
          <line className="view-grid" x1={X(f)} y1={0} x2={X(f)} y2={H} />
          <text x={X(f) + 3} y={H - 5}>{f < 1000 ? f : `${f / 1000}k`}</text>
        </g>
      ))}
      {[-12, 0, 12].map((db) => (
        <line key={db} className={db ? "view-grid" : "view-zero"} x1={0} y1={Y(db)} x2={W} y2={Y(db)} />
      ))}
      <path className="view-area" d={`${d}L${X(20000)} ${Y(0)}L${X(20)} ${Y(0)}Z`} />
      <path className="view-line" d={d} />
      {view.bands.map((b, i) => {
        if (b.f == null && b.g == null) return null;
        const move = (x: number, y: number) => {
          if (b.f != null) set(b.f, (20 * 1000 ** ((x - 8) / (W - 16))) / b.fMul);
          if (b.g != null && b.gMul) set(b.g, (((H / 2 - y) / (H / 2 - 16)) * 18 - b.gAdd) / b.gMul);
        };
        const h = drag(move);
        return (
          <g
            key={i}
            className={`view-handle ${sel === i ? "view-on" : ""}`}
            transform={`translate(${X(bandHz(b, v))} ${Y(b.kind > 2 ? 0 : bandDb(b, v))})`}
            {...h}
            onPointerDown={(e) => {
              setSel(i);
              h.onPointerDown(e);
            }}
          >
            <circle className="view-hit" r={18} />
            <circle className="view-dot" r={sel === i ? 8 : 6} />
          </g>
        );
      })}
    </svg>
  );
}

function Mic({ view, params, v, set, disabled }: { view: Extract<FxView, { type: "mic" }>; params: FwParam[]; v: number[]; set: SetKnob; disabled?: boolean }) {
  const drag = useDrag(disabled);
  // a knob as -1..1 (right, up, farther) and back
  const get = (i: number | null, bit: number) => {
    const p = i == null ? undefined : params[i];
    if (i == null || !p) return 0;
    return (((v[i] - p.lo) / (p.hi - p.lo)) * 2 - 1) * (view.flip & bit ? -1 : 1);
  };
  const put = (i: number | null, bit: number, n: number) => {
    const p = i == null ? undefined : params[i];
    if (p) set(i, p.lo + ((clamp(n, -1, 1) * (view.flip & bit ? -1 : 1) + 1) / 2) * (p.hi - p.lo));
  };
  const x = get(view.x, 1);
  const y = get(view.y, 2);
  const z = get(view.z, 4);
  const tilt = view.tilt == null ? 0 : v[view.tilt];
  const r = Math.hypot(x, y);
  const zone = r < 0.2 ? "Centre" : r < 0.5 ? "Cap edge" : r < 0.8 ? "Cone" : "Edge";
  const mx = 100 + x * 72;
  const my = 100 - y * 72;
  const tip = 178 - ((z + 1) / 2) * 104; // farther: to the left
  const rad = (tilt * Math.PI) / 180;
  return (
    <div className="view-mic">
      <svg className="view-panel" viewBox="0 0 200 200" role="group" aria-label="Microphone position, from the front" {...drag((px, py) => (put(view.x, 1, (px - 100) / 72), put(view.y, 2, (100 - py) / 72)), true)}>
        {[94, 86, 80, 70, 54].map((c, i) => (
          <circle key={c} className={`view-ring-${i}`} cx={100} cy={100} r={c} />
        ))}
        <circle className="view-dome" cx={100} cy={100} r={28} />
        <line className="view-cross" x1={14} y1={my} x2={186} y2={my} />
        <line className="view-cross" x1={mx} y1={14} x2={mx} y2={186} />
        <circle className="view-halo" cx={mx} cy={my} r={20} />
        <circle className="view-mark" cx={mx} cy={my} r={10} />
        <circle className="view-hole" cx={mx} cy={my} r={5} />
        <text x={8} y={16}>FRONT</text>
        <text className="view-zone" x={192} y={16} textAnchor="end">{zone}</text>
      </svg>
      <svg className="view-panel" viewBox="0 0 240 200" role="group" aria-label="Microphone distance and tilt, from the side" {...drag((px) => put(view.z, 4, ((178 - px) / 104) * 2 - 1), true)}>
        <path className="view-cone" d="M188 36 L222 82 V118 L188 164" />
        <rect className="view-dome" x={221} y={80} width={14} height={40} rx={4} />
        <line className="view-grid view-axis" x1={8} y1={100} x2={186} y2={100} />
        <g transform={`translate(${tip} 100) rotate(${-tilt})`}>
          <rect className="view-body" x={-62} y={-7} width={46} height={14} rx={7} />
          <rect className="view-mark" x={-22} y={-12} width={22} height={24} rx={8} />
        </g>
        {view.tilt != null && (
          <g
            className="view-handle"
            {...drag((px, py) => set(view.tilt, (Math.atan2(py - 100, Math.max(1, tip - px)) * 180) / Math.PI))}
          >
            <circle className="view-knob" cx={tip - 62 * Math.cos(rad)} cy={100 + 62 * Math.sin(rad)} r={9} />
          </g>
        )}
        <line className="view-rule" x1={tip} y1={182} x2={188} y2={182} />
        <text x={8} y={16}>SIDE · {Math.round(tilt)}°</text>
        <text x={8} y={196}>Far</text>
        <text x={232} y={196} textAnchor="end">Near</text>
      </svg>
    </div>
  );
}
