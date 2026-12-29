import { memo, useEffect, useRef, useSyncExternalStore, type ReactNode } from "react";
import { findInstalledModule, isInstalledNum, knobKey, knobParam, type FxModuleInfo } from "../fw/fwFx";
import { keptSkin, subscribeSkins, wantSkin } from "../fw/fwSkin";
import { instBlock, kindOf, type InstId, type KindId } from "../fw/fwParams";
import { DI_ART_BUILD, factoryArtIndex, ICON, parseArt, parseSkin, PEDAL_H, renderPedal, TILE_H, TILE_W, type PedalLook } from "../skin/pedal";
import { inEngine } from "../engine/engineLink";
import { askPedal, useFwField, useFwStore } from "../store/fwStore";

const ICONS: Partial<Record<KindId, number>> = {
  gate: ICON.GATE,
  drive: ICON.OD,
  amp: ICON.NAM,
  cab: ICON.IR,
  eq: ICON.EQ,
  mod: ICON.MOD,
  delay: ICON.DLY,
  rev: ICON.REV,
  wah: ICON.WAH,
  ampsim: ICON.AMP,
  comp: ICON.CMP,
  // (only the single app has the DI: the current one stays as it is)
  ...(inEngine ? { di: ICON.DI } : {}),
};
const TAGS: Record<number, string> = Object.fromEntries(Object.entries(ICON).map(([tag, n]) => [n, tag]));

/** The plate's short name, as the pedal writes it: a copy keeps two letters and its number. */
function plate(icon: number, name: string) {
  const n = /\s(\d+)$/.exec(name)?.[1];
  const tag = TAGS[icon];
  if (!n || n === "1") return tag;
  return n === "10" ? `${tag[1] ?? tag[0]}10` : `${tag.slice(0, 2)}${n}`;
}

interface Props {
  kind: KindId;
  /** The block's name ("Delay 2"), for the plate. */
  name?: string;
  /** The installed module the block is set to, if it is. */
  module?: FxModuleInfo | null;
  on?: boolean;
  /** The small view (phones, the strip, lists); the full one has knobs and the footswitch. */
  compact?: boolean;
  /** The first two knobs, 0..100. */
  knob1?: number | null;
  knob2?: number | null;
  /** Shown until the pedal has sent the look (or if it can't). */
  fallback: ReactNode;
}

/** A block drawn as the pedal's CUSTOM style draws it (compact view). */
export const Pedal = memo(function Pedal({ kind, name = "", module, on = true, compact = true, knob1 = 50, knob2 = 50, fallback }: Props) {
  const icon = ICONS[kind];
  const connected = useFwStore((s) => s.connected);
  // (an installed effect's skin is asked for by its place in the list: only once the list is the pedal's)
  const listed = useFwStore((s) => s.fxLoaded);
  // (an older firmware has no art for the DI: not asked, one command less for the pedal)
  const noArt = useFwStore((s) => icon === ICON.DI && Number(/build (\d+)/.exec(s.version ?? "")?.[1] ?? 0) < DI_ART_BUILD);
  const own = module && isInstalledNum(module.val) ? module : null;
  const ownKey = own ? `${own.id ?? own.num}` : null;
  const artKey = icon == null ? null : `f${factoryArtIndex(icon)}`;
  const mine = useSyncExternalStore(subscribeSkins, () => (ownKey ? keptSkin(ownKey) : undefined));
  const factory = useSyncExternalStore(subscribeSkins, () => (artKey ? keptSkin(artKey) : undefined));
  // (an installed effect without a skin looks like its kind)
  const needFactory = !own || (mine != null && !mine.skin);
  useEffect(() => {
    if (!connected) return;
    const ask = (line: string, end: (l: string) => boolean) => askPedal(line, end, true);
    if (own && ownKey && listed) wantSkin(ownKey, `${own.index}`, ask);
    if (needFactory && artKey && !noArt) wantSkin(artKey, artKey, ask);
  }, [connected, listed, own, ownKey, needFactory, artKey, noArt]);

  const skin = mine?.skin ? mine.skin : "";
  const art = skin ? mine!.art : needFactory ? (factory?.art ?? "") : "";
  const ready = icon != null && (skin || art) !== "";

  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const ctx = canvas.current?.getContext("2d", { willReadFrequently: true }); // (drawn by the CPU: WebKit can lose an accelerated one)
    if (!ctx || !ready) return;
    const look: PedalLook = {
      icon: icon!,
      id: plate(icon!, name),
      on,
      plain: inEngine,
      compact,
      knobs: [knob1, knob2],
      skin: skin ? parseSkin(skin) : null,
      art: art ? parseArt(art) : null,
    };
    ctx.putImageData(new ImageData(renderPedal(look) as Uint8ClampedArray<ArrayBuffer>, TILE_W, TILE_H), 0, 0);
  }, [ready, icon, name, on, compact, knob1, knob2, skin, art]);

  if (!ready) return <>{fallback}</>;
  const drawn = <canvas ref={canvas} className="pedal" width={TILE_W} height={compact ? PEDAL_H.compact + 10 : TILE_H} aria-hidden="true" />;
  // (the single app: one that is off is seen through, with a label: a dark skin doesn't look off)
  // (always in the span, so switching it doesn't make a new, empty canvas)
  return inEngine ? <span className={on ? "pedal-on" : "pedal-off"}>{drawn}</span> : drawn;
});

/** The full view where there's room for it (a tablet), else the compact one. */
const ROOMY = "(min-width: 700px) and (min-height: 600px)";
const watchRoom = (l: () => void) => {
  const q = window.matchMedia(ROOMY);
  q.addEventListener("change", l);
  return () => q.removeEventListener("change", l);
};
export const useRoomy = () => useSyncExternalStore(watchRoom, () => window.matchMedia(ROOMY).matches);

/** The pedal of a block of the chain, as it is set now. */
export function BlockPedal({ id, name, on, full = false, fallback }: { id: InstId; name: string; on: boolean; full?: boolean; fallback: ReactNode }) {
  const modules = useFwStore((s) => s.fxModules);
  const roomy = useRoomy();
  const b = instBlock(id);
  const type = Math.round(Number(useFwField(b.type?.key ?? "") ?? 0)) || 0;
  const module = b.type ? findInstalledModule(b.kind, modules, type) : null;
  const params = module && isInstalledNum(module.val) ? module.knobs.map((k, j) => knobParam(k, knobKey(id, j))) : b.params(type);
  const [p1, p2] = params.filter((p) => p.fmt !== "list" && p.fmt !== "onoff");
  const pct = (v: string | undefined, p: typeof p1) =>
    p && p.hi > p.lo ? Math.round(Math.max(0, Math.min(1, (Number(v ?? p.lo) - p.lo) / (p.hi - p.lo))) * 100) : null;
  const k1 = pct(useFwField(p1?.key ?? ""), p1);
  const k2 = pct(useFwField(p2?.key ?? ""), p2);
  return <Pedal kind={kindOf(id)} name={name} module={module} on={on} compact={!(full && roomy && !inEngine)} knob1={k1} knob2={k2} fallback={fallback} />;
}
