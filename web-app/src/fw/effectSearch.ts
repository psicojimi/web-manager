// Finding an effect by name, cloned pedal or style: every word typed must appear in the effect's name, its search
// words (`fxinfo tags=`), description or author, or in the block's name. Accents, case and punctuation don't count
// ("ts808" finds "TS-808"). Effects without search words (older firmware or SDK) are still found by the rest.

const plain = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
const tight = (s: string) => s.replace(/[^a-z0-9]+/g, "");

export interface Searchable {
  label: string;
  /** Tags, description, author, the block's name. */
  words?: (string | undefined)[];
}

/** The items the query finds, those found by name first; all of them for an empty query. */
export function searchEffects<T extends Searchable>(items: T[], query: string): T[] {
  const terms = plain(query).split(/\s+/).map(tight).filter(Boolean);
  if (!terms.length) return items;
  const has = (texts: (string | undefined)[], t: string) => texts.some((x) => x && tight(plain(x)).includes(t));
  const found = items.filter((i) => terms.every((t) => has([i.label, ...(i.words ?? [])], t)));
  const byName = (i: T) => (terms.every((t) => has([i.label], t)) ? 0 : 1);
  return found.sort((a, b) => byName(a) - byName(b));
}
