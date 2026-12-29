import { useEffect, useRef, useState, type ReactNode } from "react";
import { searchEffects } from "../fw/effectSearch";
import Sheet from "./Sheet";

export interface EffectOption {
  label: string;
  /** Where it goes, in the search of every block. */
  note?: string;
  about?: string;
  words: (string | undefined)[];
  current?: boolean;
  /** Can't be picked: `note` says why. */
  disabled?: boolean;
  /** Its pedal: the results are then a grid of them. */
  pedal?: ReactNode;
  pick: () => void;
}

/** Find an effect by name, cloned pedal or style (in a card in the middle, clear of the keyboard). */
export default function EffectSearch({ options, onClose, list }: { options: EffectOption[]; onClose: () => void; /** A list to choose from, by this title: no keyboard until the field is touched. */ list?: string }) {
  const [query, setQuery] = useState("");
  const found = searchEffects(options, query);
  const results = useRef<HTMLDivElement>(null);
  // the one in use is in view when the list opens, and only then: the pedal's news draws this again several times a
  // second, and the list is the finger's
  useEffect(() => {
    if (list) requestAnimationFrame(() => results.current?.querySelector("[aria-current]")?.scrollIntoView({ block: "nearest" }));
  }, []);
  const pick = (o: EffectOption) => {
    if (o.disabled) return;
    if (!o.current) o.pick();
    onClose();
  };
  return (
    <Sheet title={list ?? "Search effects"} onClose={onClose} center>
      <input
        ref={(el) => {
          if (!list) el?.setAttribute("autofocus", "");
        }}
        className="input"
        type="search"
        aria-label="Search effects"
        placeholder="Name, pedal or style…"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => e.key === "Enter" && query.trim() && found[0] && pick(found.find((o) => !o.disabled) ?? found[0])}
      />
      <div ref={results} className={`menu effect-results ${found.some((o) => o.pedal) ? "effect-grid" : ""}`}>
        {found.map((o, i) => (
          <button key={`${o.label}|${i}`} aria-current={o.current || undefined} disabled={o.disabled} onClick={() => pick(o)}>
            {o.pedal}
            <span>{o.label}</span>
            {(o.note || o.about) && <small>{[o.note, o.about].filter(Boolean).join(" · ")}</small>}
          </button>
        ))}
        {found.length === 0 && <p className="sheet-text">No effect found</p>}
      </div>
    </Sheet>
  );
}
