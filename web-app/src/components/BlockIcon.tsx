import {
  ArrowsInLineVerticalIcon,
  ArrowsSplitIcon,
  BroadcastIcon,
  CassetteTapeIcon,
  ArrowsInIcon,
  PlugIcon,
  FootprintsIcon,
  LightningIcon,
  MetronomeIcon,
  RepeatIcon,
  SlidersIcon,
  SpeakerHifiIcon,
  WaveSineIcon,
} from "@phosphor-icons/react";
import type { ComponentType } from "react";
import type { ModuleKey } from "../fw/types";

type IconProps = { size?: number; weight?: "bold"; "aria-hidden"?: "true" };

const LAYERS = [[7, 17], [4, 12, 20], [12]].map((ys, i) => ys.map((y) => [4 + 8 * i, y] as const));

/** NAM: a small neural network. */
function NetworkIcon({ size, "aria-hidden": hidden }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden={hidden}>
      <path
        d={LAYERS.slice(1)
          .flatMap((to, i) => LAYERS[i].flatMap(([x, y]) => to.map(([a, b]) => `M${x} ${y}L${a} ${b}`)))
          .join("")}
        stroke="currentColor"
        strokeWidth={1.3}
      />
      {LAYERS.flat().map(([x, y]) => (
        <circle key={`${x} ${y}`} cx={x} cy={y} r={2.7} fill="currentColor" />
      ))}
    </svg>
  );
}

/** IR: the sound of an impulse, dying away. */
function ImpulseIcon({ size, "aria-hidden": hidden }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden={hidden}>
      <path
        d={[3, 9.5, 7, 4.5, 5.5, 2.5, 1].map((h, i) => `M${3 + 3 * i} ${12 - h}V${12 + h}`).join("")}
        stroke="currentColor"
        strokeWidth={2}
        strokeLinecap="round"
      />
    </svg>
  );
}

const ICONS: Record<ModuleKey, ComponentType<IconProps>> = {
  gate: ArrowsInLineVerticalIcon,
  odfx: LightningIcon,
  amp: NetworkIcon,
  cab: ImpulseIcon,
  eq: SlidersIcon,
  mod: WaveSineIcon,
  delay: RepeatIcon,
  reverb: BroadcastIcon,
  wah: FootprintsIcon,
  split: ArrowsSplitIcon,
  ampsim: SpeakerHifiIcon,
  comp: ArrowsInIcon,
  loop: CassetteTapeIcon,
  drum: MetronomeIcon,
  di: PlugIcon,
};

export default function BlockIcon({ module, size = 22 }: { module: ModuleKey; size?: number }) {
  const Icon = ICONS[module];
  return <Icon size={size} weight="bold" aria-hidden="true" />;
}
