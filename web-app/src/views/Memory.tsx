import Picker from "../components/Picker";
import { useEffect, useState } from "react";
import { readMemory, useFwStore, type MemoryType } from "../store/fwStore";

const size = (n: number, unit: string) =>
  unit === "n" ? String(n) : n >= 1024 * 1024 ? `${(n / 1048576).toFixed(1)} MB` : n >= 1024 ? `${(n / 1024).toFixed(1)} KB` : `${n} B`;

/** The pedal's memory (`mem`), one type at a time: a bar of what fills it and what is free. */
export function MemoryPage() {
  const connected = useFwStore((s) => s.connected);
  const [types, setTypes] = useState<MemoryType[]>([]);
  const [at, setAt] = useState(0);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!connected) return;
    let live = true;
    readMemory().then(
      (t) => live && (setTypes(t), setFailed(!t.length)),
      () => live && setFailed(true)
    );
    return () => {
      live = false;
    };
  }, [connected]);

  const type = types[at];
  if (!type) return <p className="empty">{!connected ? "Connect the pedal to see its memory." : failed ? "This firmware does not report its memory." : "Reading…"}</p>;
  const free = type.segments[type.segments.length - 1];
  const colour = (i: number) => (i === type.segments.length - 1 ? "var(--mem-free)" : `var(--mem-${i % 4})`);

  return (
    <div className="settings-page memory">
      <Picker label="Memory type" value={at} options={types.map((t, i) => ({ value: i, label: t.name }))} onPick={(v) => setAt(Number(v))} />
      <p>
        {size(type.total - free.value, type.unit)} of {size(type.total, type.unit)} used
      </p>
      <div className="mem-bar" aria-hidden="true">
        {type.segments.slice(0, -1).map((s, i) => (
          <span key={s.name} style={{ width: `${(100 * s.value) / (type.total || 1)}%`, background: colour(i) }} />
        ))}
      </div>
      <ul className="mem-legend">
        {type.segments.map((s, i) => (
          <li key={s.name}>
            <span style={{ background: colour(i) }} />
            {s.name}
            <b>{size(s.value, type.unit)}</b>
          </li>
        ))}
      </ul>
    </div>
  );
}
