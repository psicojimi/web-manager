import { typeChoicesForBlock } from "../fw/fwFx";
import BlockIcon from "./BlockIcon";
import { Pedal } from "./Pedal";
import { ADD_KINDS, CHAIN_MAX, instBlock, kindMax, kindOf, type InstId } from "../fw/fwParams";
import { fwSet, setSelectedBlock, useFwStore } from "../store/fwStore";
import type { useChain } from "../ui/chain";
import EffectSearch, { type EffectOption } from "./EffectSearch";
import { inEngine } from "../engine/engineLink";

/** Every effect of every block: into the open block when it takes it, as a new block, or into the chain's block of that
 * kind when no more can be added. */
export default function AllEffects({ chain, onClose }: { chain: ReturnType<typeof useChain>; onClose: () => void }) {
  const fxModules = useFwStore((s) => s.fxModules);
  const fxLoaded = useFwStore((s) => s.fxLoaded);
  const { order, activeId, names, free } = chain;
  const addable = chain.addOptions(0);
  const options: EffectOption[] = ADD_KINDS.flatMap((b) => {
    // (the DI has no types: one entry of its own, where one can be added)
    if (inEngine && b.kind === "di") {
      const slot = free ? addable.find((o) => o.kind === "di") : undefined;
      if (!slot) return [];
      const why = order.length >= CHAIN_MAX ? "Chain full" : slot.disabled ? "One per chain" : undefined;
      return [{ label: "DI", words: ["di", "direct", "dry"], pedal: <Pedal kind={b.kind} fallback={<BlockIcon module={b.module} />} />, note: why, disabled: why != null, pick: () => chain.add("di", 0) }];
    }
    if (!b.type) return [];
    const room = free && order.length < CHAIN_MAX && addable.some((o) => o.kind === b.kind && !o.disabled);
    const open = activeId && kindOf(activeId) === b.kind ? activeId : null;
    const other: InstId | null = open ?? (room ? null : (order.find((x) => kindOf(x) === b.kind) ?? null));
    const choices = typeChoicesForBlock(b.kind, b.type.labels, fxModules, null, fxLoaded).filter((c) => !c.missing);
    return choices.flatMap((c) => {
      const base = { label: c.label, about: c.module?.about, words: [c.module?.tags, c.module?.about, c.module?.author, b.name], pedal: <Pedal kind={b.kind} module={c.module} fallback={<BlockIcon module={b.module} />} /> };
      const out: EffectOption[] = [];
      // the single app: each effect once, a new block; only a fixed chain, which takes none, changes the one it has
      if (inEngine) {
        const replace = (id: InstId) => () => {
          const { type, on } = instBlock(id);
          fwSet(type!.key, c.value);
          if (on) fwSet(on, 1);
          setSelectedBlock(id);
        };
        if (!free) {
          const has = order.find((x) => kindOf(x) === b.kind);
          return has ? [{ ...base, pick: replace(has) }] : [];
        }
        const slot = addable.find((o) => o.kind === b.kind);
        if (!slot) return [];
        const why = order.length >= CHAIN_MAX ? "Chain full" : slot.disabled ? "No more of this kind" : undefined;
        return [{ ...base, note: why, disabled: why != null, pick: () => chain.add(b.kind, 0, c.value) }];
      }
      if (other)
        out.push({
          ...base,
          note: `Replace ${names[other]}`,
          pick: () => {
            const { type, on } = instBlock(other);
            fwSet(type!.key, c.value);
            if (on) fwSet(on, 1);
            setSelectedBlock(other);
          },
        });
      if (room) out.push({ ...base, note: `New ${b.name}`, pick: () => chain.add(b.kind, 0, c.value) });
      return out;
    });
  });
  return <EffectSearch options={options} onClose={onClose} />;
}
