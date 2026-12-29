/** The Mac: a transfer under way shows on every page, and how it ended. */
import { useEffect, useState } from "react";
import { cancelJob, job, usePedal } from "../desktop/library";

export function TransferBar() {
  const p = usePedal();
  const [shown, setShown] = useState(false);
  const busy = p.busy != null;
  // (not for what is over in a moment)
  useEffect(() => {
    if (!busy) return;
    const t = setTimeout(() => setShown(true), 700);
    return () => clearTimeout(t);
  }, [busy]);
  const done = shown && !busy;
  const failed = !!p.message?.error;
  useEffect(() => {
    if (!done || failed) return;
    const t = setTimeout(() => setShown(false), 6000);
    return () => clearTimeout(t);
  }, [done, failed]);
  if (!shown || (!busy && !p.message)) return null;
  return (
    <div className="lib-activity transfer-bar" role="status">
      <span className={!busy && failed ? "lib-error" : ""}>{busy ? `${p.busy}…` : p.message?.text}</span>
      {busy && p.progress && <progress value={p.progress[0]} max={p.progress[1] || 1} />}
      {busy && p.cancellable && (
        <button className="btn" onClick={() => void cancelJob()}>
          Stop
        </button>
      )}
      {!busy && (
        <button className="btn btn-quiet" onClick={() => (setShown(false), void job({ type: "clearMessage" }))}>
          Dismiss
        </button>
      )}
    </div>
  );
}
