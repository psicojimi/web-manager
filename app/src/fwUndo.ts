// Undo, as the web Manager's: every edit of the sound goes through fwJob (fw.ts), which notes here what each value was
// before it. Another preset or scene forgets the list.

import { chainValues, presetValues, soundPlan, valuesWith, type Step, type Values } from "./soundPlan";

interface Change {
  at: number;
  chain: boolean;
  before: Values;
}
let changes: Change[] = [];
/** One turn of a knob is one change; so is one gesture (a preset of the EQ, a block added). */
const SAME_TURN_MS = 700;
const SAME_TAP_MS = 30;

/** Before an edit: of one value (`key`), or of the chain (null). */
export function noteEdit(fields: Record<string, string>, key: string | null) {
  const now = presetValues(fields);
  const before = key == null ? chainValues(now) : valuesWith(key, now);
  if (!before.size) return false;
  const at = Date.now();
  const last = changes.at(-1);
  const turn = key != null && last != null && !last.chain && last.before.has(key);
  if (last && at - last.at < (turn ? SAME_TURN_MS : SAME_TAP_MS)) {
    last.at = at;
    last.chain ||= key == null;
    before.forEach((v, k) => last.before.has(k) || last.before.set(k, v));
  } else {
    changes = [...changes.slice(-49), { at, chain: key == null, before }];
  }
  return true;
}

/** The steps that take the last change back. */
export function popUndo(fields: Record<string, string>): Step[] {
  const last = changes.pop();
  return last ? soundPlan(presetValues(fields), last.before) : [];
}

export const undoCount = () => changes.length;
export const clearUndo = () => {
  changes = [];
};
