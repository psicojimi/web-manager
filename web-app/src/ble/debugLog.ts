import { savedOnMac } from "../desktop/save";
/**
 * Ring-buffered diagnostic logger for BLE-MIDI debugging on real hardware
 * (desktop browsers and iOS/iPadOS MIDIWeb Browser).
 */

export interface LogEntry {
  at: string;
  relMs: number;
  tag: string;
  msg: string;
}

const MAX_ENTRIES = 1000;
const startedAt = Date.now();
const entries: LogEntry[] = [];

export function logDebug(tag: string, msg: string): void {
  const now = Date.now();
  entries.push({
    at: new Date(now).toISOString(),
    relMs: now - startedAt,
    tag,
    msg,
  });
  if (entries.length > MAX_ENTRIES) {
    entries.splice(0, entries.length - MAX_ENTRIES);
  }
}

export function hexBytes(data: ArrayLike<number>, maxBytes = 64): string {
  const len = Math.min(data.length, maxBytes);
  const parts: string[] = [];
  for (let i = 0; i < len; i++) {
    parts.push((data[i] & 0xff).toString(16).toUpperCase().padStart(2, "0"));
  }
  const suffix = data.length > maxBytes ? ` ...(+${data.length - maxBytes}B)` : "";
  return parts.join(" ") + suffix;
}

export function clearDebugLog(): void {
  entries.length = 0;
  logDebug("SYS", "Debug log cleared");
}

export function getDebugLogText(): string {
  const header = [
    "=== Open Stomp Web Manager BLE-MIDI Debug Log ===",
    `Generated: ${new Date().toISOString()}`,
    `UserAgent: ${typeof navigator !== "undefined" ? navigator.userAgent : "n/a"}`,
    `URL: ${typeof location !== "undefined" ? location.href : "n/a"}`,
    `WebMIDI: ${typeof navigator !== "undefined" && typeof navigator.requestMIDIAccess === "function"}`,
    `WebBluetooth: ${typeof navigator !== "undefined" && typeof (navigator as any).bluetooth?.requestDevice === "function"}`,
    `Entries: ${entries.length}`,
    "=================================================",
    "",
  ];
  const lines = entries.map(
    (e) => `[${e.at}] (+${e.relMs}ms) [${e.tag}] ${e.msg}`
  );
  return header.concat(lines).join("\n") + "\n";
}

export function downloadDebugLog(): void {
  const text = getDebugLogText();
  const blob = new Blob([text], { type: "text/plain;charset=utf-8" });
  const ts = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
  if (savedOnMac(`open-stomp-ble-log-${ts}.txt`, blob)) return;
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `open-stomp-ble-log-${ts}.txt`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function copyDebugLog(): Promise<boolean> {
  const text = getDebugLogText();
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}
