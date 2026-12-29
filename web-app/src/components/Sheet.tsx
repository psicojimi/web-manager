import { XIcon } from "@phosphor-icons/react";
import { useEffect, useRef, type ReactNode } from "react";

/** A modal: a centred card on a computer, a sheet from the bottom edge on a phone. */
export default function Sheet({ title, onClose, children, center }: { title: string; onClose: () => void; children: ReactNode; /** In the middle, what is behind blurred, clear of the keyboard. */ center?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current!;
    if (!d.open) d.showModal();
    return () => d.close();
  }, []);
  // (a keyboard over the page doesn't shrink it: the part still seen is measured, and the card centred in that)
  useEffect(() => {
    const d = ref.current!;
    const seen = window.visualViewport;
    if (!center || !seen) return;
    const fit = () => d.style.setProperty("--seen", `${seen.height}px`);
    fit();
    seen.addEventListener("resize", fit);
    return () => seen.removeEventListener("resize", fit);
  }, [center]);
  return (
    <dialog
      ref={ref}
      className={center ? "sheet sheet-center" : "sheet"}
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="sheet-body">
        <header className="sheet-head">
          <h2>{title}</h2>
          <button className="icon-btn" aria-label="Close" onClick={onClose}>
            <XIcon size={18} />
          </button>
        </header>
        {children}
      </div>
    </dialog>
  );
}

/** Asks before something that can't be undone. */
export function ConfirmSheet({
  title,
  text,
  yes,
  onYes,
  onClose,
}: {
  title: string;
  text: string;
  yes: string;
  onYes: () => void;
  onClose: () => void;
}) {
  return (
    <Sheet title={title} onClose={onClose}>
      <p className="sheet-text">{text}</p>
      <div className="sheet-actions">
        <button className="btn" onClick={onClose}>
          Cancel
        </button>
        <button
          className="btn btn-danger"
          onClick={() => {
            onYes();
            onClose();
          }}
        >
          {yes}
        </button>
      </div>
    </Sheet>
  );
}
