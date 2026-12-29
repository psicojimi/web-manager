import { inEngine } from "../engine/engineLink";
import { PHONE, useMedia } from "../ui/hooks";
import { MagnifyingGlassIcon, PlusIcon, TrashIcon } from "@phosphor-icons/react";
import AllEffects, { AddBlock } from "./AllEffects";
import { memo, useCallback, useEffect, useRef, useState } from "react";
import { meterFrac, parseLvb } from "../fw/fwLevels";
import { CHAIN_MAX, instBlock, ROW_MAX, type InstId } from "../fw/fwParams";
import { chainAction, num, setBlockOn, setBlockOpen, setSelectedBlock, useFwField, useFwStore } from "../store/fwStore";
import { blockSummary, laneList, type Chain, type Lane } from "../ui/chain";
import { DragGhost, useChainDrag } from "./chainDrag";
import BlockIcon from "./BlockIcon";
import { BlockPedal } from "./Pedal";
import Sheet, { ConfirmSheet } from "./Sheet";
import { pasteBlock, useClip } from "../fw/blockClip";

function TileLevel({ id }: { id: InstId }) {
  const out = parseLvb(useFwField("lvb"))?.get(id)?.[1];
  if (out == null) return null;
  return (
    <span className="tile-level" aria-hidden="true">
      <span style={{ width: `${meterFrac(out) * 100}%` }} />
    </span>
  );
}

interface TileProps {
  id: InstId;
  name: string;
  caption: string;
  on: boolean;
  active: boolean;
  movable: boolean;
  /** While a block is dragged: this one, or where it would go. */
  drag: string;
  onPress: (id: InstId, e: React.PointerEvent) => void;
  onOpen: (id: InstId) => void;
}

/** A block in the chain. (memo: turning a knob draws only the tile it changes) */
const Tile = memo(function Tile({ id, name, caption, on, active, movable, drag, onPress, onOpen }: TileProps) {
  const b = instBlock(id);
  return (
    <div
      data-id={id}
      data-module={b.module}
      className={`node ${on ? "node-on" : ""} ${active ? "node-active" : ""} ${movable ? "node-movable" : ""} ${drag}`}
      onPointerDown={(e) => onPress(id, e)}
    >
      <button className="tile" aria-pressed={active} aria-label={`${name}, ${on ? "on" : "off"}`} onClick={() => onOpen(id)}>
        <BlockPedal
          id={id}
          name={name}
          on={on}
          full
          fallback={
            <>
              <BlockIcon module={b.module} />
              <span className="tile-name">{name}</span>
            </>
          }
        />
        <TileLevel id={id} />
      </button>
      {b.on && (
        <button
          className="tile-led"
          aria-label={`Turn ${name} ${on ? "off" : "on"}`}
          title={on ? "Turn off" : "Turn on"}
          onPointerDown={(e) => e.stopPropagation()}
          onClick={() => setBlockOn(b.on, !on)}
        />
      )}
      <span className="node-caption">{caption}</span>
    </div>
  );
});

export default function SignalChain({ chain }: { chain: Chain }) {
  const { f, free, lanes, order, names, activeId } = chain;
  const nam = useFwStore((s) => s.namSlots);
  const ir = useFwStore((s) => s.irSlots);
  const fxModules = useFwStore((s) => s.fxModules);
  const fxLoaded = useFwStore((s) => s.fxLoaded);
  const connected = useFwStore((s) => s.connected);
  const clip = useClip();
  const phone = useMedia(PHONE);

  const root = useRef<HTMLDivElement>(null);
  const [searching, setSearching] = useState(false);
  const [adding, setAdding] = useState<Lane | null>(null);
  const [clearing, setClearing] = useState(false);
  const { drag, press, dragged, mark } = useChainDrag(chain, root);
  // keep the block being edited in sight
  useEffect(() => {
    const el = root.current!;
    const tile = el.querySelector<HTMLElement>(`[data-id="${activeId}"]`);
    if (!tile) return;
    const a = el.getBoundingClientRect();
    const b = tile.getBoundingClientRect();
    if (b.left < a.left + 24 || b.right > a.right - 24)
      el.scrollBy({ left: b.left + b.width / 2 - a.left - a.width / 2, behavior: "smooth" });
  }, [activeId, order.length]);

  const open = useCallback((id: InstId) => {
    if (dragged.current) return;
    setSelectedBlock(id);
    setBlockOpen(true);
  }, [dragged]);

  const tile = (id: InstId) => {
    const b = instBlock(id);
    return (
      <Tile
        key={id}
        id={id}
        name={names[id]}
        // the effect's own name (the Gate's own one says its threshold elsewhere)
        caption={id === "gate" && !num(f, "gate_type") ? "Noise Gate" : blockSummary(id, f, nam, ir, fxModules, fxLoaded) || names[id]}
        on={b.on ? (num(f, b.on) ?? 1) > 0.5 : true}
        // (the single app on a phone, where the block opens on its own page: none stays marked in the chain)
        active={id === activeId && !(inEngine && phone)}
        movable={free}
        drag={mark(id)}
        onPress={press}
        onOpen={open}
      />
    );
  };

  const addButton = (lane: Lane) => (
    <button
      className="add-tile"
      // (the single app: with the chain full it opens all the same, and says why)
      disabled={!connected || (!inEngine && chain.full)}
      title={chain.full ? `A chain holds ${CHAIN_MAX} blocks at most` : "Add a block"}
      aria-label={lane ? `Add a block to row ${lane === 1 ? "A" : "B"}` : "Add a block"}
      onClick={() => setAdding(lane)}
    >
      <PlusIcon size={18} weight="bold" />
    </button>
  );

  const at = lanes.main.indexOf("split");
  const before = at < 0 ? lanes.main : lanes.main.slice(0, at + 1);
  const after = at < 0 ? [] : lanes.main.slice(at + 1);

  return (
    <section className={`chain ${chain.split ? "chain-split" : ""}`} aria-label="Signal chain">
      <header className="chain-head">
        <h2>Signal chain</h2>
        {free && (
          <span className="chain-hint">
            {order.length}/{CHAIN_MAX}
            <span className="for-mouse"> · Drag to reorder</span>
            <span className="for-touch"> · Hold to move</span>
          </span>
        )}
        <div className="chain-tools">
          {/* (also in a preset without that block: it is added) */}
          {clip && (
            <button className="btn btn-quiet paste-block" disabled={!connected} title="Undo takes it back" onClick={() => pasteBlock(chain)}>
              Paste {clip.name}
            </button>
          )}
          {inEngine ? (
            <button className="icon-btn" aria-label="Add an effect or block" title="Add an effect or block" disabled={!connected} onClick={() => setAdding(0)}>
              <PlusIcon size={17} weight="bold" />
            </button>
          ) : (
            <button className="icon-btn" aria-label="Search all effects" title="Search all effects" disabled={!connected} onClick={() => setSearching(true)}>
              <MagnifyingGlassIcon size={17} />
            </button>
          )}
          {free && order.length > 0 && (
            <button className="icon-btn" aria-label="Clear the chain" title="Clear the chain" disabled={!connected} onClick={() => setClearing(true)}>
              <TrashIcon size={17} />
            </button>
          )}
          <div className="segmented" role="radiogroup" aria-label="Chain mode">
            {(["fixed", "free"] as const).map((m) => (
              <button
                key={m}
                role="radio"
                aria-checked={free === (m === "free")}
                disabled={!connected}
                title={m === "free" ? "Any blocks, in any order" : "The pedal's eight blocks in their usual order"}
                onClick={() => free !== (m === "free") && chainAction(m)}
              >
                {m === "free" ? "Free" : "Fixed"}
              </button>
            ))}
          </div>
        </div>
      </header>

      <div className="chain-scroll" ref={root}>
        <div className={`chain-row ${drag ? "chain-dragging" : ""}`}>
          <span className="jack">IN</span>
          {before.map(tile)}
          {at >= 0 && (
            <div className="lanes">
              {([1, 2] as const).map((l) => (
                <div key={l} data-lane={l} className={`lane ${drag && drag.drop.lane === l ? "lane-target" : ""}`}>
                  <span className="lane-name">{l === 1 ? "A" : "B"}</span>
                  {laneList(lanes, l).map(tile)}
                  {free && laneList(lanes, l).length < ROW_MAX && addButton(l)}
                </div>
              ))}
            </div>
          )}
          {after.map(tile)}
          {free && addButton(0)}
          <span className="jack">OUT</span>
        </div>
      </div>

      <DragGhost drag={drag} name={drag ? names[drag.id] : ""} />

      {searching && <AllEffects chain={chain} onClose={() => setSearching(false)} />}
      {adding != null && inEngine && <AddBlock chain={chain} lane={adding} onClose={() => setAdding(null)} />}
      {adding != null && !inEngine && (
        <Sheet title={adding ? `Add to row ${adding === 1 ? "A" : "B"}` : "Add a block"} onClose={() => setAdding(null)}>
          <div className="add-grid">
            {chain.addOptions(adding).map((o) => (
              <button
                key={o.kind}
                className="add-option"
                data-module={o.module}
                disabled={o.disabled}
                onClick={() => {
                  chain.add(o.kind, adding);
                  setAdding(null);
                }}
              >
                <span className="badge">
                  <BlockIcon module={o.module} />
                </span>
                <span>{o.name}</span>
                <small>{o.disabled ? "In use" : o.max > 1 ? `${o.used} of ${o.max}` : "One per chain"}</small>
              </button>
            ))}
          </div>
        </Sheet>
      )}
      {clearing && (
        <ConfirmSheet
          title="Clear the chain?"
          text="Every block is taken out of this preset's chain. The saved preset stays as it is until you save."
          yes="Clear chain"
          onYes={() => chainAction("clear")}
          onClose={() => setClearing(false)}
        />
      )}
    </section>
  );
}
