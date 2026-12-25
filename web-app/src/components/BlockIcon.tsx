import {
  ArrowsInLineVerticalIcon,
  ArrowsSplitIcon,
  BroadcastIcon,
  CassetteTapeIcon,
  FootprintsIcon,
  LightningIcon,
  MetronomeIcon,
  RadioIcon,
  RepeatIcon,
  SlidersIcon,
  SpeakerHifiIcon,
  WaveSineIcon,
} from "@phosphor-icons/react";
import type { ModuleKey } from "../fw/types";

const ICONS: Record<ModuleKey, typeof RadioIcon> = {
  gate: ArrowsInLineVerticalIcon,
  odfx: LightningIcon,
  amp: RadioIcon,
  cab: SpeakerHifiIcon,
  eq: SlidersIcon,
  mod: WaveSineIcon,
  delay: RepeatIcon,
  reverb: BroadcastIcon,
  wah: FootprintsIcon,
  split: ArrowsSplitIcon,
  loop: CassetteTapeIcon,
  drum: MetronomeIcon,
};

export default function BlockIcon({ module, size = 22 }: { module: ModuleKey; size?: number }) {
  const Icon = ICONS[module];
  return <Icon size={size} weight="bold" aria-hidden="true" />;
}
