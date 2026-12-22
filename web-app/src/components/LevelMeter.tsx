import { meterFrac, meterText, meterZone, usePeakHold } from "../fw/fwLevels";

export function LevelMeter({
  db,
  horizontal = false,
  label,
}: {
  db: number | null;
  horizontal?: boolean;
  label?: string;
}) {
  const peak = usePeakHold(db);
  const f = db == null ? 0 : meterFrac(db);
  const cut = `${((1 - f) * 100).toFixed(1)}%`;
  return (
    <div
      className={`lvl-wrap ${horizontal ? "lvl-wrap-h" : "lvl-wrap-v"}`}
      title={label ? `${label}: ${meterText(db)}` : meterText(db)}
    >
      <span className={`lvl ${horizontal ? "lvl-h" : "lvl-v"}`}>
        <span
          className="lvl-fill"
          style={{
            clipPath: horizontal
              ? `inset(0 ${cut} 0 0)`
              : `inset(${cut} 0 0 0)`,
          }}
        />
        {peak != null && peak > -48 && (
          <span
            className={`lvl-peak lvl-${meterZone(peak)}`}
            style={
              horizontal
                ? { left: `${meterFrac(peak) * 100}%` }
                : { bottom: `${meterFrac(peak) * 100}%` }
            }
          />
        )}
      </span>
    </div>
  );
}
