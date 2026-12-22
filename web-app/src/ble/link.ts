import { logDebug } from "./debugLog";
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
  matchEnd?: (line: string) => boolean;
  resolve: (lines: string[]) => void;
  reject: (err: Error) => void;
}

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
  private syncTimer: ReturnType<typeof setTimeout> | null = null;
  private syncTries = 0;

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
  private activeCmd: { cmd: QueuedCommand; lines: string[]; timer: ReturnType<typeof setTimeout> } | null = null;
  private encoder = new TextEncoder();
  private decoder = new TextDecoder();

  constructor(transport: LinkTransport, cb: LinkCallbacks = {}) {
    this.transport = transport;
    this.cb = cb;
    this.transport.onSysex = (data) => this.handleSysex(data);
    this.transport.onDebug = (msg) => this.cb.onDebug?.(msg);
    this.transport.onStateChange = (connected) => {
      if (!connected && this.status !== "disconnected") {
        this.setStatus("disconnected", "Port disconnected");
        this.stopTimers();
      }
    };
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
    this.stopTimers();
    this.resetSession();
    this.setStatus("connecting");
    try {
      const port = await this.transport.connect(portId);
      this.setStatus("syncing", port.name);
      this.lastRxAt = Date.now();
      this.startTimers();
      this.sendSyncAttempt();
    } catch (err) {
      this.setStatus("disconnected", err instanceof Error ? err.message : String(err));
      throw err;
    }
  }

  disconnect(): void {
    this.stopTimers();
    this.transport.disconnect();
    this.rejectAllCommands(new Error("Disconnected"));
    this.resetSession();
    this.setStatus("disconnected");
  }

  private resetSession() {
    this.caps = { picker: false, checked: false, ctlCheck: false, confirm: false, synced: false };
    this.syncTries = 0;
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
          this.setStatus("reconnecting", "Link quiet for 15s");
          this.cb.onError?.("Connection lost (no data for 15s). Check the Console tab or download the debug log.");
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

  private sendSyncAttempt() {
    if (this.caps.synced) return;
    this.syncTries += 1;
    const msg = `TX SYNC 09 01 (try ${this.syncTries}/${SYNC_TRIES})`;
    logDebug("SYNC", msg);
    this.cb.onDebug?.(msg);
    this.transport.send(buildSyncFrame(true));
    if (this.syncTries === 1) {
      // Matches fw_ble.rs:691 — opens the tunnel on v48/v49 firmware which don't answer 09
      this.transport.send(buildToPedalFrame(new Uint8Array(0)));
    }
    if (this.syncTries >= SYNC_TRIES) {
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
  }

  private handleNumbered(payload: Uint8Array) {
    if (payload.length < 3) return;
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
  }

  private handleLine(line: string) {
    this.cb.onLine?.(line);
    if (this.activeCmd) {
      // Status lines can arrive interleaved with replies; don't capture them as reply end
      if (line.startsWith("t=")) return;
      this.activeCmd.lines.push(line);
      const isStdEnd = line.startsWith("ok") || line.startsWith("err") || line.startsWith("?");
      const isCustomEnd = this.activeCmd.cmd.matchEnd?.(line) ?? false;
      if (isStdEnd || isCustomEnd) {
        clearTimeout(this.activeCmd.timer);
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
   */
  sendCommand(
    line: string,
    coalesceKey?: string,
    matchEnd?: (line: string) => boolean
  ): Promise<string[]> {
    return new Promise((resolve, reject) => {
      if (coalesceKey) {
        const existingIdx = this.queue.findIndex((q) => q.key === coalesceKey);
        if (existingIdx >= 0) {
          this.queue[existingIdx].line = line;
          this.queue[existingIdx].matchEnd = matchEnd;
          this.queue[existingIdx].resolve = resolve;
          this.queue[existingIdx].reject = reject;
          return;
        }
      }
      this.queue.push({ key: coalesceKey, line, matchEnd, resolve, reject });
      this.pumpQueue();
    });
  }

  private pumpQueue() {
    if (this.activeCmd || this.queue.length === 0) return;
    if (this.status !== "connected") return;
    const cmd = this.queue.shift()!;
    const timer = setTimeout(() => {
      if (this.activeCmd?.cmd === cmd) {
        this.activeCmd = null;
        cmd.reject(new Error(`Command timed out: ${cmd.line}`));
        this.pumpQueue();
      }
    }, 5000);
    this.activeCmd = { cmd, lines: [], timer };
    this.sendRaw(this.encoder.encode(cmd.line + "\n"));
  }

  private rejectAllCommands(err: Error) {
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
