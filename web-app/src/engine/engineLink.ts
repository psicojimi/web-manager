/**
 * In the single iPhone and iPad app (ios-app-motor/) the pedal belongs to the Rust engine (app/src-tauri), not to the
 * page. This takes the place of OpenStompLink: commands go through the engine, and what it reads on connecting and in
 * the status line comes to the page from it. Anywhere else (the browser, the current app) none of this is used.
 */
import { logDebug } from "../ble/debugLog";
import type { LinkCallbacks, LinkStatus } from "../ble/link";
import { tauriHost } from "../desktop/tauri";

type Post = { postMessage(message: string): void };
const host: Post | undefined =
  typeof window === "undefined"
    ? undefined
    : // (the Mac's app is Tauri's, which has its own way to the engine: desktop/tauri.ts)
      (tauriHost() ?? (window as { webkit?: { messageHandlers?: { engine?: Post } } }).webkit?.messageHandlers?.engine);
export const inEngine = host != null;
// (what is drawn differently in the single app: styles/global.css)
if (inEngine) (globalThis as { document?: Document }).document?.documentElement?.classList.add("engine");

/** What is pressed while the pedal is being found again is not kept for later: a preset would change by itself. */
export const AWAY = "Reconnecting to the pedal: that wasn't sent";

/** The engine's state (fw.rs FwState): only what the page takes from it. */
export interface EngineState {
  modules?: unknown[] | null;
  connected: boolean;
  port: string | null;
  readTimes?: string | null;
  version: string | null;
  /** How the engine reached the pedal (the Mac has a choice). */
  transport?: "usb" | "bluetooth" | null;
  presets: (string | null)[];
  folders: { name: string; places: (number | null)[] }[];
  namSlots: (string | null)[];
  irSlots: (string | null)[];
  settings: Record<string, number>;
  unsaved: string[];
  themes: string[];
  /** The engine's last news or complaint. */
  message?: { text: string; error: boolean } | null;
}

export interface EngineCallbacks extends LinkCallbacks {
  onStatus: (fields: Record<string, string>) => void;
  /** Only the lists the engine has read and that changed since it last said. */
  onLists: (lists: Partial<EngineState>) => void;
  /** The engine's list of effects changed (one installed or deleted): the page's own is behind. */
  onModules?: () => void;
  /** Why the pedal can't be reached (null: it has been since). */
  onProblem: (text: string | null) => void;
}

const LISTS = ["transport", "version", "presets", "folders", "namSlots", "irSlots", "settings", "unsaved", "themes"] as const;

const calls = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
let lastCall = 0;

function invoke(cmd: string, args: Record<string, unknown> = {}): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const id = ++lastCall;
    calls.set(id, { resolve, reject });
    host!.postMessage(JSON.stringify({ id, cmd, args }));
  });
}

const decode = (body: string) => new TextDecoder().decode(Uint8Array.from(atob(body), (c) => c.charCodeAt(0)));

/** A little over the wait of the app's Bluetooth (Hub.attach). */
const CONNECT_WAIT_MS = 13000;

/** The same setting goes to the pedal at most this often. */
const KEY_GAP_MS = 60;
const METERS_BUILD = 211;
const METERS_OFF_MS = 1000;

interface Command {
  line: string;
  /** base64, for a command with bytes */
  data?: string;
  key?: string;
  background: boolean;
  matchEnd?: (line: string) => boolean;
  resolve: (lines: string[]) => void;
  reject: (e: Error) => void;
}

/** `chain a,b,c`: the whole order (not `chain free`, `fixed`, `clear` or `new <id>`). */
const isOrder = (line: string) => /^chain (?!free$|fixed$|clear$)\S+$/.test(line);

export class EngineLink {
  private status: LinkStatus = "disconnected";
  /** The person asked for the pedal, or had it. */
  private wanted = false;
  private queue: Command[] = [];
  private busy = false;
  /** Disconnected by the person: a state sent before the engine let go doesn't count. */
  private off = false;
  /** When each setting was last sent. */
  private sentAt = new Map<string, number>();
  private later: ReturnType<typeof setTimeout> | null = null;
  /** Meters on screen, and what the pedal was last told (build 211: `stmeters`). */
  private meters = 0;
  private metersOn = true;
  private metersLater: ReturnType<typeof setTimeout> | null = null;
  private build = 0;
  /** Each list as the engine last gave it. */
  private seen = new Map<string, string>();
  /** Why the last try to reach the pedal failed. The engine says it once, not at each try. */
  private problem: string | null = null;
  private stillNot: ReturnType<typeof setTimeout> | null = null;

  constructor(private cb: EngineCallbacks) {
    (window as { engine?: unknown }).engine = {
      ready: () => {},
      event: (name: string, body: string) => {
        if (name === "fw") this.take(JSON.parse(decode(body)) as EngineState);
        if (name === "fw-status") cb.onStatus((JSON.parse(decode(body)) as { fields: Record<string, string> }).fields);
      },
      reply: (id: number, ok: boolean, body: string) => {
        const call = calls.get(id);
        calls.delete(id);
        if (!call) return;
        if (!ok) return call.reject(new Error(decode(body)));
        call.resolve(body ? JSON.parse(decode(body)) : null);
      },
      /** The list of pedals closed without one. */
      cancelled: () => {
        this.wanted = false;
        this.setStatus("disconnected");
      },
    };
    // (it may have been connected for a while: the app was opened by the pedal, or the page loaded again)
    let first = true;
    const look = () =>
      invoke("fw_snapshot").then((v) => {
        const { state, status } = v as { state: EngineState; status?: { fields: Record<string, string> } };
        this.take(state);
        // (a page loaded again: what the engine read on connecting is behind what the last page changed since)
        if (first && state.connected && state.presets.length) void invoke("fw_job", { job: { type: "refresh" } });
        first = false;
        if (status && Object.keys(status.fields).length) cb.onStatus(status.fields);
      });
    queueMicrotask(look);
    // (behind another app the events don't reach the page)
    document.addEventListener("visibilitychange", () => {
      // (in the log: a command left without an answer is read against this)
      logDebug("BLE", document.visibilityState === "visible" ? "app in front" : "app behind");
      if (document.visibilityState === "visible") look();
    });
  }

  private setStatus(status: LinkStatus, detail?: string) {
    if (status === this.status) return;
    this.status = status;
    this.cb.onStatusChange?.(status, detail);
  }

  private readTimes = "";
  private effects: string | null = null;

  /** A list of models or IRs was opened: the engine reads them if it was showing the ones kept from before. */
  slots() {
    void invoke("fw_job", { job: { type: "slots" } }).catch(() => {});
  }

  private take(s: EngineState) {
    if (s.connected && this.off) return;
    // (how long the engine's reads on connecting took, for the log)
    if (s.readTimes && s.readTimes !== this.readTimes) logDebug("ENGINE", `connect reads ${(this.readTimes = s.readTimes)}`);
    if (s.version != null) this.build = Number(/build (\d+)/.exec(s.version)?.[1] ?? 0);
    // (never reached since asked: say why and give the buttons back. The engine goes on trying.)
    // (also with nothing asked: it tries on its own when the app opens, and the person must see why it doesn't)
    const said = !s.connected && !this.off && s.message?.error ? /^Found the pedal .*?(?:couldn't open it: (.*)|but (another program has it open.*))/.exec(s.message.text) : null;
    const why = said?.[1] ?? said?.[2];
    if (why && this.status !== "reconnecting" && (why !== this.problem || this.status === "connecting")) this.fail(why);
    if (s.connected) {
      if (this.stillNot) clearTimeout(this.stillNot);
      if (this.problem) this.cb.onProblem(null);
      this.problem = null;
      this.wanted = true;
      // (also after a lost connection: the page starts again from what the pedal reports now)
      if (this.status !== "connected") this.setStatus("connecting");
      this.setStatus("connected", s.port?.replace(/ \(Bluetooth\)$/, "") ?? undefined);
      this.pump();
      this.tellMeters();
    } else if (this.status === "connected") {
      this.seen.clear();
      this.effects = null;
      this.drop();
      this.metersOn = true; // (the pedal turns them on again for a new link)
      this.setStatus(this.wanted ? "reconnecting" : "disconnected");
    }
    // (not the first one: the page reads the effects itself on connecting)
    const effects = s.modules == null ? null : JSON.stringify(s.modules);
    if (effects != null && effects !== this.effects) {
      if (this.effects != null) this.cb.onModules?.();
      this.effects = effects;
    }
    const lists: Record<string, unknown> = {};
    // (empty: not read yet)
    if (!s.presets.length) return;
    for (const k of LISTS) {
      const v = s[k];
      if (v == null || (k !== "folders" && k !== "unsaved" && k !== "version" && !Object.keys(v).length)) continue;
      const text = JSON.stringify(v);
      if (this.seen.get(k) === text) continue;
      this.seen.set(k, text);
      lists[k] = v;
    }
    if (Object.keys(lists).length) this.cb.onLists(lists as Partial<EngineState>);
  }

  private fail(text: string) {
    this.problem = text;
    this.setStatus("disconnected");
    this.cb.onProblem(text);
  }

  getStatus(): LinkStatus {
    return this.status;
  }

  retryNow(): void {}

  async connect(): Promise<void> {
    this.off = false;
    this.wanted = true;
    if (this.status === "connected") return;
    this.setStatus("connecting");
    host!.postMessage("connect");
    // (asked again with the same trouble: the engine won't repeat it)
    if (this.stillNot) clearTimeout(this.stillNot);
    const before = this.problem;
    if (before) this.stillNot = setTimeout(() => this.status === "connecting" && this.fail(before), CONNECT_WAIT_MS);
  }

  disconnect(): void {
    this.off = true;
    this.wanted = false;
    this.problem = null;
    if (this.stillNot) clearTimeout(this.stillNot);
    host!.postMessage("disconnect");
    this.drop();
    this.seen.clear();
    this.metersOn = true;
    this.setStatus("disconnected");
  }

  /** A level meter is on screen until the returned function is called. */
  watchMeters(): () => void {
    this.meters += 1;
    this.tellMeters();
    return () => {
      this.meters -= 1;
      this.tellMeters();
    };
  }

  /** `stmeters on` at once, `off` after a moment: going from one page to another says nothing. */
  private tellMeters() {
    if (this.metersLater) clearTimeout(this.metersLater);
    this.metersLater = null;
    const want = this.meters > 0;
    if (this.status !== "connected" || this.build < METERS_BUILD || want === this.metersOn) return;
    const tell = () => {
      this.metersOn = want;
      this.sendCommand(`stmeters ${want ? "on" : "off"}`, "stmeters").catch(() => {});
    };
    if (want) tell();
    else this.metersLater = setTimeout(tell, METERS_OFF_MS);
  }

  private drop() {
    for (const c of this.queue.splice(0)) c.reject(new Error("Disconnected"));
  }

  sendCommand(line: string, key?: string, matchEnd?: (line: string) => boolean, background = false): Promise<string[]> {
    if (this.status === "disconnected") return Promise.reject(new Error("Not connected"));
    if (this.status !== "connected") return Promise.reject(new Error(AWAY));
    return new Promise((resolve, reject) => {
      const command = { line, key, background, matchEnd, resolve, reject };
      let at = key ? this.queue.findIndex((q) => q.key === key) : -1;
      // (a new order of the chain right behind one still waiting takes its place: only the last one matters. Only
      // right behind it, so that what was asked in between still comes after the order it needs)
      if (!key && isOrder(line) && isOrder(this.queue.at(-1)?.line ?? "")) at = this.queue.length - 1;
      if (at >= 0) {
        this.queue[at].resolve([]); // (the newer value goes in its place)
        this.queue[at] = command;
      } else this.queue.push(command);
      this.pump();
    });
  }

  /** A command and the bytes that belong to it (the engine writes them), in its turn. */
  sendData(line: string, data: Uint8Array): Promise<string[]> {
    if (this.status !== "connected") return Promise.reject(new Error("Not connected"));
    let text = "";
    for (let i = 0; i < data.length; i += 0x8000) text += String.fromCharCode(...data.subarray(i, i + 0x8000));
    return new Promise((resolve, reject) => {
      this.queue.push({ line, data: btoa(text), background: false, resolve, reject });
      this.pump();
    });
  }

  /** One at a time, so that what the person does goes ahead of the reading. */
  private pump() {
    if (this.busy || this.status !== "connected" || !this.queue.length) return;
    const first = this.queue.findIndex((c) => !c.background);
    const at = Math.max(first, 0);
    const key = this.queue[at].key;
    // (a knob being turned: no more often than the pedal needs, its sound comes first)
    const wait = key ? (this.sentAt.get(key) ?? -KEY_GAP_MS) + KEY_GAP_MS - Date.now() : 0;
    if (wait > 0) {
      this.later ??= setTimeout(() => {
        this.later = null;
        this.pump();
      }, wait);
      return;
    }
    const [c] = this.queue.splice(at, 1);
    if (key) this.sentAt.set(key, Date.now());
    this.busy = true;
    const sent = Date.now();
    invoke(c.data == null ? "fw_ask" : "fw_send", { line: c.line, data: c.data })
      .then((v) => {
        const lines = v as string[];
        const last = lines.at(-1)?.trim();
        // (what the pedal said no to, in full: the log is all there is to look at afterwards)
        logDebug("BLE", `${c.line}: ${lines.length} lines in ${Date.now() - sent} ms${last?.startsWith("err") ? `, ${last}` : ""}`);
        lines.forEach((l) => this.cb.onLine?.(l));
        if (last?.startsWith("err")) c.reject(new Error(last));
        else if (last == null) c.reject(new Error(`Command timed out: ${c.line}`));
        else c.resolve(lines);
      })
      .catch((e: Error) => c.reject(e))
      .finally(() => {
        this.busy = false;
        this.pump();
      });
  }
}
