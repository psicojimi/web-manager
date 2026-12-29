import { typeChoicesForBlock } from "../fw/fwFx";
import BlockIcon from "./BlockIcon";
import { Pedal } from "./Pedal";
import { ADD_KINDS, CHAIN_MAX, instBlock, kindOf, ROW_MAX, type InstId } from "../fw/fwParams";
import { fwSet, setSelectedBlock, useFwStore } from "../store/fwStore";
import { laneList, type Lane, type useChain } from "../ui/chain";
import EffectSearch, { type EffectOption } from "./EffectSearch";
import { inEngine } from "../engine/engineLink";

/** The single app: what a "+" offers. Every effect and every block without effects of its own, each once: a new block at
 * the end of the chain (or of a Split's row). A fixed chain takes none: picking changes the block it has. */
export function AddBlock({ chain, lane, onClose }: { chain: ReturnType<typeof useChain>; lane: Lane; onClose: () => void }) {
  const fxModules = useFwStore((s) => s.fxModules);
  const fxLoaded = useFwStore((s) => s.fxLoaded);
  const { order, free, lanes } = chain;
  const full = order.length >= CHAIN_MAX;
  const rowFull = lane !== 0 && laneList(lanes, lane).length >= ROW_MAX;
  const addable = chain.addOptions(lane);
  const options: EffectOption[] = ADD_KINDS.flatMap((b) => {
    const choices = b.type ? typeChoicesForBlock(b.kind, b.type.labels, fxModules, null, fxLoaded).filter((c) => !c.missing) : [];
    const group = { label: b.name, module: b.module };
    const slot = addable.find((o) => o.kind === b.kind);
    const why = !free ? undefined : full ? "Chain full" : rowFull ? "Row full" : slot?.disabled ? (slot.max > 1 ? "No more of this kind" : "Already in the chain") : undefined;
    const one = (label: string, c: (typeof choices)[number] | null): EffectOption => ({
      label,
      group,
      about: c?.module?.about,
      words: [c?.module?.tags, c?.module?.about, c?.module?.author, b.name],
      pedal: <Pedal kind={b.kind} module={c?.module} fallback={<BlockIcon module={b.module} />} />,
      note: why,
      disabled: why != null,
      pick: () => chain.add(b.kind, lane, c?.value),
    });
    if (free) {
      if (!slot) return [];
      return choices.length ? choices.map((c) => one(c.label, c)) : [one(b.name, null)];
    }
    const has = order.find((x) => kindOf(x) === b.kind);
    if (!has) return [];
    return choices.map((c) => ({
      ...one(c.label, c),
      pick: () => {
        const { type, on } = instBlock(has);
        fwSet(type!.key, c.value);
        if (on) fwSet(on, 1);
        setSelectedBlock(has);
      },
    }));
  });
  const notice = !free
    ? "A fixed chain takes no new blocks: picking an effect changes its block."
    : full
      ? `The chain is full (${CHAIN_MAX} of ${CHAIN_MAX}): take a block out to add another. To change an effect, tap its name in its block.`
      : rowFull
        ? "This row is full: take a block out of it to add another."
        : undefined;
  return <EffectSearch title={lane ? `Add to row ${lane === 1 ? "A" : "B"}` : "Add a block"} notice={notice} options={options} onClose={onClose} />;
}

/** Every effect of every block: into the open block when it takes it, as a new block, or into the chain's block of that
 * kind when no more can be added. */
export default function AllEffects({ chain, onClose }: { chain: ReturnType<typeof useChain>; onClose: () => void }) {
  const fxModules = useFwStore((s) => s.fxModules);
  const fxLoaded = useFwStore((s) => s.fxLoaded);
  const { order, activeId, names, free } = chain;
  const addable = chain.addOptions(0);
  const options: EffectOption[] = ADD_KINDS.flatMap((b) => {
    if (!b.type) return [];
    const room = free && order.length < CHAIN_MAX && addable.some((o) => o.kind === b.kind && !o.disabled);
    const open = activeId && kindOf(activeId) === b.kind ? activeId : null;
    const other: InstId | null = open ?? (room ? null : (order.find((x) => kindOf(x) === b.kind) ?? null));
    const choices = typeChoicesForBlock(b.kind, b.type.labels, fxModules, null, fxLoaded).filter((c) => !c.missing);
    return choices.flatMap((c) => {
      const base = { label: c.label, about: c.module?.about, words: [c.module?.tags, c.module?.about, c.module?.author, b.name], pedal: <Pedal kind={b.kind} module={c.module} fallback={<BlockIcon module={b.module} />} /> };
      const out: EffectOption[] = [];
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
