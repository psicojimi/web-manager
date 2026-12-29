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
  /** Its block, to filter by. */
  group?: { label: string; module: string };
  /** Its pedal: the results are then a grid of them. */
  pedal?: ReactNode;
  pick: () => void;
}

/** Find an effect by name, cloned pedal or style (in a card in the middle, clear of the keyboard). */
export default function EffectSearch({ options, onClose, list, title = "Search effects", notice }: { options: EffectOption[]; onClose: () => void; title?: string; /** Said above the results. */ notice?: string; /** A list to choose from, by this title: no keyboard until the field is touched. */ list?: string }) {
  const [query, setQuery] = useState("");
  const [only, setOnly] = useState<string | null>(null);
  const hits = searchEffects(options, query);
  const groups = [...new Map(options.flatMap((o) => (o.group ? [[o.group.label, o.group.module] as const] : []))).entries()];
  const found = only ? hits.filter((o) => o.group?.label === only) : hits;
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
    <Sheet title={list ?? title} onClose={onClose} center>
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
      {groups.length > 1 && (
        <div className="fx-filters" role="radiogroup" aria-label="Block type">
          <button role="radio" aria-checked={!only} onClick={() => setOnly(null)}>
            All
          </button>
          {groups.map(([label, module]) => (
            <button key={label} role="radio" aria-checked={only === label} data-module={module} onClick={() => setOnly(only === label ? null : label)}>
              <i aria-hidden="true" />
              {label}
            </button>
          ))}
        </div>
      )}
      {notice && <p className="sheet-text fx-notice">{notice}</p>}
      <div ref={results} className={`menu effect-results ${found.some((o) => o.pedal) ? "effect-grid" : ""}`}>
        {found.map((o, i) => (
          <button key={`${o.label}|${i}`} data-module={o.group?.module} aria-current={o.current || undefined} disabled={o.disabled} onClick={() => pick(o)}>
            {o.pedal && <span className="fx-art">{o.pedal}</span>}
            <span>{o.label}</span>
            {(o.note || o.about) && <small>{[o.note, o.about].filter(Boolean).join(" · ")}</small>}
          </button>
        ))}
        {found.length === 0 && <p className="sheet-text">No effect found</p>}
      </div>
    </Sheet>
  );
}
