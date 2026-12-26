// A NAM model or an IR as the pedal stores it (firmware/drivers/slots.c): a header of 72 bytes, then its data.
import { crc32 } from "./presetImage";

export type SlotKind = "nam" | "ir";
export const SLOT_HEAD = 72;
/** What the pedal takes in one upload. */
const IMAGE_MAX = 16512;

export interface SlotHead {
  name: string;
  /** Of its data, without the header: the same model has the same ones on any pedal. */
  length: number;
  crc: number;
}

/** Where slot `n` (1…200; over 100 from build 186) is. */
export function slotOffset(kind: SlotKind, n: number): number {
  const [size, first, second, third] = kind === "nam" ? [0x4000, 0xee0000, 0x200000, 0x430000] : [0x8000, 0xf08000, 0x2a0000, 0x4f8000];
  const i = n - 1;
  if (i >= 100) return (kind === "nam" ? 0x900000 : 0xa90000) + (i - 100) * size;
  return i < 10 ? first + i * size : i < 50 ? second + (i - 10) * size : third + (i - 50) * size;
}

/** null: nothing of that kind there. */
export function readSlotHead(kind: SlotKind, b: Uint8Array): SlotHead | null {
  if (b.length < SLOT_HEAD) return null;
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const length = v.getUint32(12, true);
  if (v.getUint32(0, true) !== 0x4253534f || v.getUint32(4, true) !== 1 || v.getUint32(8, true) !== (kind === "nam" ? 1 : 2)) return null;
  if (!length || length > IMAGE_MAX - SLOT_HEAD) return null;
  const name = b.subarray(24, 71);
  const end = name.indexOf(0);
  return { name: new TextDecoder().decode(end < 0 ? name : name.subarray(0, end)), length, crc: v.getUint32(16, true) };
}

/** The header of a whole image; null: damaged, or of another kind. */
export function checkSlotImage(kind: SlotKind, b: Uint8Array): SlotHead | null {
  const head = readSlotHead(kind, b);
  return head && b.length === SLOT_HEAD + head.length && crc32(b.subarray(SLOT_HEAD)) === head.crc ? head : null;
}
