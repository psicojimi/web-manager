/**
 * Open Stomp BLE-MIDI SysEx tunnel protocol (ported directly from app/src-tauri/src/fw_ble.rs).
 *
 * Frame format: F0 7D 4F 53 <kind> <payload...> F7  (0x4F 0x53 = "OS")
 */

export const BLE_MIDI_SERVICE_UUID = "03b80e5a-ede8-4b33-a751-6ce34ec4c700";
export const BLE_MIDI_CHAR_UUID = "7772e5db-3868-4112-a1a9-f2669d106bf3";

export const DEVICE_NAME = "Open Stomp";
export const HEADER = new Uint8Array([0xf0, 0x7d, 0x4f, 0x53]); // F0 7D 'O' 'S'

export const KIND = {
  TEXT: 0x02,      // pedal -> host (legacy unnumbered)
  TO_PEDAL: 0x04,  // host -> pedal (legacy unnumbered)
  CREDIT: 0x05,    // pedal -> host: 3x 7-bit credit bytes (+ optional check)
  NUMBERED: 0x06,  // pedal -> host: <seq> <text> <a> <b>
  AGAIN: 0x07,     // host -> pedal: send again from <seq>
  GONE: 0x08,      // pedal -> host: not kept anymore, carry on from <seq> (+ optional check)
  SYNC: 0x09,      // host -> pedal: sync (09 01 advertises confirm capability)
  SYNCED: 0x0a,    // pedal -> host: <seq> [flags] [check]
  JUST: 0x0b,      // host -> pedal: send just <seq> again (build 133+)
  CHECKED: 0x0c,   // host -> pedal: <seq> <packed> <a> <b> (build 135+)
  TAKEN: 0x0d,     // pedal -> host: ACK <seq> (+ optional check) (build 135+)
  CONFIRM: 0x0e,   // host -> pedal: confirm received up to next <seq> (build 137+)
} as const;

export const FLAG_PICKER = 1 << 0;      // supports 0B
export const FLAG_CHECKED = 1 << 1;     // supports 0C / 0D
export const FLAG_CTL_CHECK = 1 << 2;   // appends ctl_check to 05, 08, 0A, 0D
export const FLAG_CONFIRM = 1 << 3;     // expects 0E confirmations

export const FRAME_RAW = 252;
export const WINDOW = 1024;
export const CREDIT_WRAP = 1 << 21;
export const CONFIRM_EVERY = 3;
export const CONFIRM_LATE_MS = 20;
export const CONFIRM_AGAIN_MS = 150;
export const CONFIRM_REPEATS = 3;
export const RESEND_OUT_MS = 1200;
export const SYNC_WAIT_MS = 2000;
export const SYNC_TRIES = 5;
export const STALL_MS = 2000;
export const QUIET_LOST_MS = 15000;
export const UNANSWERED_MAX = 32;

export function isOpenStompName(name: string): boolean {
  const n = name.trim().toLowerCase();
  if (!n.startsWith(DEVICE_NAME.toLowerCase())) return false;
  // Avoid stock firmware names if any
  return !n.includes("stompbox") && !n.includes("soran") && !n.includes("jme");
}

/** 7-bit pack: per group of up to 7 bytes, a byte of their top bits (bit k = byte k >> 7), then the bytes & 0x7F. */
export function pack(raw: Uint8Array): Uint8Array {
  if (raw.length === 0) return new Uint8Array(0);
  const out: number[] = [];
  for (let i = 0; i < raw.length; i += 7) {
    let hi = 0;
    const end = Math.min(i + 7, raw.length);
    for (let k = 0; k < end - i; k++) {
      hi |= ((raw[i + k] >> 7) & 1) << k;
    }
    out.push(hi);
    for (let k = 0; k < end - i; k++) {
      out.push(raw[i + k] & 0x7f);
    }
  }
  return new Uint8Array(out);
}

/** Inverse of pack(). */
export function unpack(packed: Uint8Array): Uint8Array {
  if (packed.length === 0) return new Uint8Array(0);
  const out: number[] = [];
  for (let i = 0; i < packed.length; i += 8) {
    const hi = packed[i];
    const end = Math.min(i + 8, packed.length);
    for (let k = 0; k < end - i - 1; k++) {
      out.push((packed[i + 1 + k] & 0x7f) | (((hi >> k) & 1) << 7));
    }
  }
  return new Uint8Array(out);
}

/** Fletcher checksum mod 127 over bytes. Returns [a, b]. */
export function fletcher(bytes: ArrayLike<number>): [number, number] {
  let a = 0;
  let b = 0;
  for (let i = 0; i < bytes.length; i++) {
    a = (a + (bytes[i] & 0xff)) % 127;
    b = (b + a) % 127;
  }
  return [a, b];
}

/** Build 136: control message check byte (Fletcher's second sum over kind and payload). */
export function ctlCheck(kind: number, payload: Uint8Array): number {
  const buf = new Uint8Array(1 + payload.length);
  buf[0] = kind & 0xff;
  buf.set(payload, 1);
  return fletcher(buf)[1];
}

export function isTunnelSysex(sysex: Uint8Array): boolean {
  if (sysex.length < 6) return false;
  return (
    sysex[0] === HEADER[0] &&
    sysex[1] === HEADER[1] &&
    sysex[2] === HEADER[2] &&
    sysex[3] === HEADER[3] &&
    sysex[sysex.length - 1] === 0xf7
  );
}

/**
 * Validate whether a control message from the pedal is whole (not truncated or spliced).
 * Mirrors `whole()` in fw_ble.rs.
 */
export function whole(sysex: Uint8Array, checked: boolean): boolean {
  if (!isTunnelSysex(sysex)) return true;
  const body = sysex.subarray(4, sysex.length - 1);
  if (body.length === 0) return true;
  const kind = body[0];
  const p = body.subarray(1);

  if (kind === KIND.SYNCED) {
    return p.length === 1 || (p.length === 3 && ctlCheck(kind, p.subarray(0, 2)) === p[2]);
  }

  let n: number;
  if (kind === KIND.CREDIT) {
    n = 3;
  } else if (kind === KIND.GONE || kind === KIND.TAKEN) {
    n = 1;
  } else {
    return true;
  }

  if (checked) {
    return p.length === n + 1 && ctlCheck(kind, p.subarray(0, n)) === p[n];
  }
  return p.length >= n;
}

export function buildFrame(kind: number, payload: Uint8Array = new Uint8Array(0)): Uint8Array {
  const out = new Uint8Array(4 + 1 + payload.length + 1);
  out.set(HEADER, 0);
  out[4] = kind & 0x7f;
  out.set(payload, 5);
  out[out.length - 1] = 0xf7;
  return out;
}

/** Legacy unnumbered host -> pedal frame (04). */
export function buildToPedalFrame(raw: Uint8Array): Uint8Array {
  const packed = pack(raw);
  return buildFrame(KIND.TO_PEDAL, packed);
}

/** Checked, numbered host -> pedal frame (0C, build 135). */
export function buildCheckedFrame(seq: number, raw: Uint8Array): Uint8Array {
  const s = seq & 0x7f;
  const packed = pack(raw);
  const checkInput = new Uint8Array(1 + packed.length);
  checkInput[0] = s;
  checkInput.set(packed, 1);
  const [a, b] = fletcher(checkInput);
  const payload = new Uint8Array(1 + packed.length + 2);
  payload[0] = s;
  payload.set(packed, 1);
  payload[payload.length - 2] = a;
  payload[payload.length - 1] = b;
  return buildFrame(KIND.CHECKED, payload);
}

/** Sync frame (09 01 advertises confirm support). */
export function buildSyncFrame(advertiseConfirm = true): Uint8Array {
  return advertiseConfirm ? buildFrame(KIND.SYNC, new Uint8Array([0x01])) : buildFrame(KIND.SYNC);
}

/** Control frame with a single 7-bit seq byte (07, 0B, 0E). */
export function buildControlFrame(kind: number, seq: number): Uint8Array {
  return buildFrame(kind, new Uint8Array([seq & 0x7f]));
}

export function seqDiff(a: number, b: number): number {
  return (a - b + 128) & 0x7f;
}

export function parseCredit(payload: Uint8Array): number {
  return (payload[0] & 0x7f) | ((payload[1] & 0x7f) << 7) | ((payload[2] & 0x7f) << 14);
}
