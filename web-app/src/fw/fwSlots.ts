// Custom firmware: Model / Variant (v37). A slot named "Model | Variant" is one variant of Model; any
// other name is a model of its own, as is the USB upload. Models are listed in the order of their first slot,
// variants in slot order. Mirrors open-stomp-firmware main.c (pk_groups, pk_rows_in); presets still store the slot.

export const SEP = " | ";

/** The picker's value for the last USB upload, on a pedal with 100 slots or more (build 186: the slots after
 * the 100th are values 101 on, so older presets keep theirs). */
export const USB_VALUE = 100;
export const usbEntry = (count: number) => Math.min(count, USB_VALUE);
/** Slot (0..) to the picker's value, and back (null: the USB upload). */
export const slotEntry = (slot: number) => (slot < USB_VALUE ? slot : slot + 1);
export const entrySlot = (entry: number, count: number) => (entry === usbEntry(count) ? null : entry > USB_VALUE ? entry - 1 : entry);

export interface Variant {
  /** The picker's value: a slot (slotEntry), or usbEntry for the last USB upload. */
  entry: number;
  /** The USB upload. */
  usb?: boolean;
  /** The whole name. */
  name: string;
  /** The part after " | " (a plain name: all of it). */
  variant: string;
}

export interface Model {
  name: string;
  /** Named "Model | Variant" (a plain name or the USB upload: false, one variant). */
  grouped: boolean;
  variants: Variant[];
}

/** The model part's length: up to the first " | ", else all of it. */
const modelLen = (s: string) => {
  const i = s.indexOf(SEP);
  return i < 0 ? s.length : i;
};
export const modelPart = (s: string) => s.slice(0, modelLen(s));
export const variantPart = (s: string) => (s.includes(SEP) ? s.slice(modelLen(s) + SEP.length) : s);
export const isGrouped = (s: string) => s.includes(SEP);

/** The models among the slots (and the USB upload, when there is one, last). */
export function models(slots: (string | null)[], usb?: string | null): Model[] {
  const out: Model[] = [];
  slots.forEach((name, slot) => {
    if (!name) return;
    const entry = slotEntry(slot);
    const v: Variant = { entry, name, variant: variantPart(name) };
    const m = isGrouped(name) ? out.find((g) => g.grouped && g.name === modelPart(name)) : undefined;
    if (m) m.variants.push(v);
    else out.push({ name: isGrouped(name) ? modelPart(name) : name, grouped: isGrouped(name), variants: [v] });
  });
  if (usb) out.push({ name: `USB: ${usb}`, grouped: false, variants: [{ entry: usbEntry(slots.length), name: usb, variant: usb, usb: true }] });
  return out;
}

/** Where an entry is: [model, variant] indices, or null. */
export function locate(list: Model[], entry: number): [number, number] | null {
  for (let g = 0; g < list.length; g++) {
    const v = list[g].variants.findIndex((x) => x.entry === entry);
    if (v >= 0) return [g, v];
  }
  return null;
}

/**
 * The entry to select for model g, from the current entry: the variant with the same name if the new model has
 * it (the same mic on another cab), else the same position, else the first (pk_rows_in).
 */
export function switchModel(list: Model[], current: number | null, g: number): number {
  const target = list[g];
  const at = current == null ? null : locate(list, current);
  if (at && !list[at[0]].variants[at[1]].usb) {
    const cv = list[at[0]].variants[at[1]].variant;
    const same = target.variants.find((x) => isGrouped(x.name) && x.variant === cv);
    if (same) return same.entry;
  }
  const pos = at ? at[1] : 0;
  return target.variants[pos < target.variants.length ? pos : 0].entry;
}
