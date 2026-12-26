import { logDebug } from "./debugLog";
import { endsReply } from "./fwProto";
import {
  buildCheckedFrame,
  buildControlFrame,
  buildSyncFrame,
  buildToPedalFrame,
  CONFIRM_AGAIN_MS,
  CONFIRM_EVERY,
  CONFIRM_LATE_MS,
  CONFIRM_REPEATS,
  CREDIT_WRAP,
  FLAG_CHECKED,
  FLAG_CONFIRM,
  FLAG_CTL_CHECK,
  FLAG_PICKER,
  fletcher,
  FRAME_RAW,
  isTunnelSysex,
  KIND,
  parseCredit,
  QUIET_LOST_MS,
  RESEND_OUT_MS,
  seqDiff,
  STALL_MS,
  SYNC_TRIES,
  SYNC_WAIT_MS,
  UNANSWERED_MAX,
  whole,
  WINDOW,
} from "./tunnel";
import type { LinkTransport } from "./webMidi";

export type LinkStatus = "disconnected" | "connecting" | "syncing" | "connected" | "reconnecting";

export interface LinkCallbacks {
  onStatusChange?: (status: LinkStatus, detail?: string) => void;
  onLine?: (line: string) => void;
  onError?: (err: string) => void;
  onDebug?: (msg: string) => void;
}

interface PendingOut {
  seq: number;
  frame: Uint8Array;
  sentAt: number;
}

interface QueuedCommand {
  key?: string; // if present, coalesced with newer pending command for same key
  line: string;
  /** Part of reading the pedal's lists: what the person does goes first. */
  background?: boolean;
  matchEnd?: (line: string) => boolean;
  /** USB: the bytes that follow the command, once the pedal says it is ready for them. */
  data?: Uint8Array;
  resolve: (lines: string[]) => void;
  reject: (err: Error) => void;
}

const REPLY_MS = 5000;
/** For the pedal to take a command's bytes and write them (it gives up itself after 3 s without any). */
const DATA_MS = 12000;
const DATA_PART = 512;
/** This many commands in a row without a reply: the pedal isn't getting them. */
const UNANSWERED_COMMANDS = 2;
/** After a drop: the wait before each attempt to connect again (then the last one's), and how many. */
const RETRY_MS = [300, 1000, 2000, 3000];
const RETRIES = 40;
const DEAF = "The pedal can be read, but it isn't getting what this app sends. Turn its Bluetooth off and on, then connect again.";

/**
 * High-level reliable BLE-MIDI tunnel session:
 * - Handshake (09 01 -> 0A <seq> [flags] [check]) with legacy fallback
 * - Reliable RX (06 numbered + fletcher, 0B picker / 07 resend, 0E confirmations)
 * - Reliable TX (0C checked + 0D ACK + resend timer, or 04 legacy)
 * - Credit-based flow control (05, WINDOW = 1024, STALL = 2s)
 * - Sequential command queue (1 in-flight command) with coalescing
 * - Watchdog (15s silence -> link lost)
 */
export class OpenStompLink {
  private transport: LinkTransport;
  private cb: LinkCallbacks;
  private status: LinkStatus = "disconnected";

  // Negotiated capabilities
  private caps = {
    picker: false,
    checked: false,
    ctlCheck: false,
    confirm: false,
    synced: false,
  };

  // Sync state
  private resync = false; // a link that went quiet, not a new one
  private syncTimer: ReturnType<typeof setTimeout> | null = null;
  private syncTries = 0;
  /** Numbered text came: a pedal that answers a sync, if it gets one. */
  private heardNumbered = false;
  /** Commands in a row with no reply. */
  private unanswered = 0;
  /** The pedal answered a sync since the person connected: worth going back to. */
  private answered = false;
  /** Goes up with every connection, drop and disconnection: what an older one still does is void. */
  private session = 0;
  private wake: (() => void) | null = null;

  // RX sequencer state
  private rxNext = 0;
  private rxHeld = new Map<number, Uint8Array>();
  private rxConfirmCount = 0;
  private rxConfirmTimer: ReturnType<typeof setTimeout> | null = null;
  private rxConfirmRepeatTimer: ReturnType<typeof setTimeout> | null = null;
  private rxConfirmRepeatsLeft = 0;
  private rxBuf = "";

  // TX reliable state
  private txNext = 0;
  private txUnanswered: PendingOut[] = [];
  private txResendTimer: ReturnType<typeof setInterval> | null = null;

  // Credit flow control
  private txSentTotal = 0;
  private txCreditTotal = 0;
  private txLastCredit = 0;
  private txStallSince: number | null = null;

  // Watchdog
  private lastRxAt = 0;
  private watchdogTimer: ReturnType<typeof setInterval> | null = null;

  // Command queue
  private queue: QueuedCommand[] = [];
  private activeCmd: {
    cmd: QueuedCommand;
    lines: string[];
    timer: ReturnType<typeof setTimeout>;
    ms: number;
    /** A status line ended since the command went: from then on only its reply keeps it waiting. */
    statusEnded: boolean;
  } | null = null;
  /** Sent while a list was still coming: the pedal takes it at once, and its reply follows the list's. */
  private ahead: QueuedCommand | null = null;
  private encoder = new TextEncoder();
  private decoder = new TextDecoder();

  constructor(transport: LinkTransport, cb: LinkCallbacks = {}) {
    this.transport = transport;
    this.cb = cb;
    this.transport.onSysex = (data) => this.handleSysex(data);
    if (this.transport.sendText) {
      this.transport.onText = (bytes) => {
        this.lastRxAt = Date.now();
        this.pushRxBytes(bytes);
      };
    }
    this.transport.onDebug = (msg) => this.cb.onDebug?.(msg);
    this.transport.onStateChange = (connected) => {
      if (!connected && this.status !== "disconnected" && !this.retrying) this.dropped();
    };
  }

  private retrying = false;

  /** The connection broke off: go back to the same pedal, and keep what the person asks for meanwhile. */
  private dropped() {
    this.stopTimers();
    if (!this.answered || !this.transport.reconnect) {
      this.session += 1;
      this.setStatus("disconnected", "Port disconnected");
      this.rejectAllCommands(new Error("Disconnected"));
      return;
    }
    const gone = new Error("Disconnected");
    const active = this.activeCmd;
    const { ahead } = this;
    this.activeCmd = null;
    this.ahead = null;
    if (active) clearTimeout(active.timer);
    for (const cmd of [ahead, active?.cmd]) {
      if (!cmd) continue;
      // (a value can be set twice; anything else may have been done already)
      if (cmd.key && !this.queue.some((c) => c.key === cmd.key)) this.queue.unshift(cmd);
      else cmd.reject(gone);
    }
    for (const c of this.queue.filter((c) => c.background)) c.reject(gone);
    this.queue = this.queue.filter((c) => !c.background);
    this.resetSession();
    this.setStatus("reconnecting", "Connection lost");
    void this.retry(++this.session);
  }

  private async retry(session: number) {
    this.retrying = true;
    for (let i = 0; i < RETRIES; i++) {
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, RETRY_MS[Math.min(i, RETRY_MS.length - 1)]);
        this.wake = () => {
          clearTimeout(timer);
          resolve();
        };
      });
      if (session !== this.session) return;
      try {
        await this.transport.reconnect!();
      } catch (err) {
        if (session !== this.session) return;
        logDebug("LINK", `attempt ${i + 1} to connect again: ${err instanceof Error ? err.message : String(err)}`);
        continue;
      }
      if (session !== this.session) return;
      this.retrying = false;
      this.lastRxAt = Date.now();
      if (this.transport.sendText) return this.openText("USB");
      this.startTimers();
      this.startResync("Connected again");
      return;
    }
    this.retrying = false;
    this.disconnect();
  }

  /** The person is back at the page: try now instead of at the next turn. */
  retryNow(): void {
    this.wake?.();
  }

  getStatus(): LinkStatus {
    return this.status;
  }

  private setStatus(s: LinkStatus, detail?: string) {
    this.status = s;
    logDebug("LINK", `status -> ${s}${detail ? ` (${detail})` : ""}`);
    this.cb.onStatusChange?.(s, detail);
  }

  async connect(portId?: string): Promise<void> {
    this.session += 1;
    this.retrying = false;
    this.answered = false;
    this.stopTimers();
    this.resetSession();
    this.rejectAllCommands(new Error("Disconnected"));
    this.setStatus("connecting");
    try {
      const port = await this.transport.connect(portId);
      this.lastRxAt = Date.now();
      if (this.transport.sendText) return this.openText(port.name);
      this.setStatus("syncing", port.name);
      this.startTimers();
      this.sendSyncAttempt();
    } catch (err) {
      this.setStatus("disconnected", err instanceof Error ? err.message : String(err));
      throw err;
    }
  }

  /** Over USB there is nothing to agree on first. (the empty line ends what another program may have left half sent) */
  private openText(name: string) {
    this.answered = true;
    this.transport.sendText!(this.encoder.encode("\n"));
    this.setStatus("connected", name);
    this.pumpQueue();
  }

  disconnect(): void {
    this.session += 1;
    this.retrying = false;
    this.stopTimers();
    this.setStatus("disconnected");
    this.transport.disconnect();
    this.rejectAllCommands(new Error("Disconnected"));
    this.resetSession();
  }

  private resetSession() {
    this.caps = { picker: false, checked: false, ctlCheck: false, confirm: false, synced: false };
    this.syncTries = 0;
    this.resync = false;
    this.heardNumbered = false;
    this.unanswered = 0;
    this.rxNext = 0;
    this.rxHeld.clear();
    this.rxConfirmCount = 0;
    this.rxConfirmRepeatsLeft = 0;
    this.rxBuf = "";
    this.txNext = 0;
    this.txUnanswered = [];
    this.txSentTotal = 0;
    this.txCreditTotal = 0;
    this.txLastCredit = 0;
    this.txStallSince = null;
  }

  private startTimers() {
    this.watchdogTimer = setInterval(() => {
      if (this.status === "connected") {
        const silentMs = Date.now() - this.lastRxAt;
        if (silentMs > QUIET_LOST_MS) {
          this.cb.onDebug?.(`Watchdog: no RX data for ${Math.round(silentMs / 1000)}s`);
          this.startResync("Link quiet for 15s");
        }
      }
    }, 2000);

    this.txResendTimer = setInterval(() => {
      if (!this.caps.checked || this.txUnanswered.length === 0) return;
      const now = Date.now();
      if (now - this.txUnanswered[0].sentAt >= RESEND_OUT_MS) {
        for (const p of this.txUnanswered) {
          p.sentAt = now;
          this.transport.send(p.frame);
        }
      }
    }, 200);
  }

  private stopTimers() {
    if (this.syncTimer) clearTimeout(this.syncTimer);
    if (this.rxConfirmTimer) clearTimeout(this.rxConfirmTimer);
    if (this.rxConfirmRepeatTimer) clearTimeout(this.rxConfirmRepeatTimer);
    if (this.watchdogTimer) clearInterval(this.watchdogTimer);
    if (this.txResendTimer) clearInterval(this.txResendTimer);
    this.syncTimer = null;
    this.rxConfirmTimer = null;
    this.rxConfirmRepeatTimer = null;
    this.watchdogTimer = null;
    this.txResendTimer = null;
  }

  /** Nothing came for a while (the phone slept, say), or no replies: ask the pedal to start over, until it answers. */
  private startResync(why: string) {
    this.resync = true;
    this.caps.synced = false;
    this.syncTries = 0;
    this.txUnanswered = [];
    this.rxBuf = "";
    this.unanswered = 0;
    this.setStatus("reconnecting", why);
    this.sendSyncAttempt();
  }

  private sendSyncAttempt() {
    if (this.caps.synced) return;
    this.syncTries += 1;
    const msg = `TX SYNC 09 01 (try ${this.syncTries}${this.resync ? "" : `/${SYNC_TRIES}`})`;
    logDebug("SYNC", msg);
    this.cb.onDebug?.(msg);
    if (this.syncTries > 1) this.transport.nextOutput?.(); // (that one may lead nowhere)
    if (this.syncTries === SYNC_TRIES && this.heardNumbered) {
      this.resync = true; // (not an old pedal: no use going on without its answer)
      this.cb.onError?.(DEAF);
    }
    this.transport.send(buildSyncFrame(true));
    if (this.syncTries === 1) {
      // Matches fw_ble.rs:691 — opens the tunnel on v48/v49 firmware which don't answer 09
      this.transport.send(buildToPedalFrame(new Uint8Array(0)));
    }
    if (this.syncTries >= SYNC_TRIES && !this.resync) {
      this.syncTimer = setTimeout(() => {
        if (!this.caps.synced) {
          this.caps.synced = true;
          this.lastRxAt = Date.now();
          const fb = "No 0A sync reply after 5 tries; trying legacy BLE mode";
          logDebug("SYNC", fb);
          this.cb.onDebug?.(fb);
          this.setStatus("connected", "Legacy BLE");
          this.sendRaw(new Uint8Array(0));
        }
      }, SYNC_WAIT_MS);
      return;
    }
    this.syncTimer = setTimeout(() => this.sendSyncAttempt(), SYNC_WAIT_MS);
  }

  private handleSysex(sysex: Uint8Array) {
    this.lastRxAt = Date.now();
    if (!isTunnelSysex(sysex)) {
      const m = `RX non-tunnel SysEx (${sysex.length}B)`;
      logDebug("RX", m);
      this.cb.onDebug?.(m);
      return;
    }
    if (!whole(sysex, this.caps.ctlCheck)) {
      const m = `RX dropped corrupt control frame kind=0x${sysex[4].toString(16)} len=${sysex.length}`;
      logDebug("RX-DROP", m);
      this.cb.onDebug?.(m);
      return;
    }

    const kind = sysex[4];
    const payload = sysex.subarray(5, sysex.length - 1);

    switch (kind) {
      case KIND.SYNCED:
        this.handleSynced(payload);
        break;
      case KIND.NUMBERED:
        this.handleNumbered(payload);
        break;
      case KIND.TEXT:
        this.pushRxBytes(payload);
        break;
      case KIND.GONE:
        if (payload.length >= 1) {
          this.rxNext = payload[0] & 0x7f;
          this.drainHeld();
        }
        break;
      case KIND.CREDIT:
        if (payload.length >= 3) {
          const c = parseCredit(payload);
          const delta = (c - this.txLastCredit + CREDIT_WRAP) % CREDIT_WRAP;
          this.txLastCredit = c;
          this.txCreditTotal += delta;
          this.txStallSince = null;
        }
        break;
      case KIND.TAKEN:
        if (payload.length >= 1) {
          this.handleTaken(payload[0] & 0x7f);
        }
        break;
    }
  }

  private handleSynced(payload: Uint8Array) {
    // a late answer to a sync sent again: starting the numbers over would lose the commands sent since
    if (this.caps.synced) return;
    if (this.syncTimer) {
      clearTimeout(this.syncTimer);
      this.syncTimer = null;
    }
    const seq = payload[0] & 0x7f;
    const flags = payload.length >= 2 ? payload[1] : 0;
    this.caps.picker = (flags & FLAG_PICKER) !== 0;
    this.caps.checked = (flags & FLAG_CHECKED) !== 0;
    this.caps.ctlCheck = (flags & FLAG_CTL_CHECK) !== 0;
    this.caps.confirm = (flags & FLAG_CONFIRM) !== 0;
    this.caps.synced = true;
    this.answered = true;
    this.resync = false;
    this.lastRxAt = Date.now();
    this.cb.onDebug?.(
      `RX SYNCED seq=${seq} flags=0x${flags.toString(16)} (picker=${this.caps.picker} checked=${this.caps.checked} ctlCheck=${this.caps.ctlCheck} confirm=${this.caps.confirm})`
    );

    this.rxNext = seq;
    this.rxHeld.clear();
    this.txNext = 0;
    this.txUnanswered = [];

    this.setStatus("connected", this.caps.confirm ? "BLE v137+" : "BLE synced");
    // Send an empty frame to announce host presence so pedal starts ~1Hz status lines
    this.sendRaw(new Uint8Array(0));
    this.pumpQueue(); // (what was asked for while the link was quiet)
  }

  private handleNumbered(payload: Uint8Array) {
    if (payload.length < 3) return;
    this.heardNumbered = true;
    const seq = payload[0] & 0x7f;
    const body = payload.subarray(0, payload.length - 2);
    const [ea, eb] = fletcher(body);
    if (ea !== payload[payload.length - 2] || eb !== payload[payload.length - 1]) {
      // Damaged frame; request retransmit if expected
      this.requestMissing(seq);
      return;
    }

    const text = payload.subarray(1, payload.length - 2);
    const diff = seqDiff(seq, this.rxNext);

    if (diff === 0) {
      this.pushRxBytes(text);
      this.rxNext = (this.rxNext + 1) & 0x7f;
      this.drainHeld();
      this.noteConfirmed();
    } else if (diff > 0 && diff < 64) {
      // Gap detected
      if (this.caps.picker) {
        this.rxHeld.set(seq, text);
        this.requestMissing(this.rxNext);
      } else {
        this.requestMissing(this.rxNext);
      }
    }
    // else duplicate/old frame, ignore
  }

  private drainHeld() {
    while (this.rxHeld.has(this.rxNext)) {
      const data = this.rxHeld.get(this.rxNext)!;
      this.rxHeld.delete(this.rxNext);
      this.pushRxBytes(data);
      this.rxNext = (this.rxNext + 1) & 0x7f;
      this.noteConfirmed();
    }
  }

  private requestMissing(seq: number) {
    const kind = this.caps.picker ? KIND.JUST : KIND.AGAIN;
    this.transport.send(buildControlFrame(kind, seq));
  }

  private noteConfirmed() {
    if (!this.caps.confirm) return;
    this.rxConfirmCount += 1;
    if (this.rxConfirmCount >= CONFIRM_EVERY) {
      this.flushConfirm();
    } else if (!this.rxConfirmTimer) {
      this.rxConfirmTimer = setTimeout(() => this.flushConfirm(), CONFIRM_LATE_MS);
    }
  }

  private flushConfirm() {
    if (this.rxConfirmTimer) {
      clearTimeout(this.rxConfirmTimer);
      this.rxConfirmTimer = null;
    }
    this.rxConfirmCount = 0;
    const next = this.rxNext;
    this.transport.send(buildControlFrame(KIND.CONFIRM, next));

    if (this.rxConfirmRepeatTimer) clearTimeout(this.rxConfirmRepeatTimer);
    this.rxConfirmRepeatsLeft = CONFIRM_REPEATS;
    const repeat = () => {
      if (this.rxConfirmRepeatsLeft <= 0 || this.rxNext !== next) return;
      this.rxConfirmRepeatsLeft -= 1;
      this.transport.send(buildControlFrame(KIND.CONFIRM, next));
      if (this.rxConfirmRepeatsLeft > 0) {
        this.rxConfirmRepeatTimer = setTimeout(repeat, CONFIRM_AGAIN_MS);
      }
    };
    this.rxConfirmRepeatTimer = setTimeout(repeat, CONFIRM_AGAIN_MS);
  }

  private handleTaken(seq: number) {
    const idx = this.txUnanswered.findIndex((p) => p.seq === seq);
    if (idx >= 0) {
      this.txUnanswered.splice(0, idx + 1);
    }
  }

  private pushRxBytes(bytes: Uint8Array) {
    if (bytes.length === 0) return;
    this.rxBuf += this.decoder.decode(bytes, { stream: true });
    let nl: number;
    while ((nl = this.rxBuf.indexOf("\n")) >= 0) {
      const line = this.rxBuf.slice(0, nl).replace(/\r$/, "");
      this.rxBuf = this.rxBuf.slice(nl + 1);
      if (line.length > 0) {
        this.handleLine(line);
      }
    }
    this.stillComing(this.rxBuf);
  }

  /** A long list takes longer than the wait: it starts over while the reply (or the status line ahead of it) comes. */
  private stillComing(text: string) {
    const active = this.activeCmd;
    if (!active || !text) return;
    if (text.startsWith("t=") && active.statusEnded) return;
    clearTimeout(active.timer);
    active.timer = this.replyTimer(active.cmd, active.ms);
  }

  private handleLine(line: string) {
    this.cb.onLine?.(line);
    if (this.activeCmd) {
      // Status lines can arrive interleaved with replies; don't capture them as reply end
      if (line.startsWith("t=")) {
        this.stillComing(line);
        this.activeCmd.statusEnded = true;
        return;
      }
      this.stillComing(line);
      this.activeCmd.lines.push(line);
      const { cmd } = this.activeCmd;
      if (cmd.data && line.startsWith("ready")) {
        clearTimeout(this.activeCmd.timer);
        this.activeCmd.ms = DATA_MS;
        this.activeCmd.timer = this.replyTimer(cmd, DATA_MS);
        for (let at = 0; at < cmd.data.length; at += DATA_PART) this.sendRaw(cmd.data.subarray(at, at + DATA_PART));
        return;
      }
      if (endsReply(cmd.line, line) || cmd.matchEnd?.(line)) {
        clearTimeout(this.activeCmd.timer);
        this.unanswered = 0;
        const done = this.activeCmd;
        this.activeCmd = null;
        if (line.startsWith("err")) {
          done.cmd.reject(new Error(line));
        } else {
          done.cmd.resolve(done.lines);
        }
        this.pumpQueue();
      }
    }
  }

  private hasWindow(bytes: number): boolean {
    if (this.txSentTotal - this.txCreditTotal + bytes <= WINDOW) return true;
    const now = Date.now();
    if (this.txStallSince === null) {
      this.txStallSince = now;
      return false;
    }
    if (now - this.txStallSince >= STALL_MS) {
      // Stall timeout: assume credits were lost
      this.txCreditTotal = this.txSentTotal;
      this.txStallSince = null;
      return true;
    }
    return false;
  }

  sendRaw(raw: Uint8Array): void {
    if (this.transport.sendText) return this.transport.sendText(raw);
    if (raw.length === 0) {
      const frame = this.caps.checked ? buildCheckedFrame(this.txNext, raw) : buildToPedalFrame(raw);
      if (this.caps.checked) {
        this.txUnanswered.push({ seq: this.txNext, frame, sentAt: Date.now() });
        this.txNext = (this.txNext + 1) & 0x7f;
      }
      this.transport.send(frame);
      return;
    }

    for (let offset = 0; offset < raw.length; offset += FRAME_RAW) {
      const chunk = raw.subarray(offset, Math.min(offset + FRAME_RAW, raw.length));
      this.hasWindow(chunk.length);
      this.txSentTotal += chunk.length;
      if (this.caps.checked && this.txUnanswered.length < UNANSWERED_MAX) {
        const seq = this.txNext;
        const frame = buildCheckedFrame(seq, chunk);
        this.txUnanswered.push({ seq, frame, sentAt: Date.now() });
        this.txNext = (this.txNext + 1) & 0x7f;
        this.transport.send(frame);
      } else {
        this.transport.send(buildToPedalFrame(chunk));
      }
    }
  }

  /**
   * Queue a text command (1 in-flight at a time).
   * If `coalesceKey` is provided, any queued (not yet sent) command with the same key is replaced.
   * `background` ones wait for the rest.
   */
  sendCommand(
    line: string,
    coalesceKey?: string,
    matchEnd?: (line: string) => boolean,
    background = false
  ): Promise<string[]> {
    if (this.status === "disconnected") return Promise.reject(new Error("Not connected"));
    return new Promise((resolve, reject) => {
      if (coalesceKey) {
        const existingIdx = this.queue.findIndex((q) => q.key === coalesceKey);
        if (existingIdx >= 0) {
          this.queue[existingIdx].resolve([]); // (the newer value goes in its place)
          this.queue[existingIdx].line = line;
          this.queue[existingIdx].matchEnd = matchEnd;
          this.queue[existingIdx].resolve = resolve;
          this.queue[existingIdx].reject = reject;
          return;
        }
      }
      this.queue.push({ key: coalesceKey, line, background, matchEnd, resolve, reject });
      this.pumpQueue();
    });
  }

  /** USB: a command and the bytes that belong to it. */
  sendData(line: string, data: Uint8Array): Promise<string[]> {
    if (this.status === "disconnected" || !this.transport.sendText) return Promise.reject(new Error("Not connected over USB"));
    return new Promise((resolve, reject) => {
      this.queue.push({ line, data, resolve, reject });
      this.pumpQueue();
    });
  }

  private pumpQueue() {
    if (this.status !== "connected") return;
    if (this.activeCmd) return this.sendAhead();
    if (this.ahead) {
      this.activate(this.ahead);
      this.ahead = null;
      return;
    }
    if (this.queue.length === 0) return;
    const first = this.queue.findIndex((c) => !c.background);
    const [cmd] = this.queue.splice(Math.max(first, 0), 1);
    this.activate(cmd);
    this.write(cmd);
    this.sendAhead();
  }

  /** What the person does doesn't wait for the list being read: one command goes behind it. */
  private sendAhead() {
    if (this.transport.sendText || this.ahead || !this.activeCmd?.cmd.background) return;
    const at = this.queue.findIndex((c) => !c.background && !c.data);
    if (at < 0) return;
    [this.ahead] = this.queue.splice(at, 1);
    this.write(this.ahead);
  }

  private activate(cmd: QueuedCommand) {
    this.activeCmd = { cmd, lines: [], timer: this.replyTimer(cmd, REPLY_MS), ms: REPLY_MS, statusEnded: false };
  }

  private write(cmd: QueuedCommand) {
    this.sendRaw(this.encoder.encode(cmd.line + "\n"));
  }

  private replyTimer(cmd: QueuedCommand, ms: number) {
    return setTimeout(() => {
      if (this.activeCmd?.cmd !== cmd) return;
      this.activeCmd = null;
      cmd.reject(new Error(`Command timed out: ${cmd.line}`));
      this.unanswered += 1;
      if (this.unanswered >= UNANSWERED_COMMANDS && this.heardNumbered && this.status === "connected") {
        this.startResync(`${this.unanswered} commands without a reply`);
        return;
      }
      this.pumpQueue();
    }, ms);
  }

  private rejectAllCommands(err: Error) {
    this.ahead?.reject(err);
    this.ahead = null;
    if (this.activeCmd) {
      clearTimeout(this.activeCmd.timer);
      this.activeCmd.cmd.reject(err);
      this.activeCmd = null;
    }
    while (this.queue.length > 0) {
      this.queue.shift()!.reject(err);
    }
  }
}
