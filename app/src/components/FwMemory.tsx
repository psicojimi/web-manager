// Custom firmware, build 185: the pedal's memory (`mem`), one type at a time: a bar of what fills it and what is free.

import { useEffect, useState } from "react";
import { fwJob, useFw } from "../fw";

const COLOURS = ["#0a84ff", "#ff9f0a", "#30d158", "#bf5af2"];
const FREE = "rgb(128 128 128 / 0.3)";
const size = (n: number, unit: string) =>
  unit === "n" ? String(n) : n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : n >= 1024 ? `${(n / 1024).toFixed(1)} KB` : `${n} B`;

/** "mem name,unit,total,segment:value;.. name,..", names %XX-coded; a type's last segment is what is free. */
const parse = (line: string) =>
  line.trim().split(" ").slice(1).flatMap((word) => {
    const [name, unit, total, segs] = word.split(",");
    if (segs === undefined) return [];
    const segments = segs.split(";").map((s) => ({ name: decodeURIComponent(s.split(":")[0]), value: Number(s.split(":")[1]) }));
    return [{ name: decodeURIComponent(name), unit, total: Number(total), segments }];
  });

export default function FwMemory() {
  const line = useFw((s) => s.mem);
  const [at, setAt] = useState(0);
  useEffect(() => fwJob({ type: "memory" }), []);
  const types = parse(line ?? "");
  const type = types[at];
  if (!type) return <p className="fw-note">{line === "" ? "This firmware does not report its memory." : "Reading…"}</p>;
  const free = type.segments[type.segments.length - 1];
  const colour = (i: number) => (i === type.segments.length - 1 ? FREE : COLOURS[i % COLOURS.length]);
  return (
    <section className="settings-group">
      <div className="settings-group-head">
        <h3>Memory</h3>
        <p>
          {size(type.total - free.value, type.unit)} of {size(type.total, type.unit)} used
        </p>
      </div>
      <select aria-label="Memory type" value={at} onChange={(e) => setAt(Number(e.target.value))}>
        {types.map((t, i) => (
          <option key={t.name} value={i}>
            {t.name}
          </option>
        ))}
      </select>
      <div style={{ display: "flex", gap: 2, height: 22, borderRadius: 6, overflow: "hidden", background: FREE, margin: "12px 0" }} aria-hidden="true">
        {type.segments.slice(0, -1).map((s, i) => (
          <span key={s.name} style={{ width: `${(100 * s.value) / (type.total || 1)}%`, background: colour(i) }} />
        ))}
      </div>
      {type.segments.map((s, i) => (
        <div key={s.name} style={{ display: "flex", alignItems: "center", gap: 8, padding: "6px 0" }}>
          <span style={{ width: 12, height: 12, borderRadius: 3, background: colour(i) }} />
          {s.name}
          <b style={{ marginLeft: "auto" }}>{size(s.value, type.unit)}</b>
        </div>
      ))}
    </section>
  );
}
