import { INSTANCES, type InstId } from "./fwParams";

export function num(fields: Record<string, string>, key: string): number | null {
  const t = fields[key];
  if (t == null) return null;
  const v = Number.parseFloat(t);
  return Number.isFinite(v) ? v : null;
}

export function isFreeChain(fields: Record<string, string>): boolean {
  return (num(fields, "chain_free") ?? 0) > 0.5;
}

export function chainOrder(fields: Record<string, string>): InstId[] {
  const free = isFreeChain(fields);
  return INSTANCES.map((id, i) => ({
    id,
    i,
    pos: num(fields, `pos_${id}`) ?? (i < 8 ? i : -1),
  }))
    .filter((x) => (free || x.id === "wah" ? x.pos >= -0.5 : x.i < 8))
    .sort((a, b) => a.pos - b.pos || a.i - b.i)
    .map((x) => x.id);
}

export function chainRows(
  fields: Record<string, string>,
  order: InstId[]
): Partial<Record<InstId, 0 | 1 | 2>> {
  const out: Partial<Record<InstId, 0 | 1 | 2>> = {};
  if (!order.includes("split")) return out;
  for (const id of order) {
    const r = Math.round(num(fields, `row_${id}`) ?? 0);
    if (id !== "split" && (r === 1 || r === 2)) out[id] = r;
  }
  return out;
}
