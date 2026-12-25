/**
 * Open Stomp text protocol parsers (ported from app/src-tauri/src/fw_proto.rs).
 */

export const PRESETS = 100;
export const SCENES = 4;
export const PRESET_NAME_MAX = 23;
export const LINE_MAX = 95;
export const CHAIN_NAMES = ["gate", "drive", "amp", "cab", "eq", "mod", "delay", "rev"] as const;
export const CHAIN_COPIES = [
  "drive2", "drive3", "eq2", "eq3", "mod2", "mod3", "delay2", "delay3", "rev2", "amp2", "cab2",
  "drive4", "drive5", "drive6", "drive7", "drive8", "drive9", "drive10",
] as const;
export const CHAIN_WAH = "wah";
export const CHAIN_SPLIT = "split";
export const CHAIN_MAX = 12;

export function parseStatus(line: string): Record<string, string> | null {
  if (!line.startsWith("t=")) return null;
  const out: Record<string, string> = {};
  for (const tok of line.trim().split(/\s+/)) {
    const idx = tok.indexOf("=");
    if (idx <= 0) continue;
    out[tok.slice(0, idx)] = tok.slice(idx + 1);
  }
  return out;
}

export function isReplyEnd(line: string): boolean {
  return line.startsWith("ok") || line.startsWith("err") || line.startsWith("?");
}

/** Whether `line` ends the reply to `command`. Some replies are one line of their own, with no "ok" (commands.h). */
export function endsReply(command: string, line: string): boolean {
  if (isReplyEnd(line)) return true;
  if (command === "settings") return line.startsWith("settings ");
  if (command === "themes") return parseThemes(line) != null;
  if (command === "loop wave") return line.startsWith("loopwave ");
  if (command.startsWith("chain")) return line.startsWith("chain ");
  if (command === "help") return line.startsWith("params:");
  return false;
}

/** The pedal's message in the status line (`note=<count>:<text>`): why it kept a block off, say. */
export function parseNote(note: string): string {
  return note.slice(note.indexOf(":") + 1).replace(/_/g, " ").trim();
}

export function parseNumbered(lines: string[], count: number): (string | null)[] {
  const out: (string | null)[] = new Array(count).fill(null);
  for (const l of lines) {
    const sp = l.indexOf(" ");
    if (sp <= 0) continue;
    const n = Number.parseInt(l.slice(0, sp), 10);
    if (!Number.isInteger(n) || n < 1 || n > count) continue;
    const name = l.slice(sp + 1).trim();
    out[n - 1] = name === "(empty)" ? null : name;
  }
  return out;
}

export function parseSlots(lines: string[]): (string | null)[] {
  let max = 0;
  for (const l of lines) {
    const sp = l.indexOf(" ");
    if (sp <= 0) continue;
    const n = Number.parseInt(l.slice(0, sp), 10);
    if (Number.isInteger(n) && n >= 1 && n <= 255 && n > max) {
      max = n;
    }
  }
  return parseNumbered(lines, max);
}

export interface ParsedSettings {
  values: Record<string, number>;
  unsaved: string[];
}

export function parseSettings(line: string): ParsedSettings | null {
  if (!line.startsWith("settings ")) return null;
  const rest = line.slice("settings ".length);
  const values: Record<string, number> = {};
  const unsaved: string[] = [];
  let last: string | null = null;
  for (const tok of rest.trim().split(/\s+/)) {
    const idx = tok.indexOf("=");
    if (idx > 0) {
      const k = tok.slice(0, idx);
      const v = Number.parseFloat(tok.slice(idx + 1));
      if (Number.isFinite(v)) values[k] = v;
      last = k;
    } else if (tok === "(not" && last) {
      unsaved.push(last);
      last = null;
    }
  }
  return { values, unsaved };
}

export function parseThemes(line: string): string[] | null {
  const t = line.trimStart();
  if (!t.startsWith("0=")) return null;
  const out: string[] = [];
  for (const part of t.split(",")) {
    const idx = part.indexOf("=");
    if (idx < 0) return null;
    const n = Number.parseInt(part.slice(0, idx).trim(), 10);
    if (n !== out.length) return null;
    out.push(part.slice(idx + 1).trim());
  }
  return out;
}

export function parseLoopWave(line: string): number[] | null {
  if (!line.startsWith("loopwave ")) return null;
  const h = line.slice("loopwave ".length).trim();
  if (!h || h.length % 2 !== 0) return null;
  const out: number[] = [];
  for (let i = 0; i < h.length; i += 2) {
    const v = Number.parseInt(h.slice(i, i + 2), 16);
    if (!Number.isFinite(v)) return null;
    out.push(v);
  }
  return out;
}
