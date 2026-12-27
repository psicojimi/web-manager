import { useState } from "react";
import { searchEffects } from "../fw/effectSearch";
import Sheet from "./Sheet";

export interface EffectOption {
  label: string;
  /** Where it goes, in the search of every block. */
  note?: string;
  about?: string;
  words: (string | undefined)[];
  current?: boolean;
  pick: () => void;
}

/** Find an effect by name, cloned pedal or style (at the top of a phone, clear of the keyboard). */
export default function EffectSearch({ options, onClose }: { options: EffectOption[]; onClose: () => void }) {
  const [query, setQuery] = useState("");
  const found = searchEffects(options, query);
  const pick = (o: EffectOption) => {
    if (!o.current) o.pick();
    onClose();
  };
  return (
    <Sheet title="Search effects" onClose={onClose} top>
      <input
        ref={(el) => el?.setAttribute("autofocus", "")}
        className="input"
        type="search"
        aria-label="Search effects"
        placeholder="Name, pedal or style…"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => e.key === "Enter" && query.trim() && found[0] && pick(found[0])}
      />
      <div className="menu effect-results">
        {found.map((o) => (
          <button key={`${o.label}|${o.note}`} aria-current={o.current || undefined} onClick={() => pick(o)}>
            <span>{o.label}</span>
            {(o.note || o.about) && <small>{[o.note, o.about].filter(Boolean).join(" · ")}</small>}
          </button>
        ))}
        {found.length === 0 && <p className="sheet-text">No effect found</p>}
      </div>
    </Sheet>
  );
}
