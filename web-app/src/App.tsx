import { inEngine } from "./engine/engineLink";
import { onMac } from "./desktop/tauri";
import { MacPanel } from "./views/Mac";
import {
  BatteryHighIcon,
  BooksIcon,
  BatteryLowIcon,
  CassetteTapeIcon,
  DownloadSimpleIcon,
  FadersIcon,
  GaugeIcon,
  GearSixIcon,
  MetronomeIcon,
  MonitorIcon,
  PlugIcon,
  StackIcon,
  ToolboxIcon,
  WaveformIcon,
} from "@phosphor-icons/react";
import { useEffect, useRef, useState } from "react";
import { downloadDebugLog } from "./ble/debugLog";
import { applyPwaUpdate, usePwaState } from "./pwa";
import { clearError, setBrowsing, setSettingsSection, setTab, useFwField, useFwStore, type FwTab } from "./store/fwStore";
import { MidiLayer } from "./midi/Midi";
import { PHONE, SIDEBAR, useMedia } from "./ui/hooks";
import { PedalSheet, STATUS_LABELS, Welcome } from "./views/Connect";
import { LeaveSheet, PresetList, PresetsView } from "./views/Presets";
import { LibraryView } from "./views/Library";
import { LiveView } from "./views/Live";
import { TransferBar } from "./views/TransferBar";
import { clearClipNote, useClipNote } from "./fw/blockClip";
import { ScreenView } from "./views/Screen";
import { SettingsView } from "./views/Settings";
import { BlockBar, SoundView } from "./views/Sound";
import { DrumsView, LooperView, MixerView, TunerView } from "./views/Tools";

const VIEWS: Record<FwTab, () => React.ReactNode> = {
  sound: SoundView,
  presets: PresetsView,
  tuner: TunerView,
  looper: LooperView,
  drums: DrumsView,
  mixer: MixerView,
  screen: ScreenView,
  settings: SettingsView,
  library: LibraryView,
};

type Page = { id: FwTab; label: string; Icon: typeof WaveformIcon };
const SOUND: Page = { id: "sound", label: "Sound", Icon: WaveformIcon };
const PRESETS: Page = { id: "presets", label: "Presets", Icon: StackIcon };
const MIXER: Page = { id: "mixer", label: "Mixer", Icon: FadersIcon };
const SETTINGS: Page = { id: "settings", label: "Settings", Icon: GearSixIcon };
const LIBRARY: Page = { id: "library", label: "Library", Icon: BooksIcon };
const SCREEN: Page = { id: "screen", label: "Screen", Icon: MonitorIcon };
const TOOLS: Page[] = [
  { id: "tuner", label: "Tuner", Icon: GaugeIcon },
  { id: "looper", label: "Looper", Icon: CassetteTapeIcon },
  { id: "drums", label: "Drums", Icon: MetronomeIcon },
];
const isTool = (t: FwTab) => TOOLS.some((x) => x.id === t);

/** What is running on the pedal now, page by page: a dot on its button. */
function useRunning(): (id: FwTab) => "rec" | "on" | null {
  const tuner = useFwField("tuner");
  const drums = useFwField("drums");
  const loop = useFwField("loop");
  return (id) => {
    if (id === "tuner") return tuner === "1" ? "on" : null;
    if (id === "drums") return drums === "1" ? "on" : null;
    if (id === "looper") return loop === "rec" || loop === "dub" ? "rec" : loop === "play" ? "on" : null;
    return null;
  };
}

function TopBar({ tab, editing }: { tab: FwTab; editing: boolean }) {
  const bat = useFwField("bat");
  const load = Number.parseFloat(useFwField("dsp") ?? "");
  const status = useFwStore((s) => s.linkStatus);
  const running = useRunning();
  const [sheet, setSheet] = useState(false);
  const linked = status === "connected" || status === "reconnecting";
  const battery = bat != null && bat !== "?" ? Number(bat) : null;
  const dsp = Number.isFinite(load) ? load : null;
  const usb = useFwStore((s) => s.transportKind === "webserial" && s.linkStatus !== "disconnected");
  const low = battery != null && battery <= 10;
  const Battery = low ? BatteryLowIcon : BatteryHighIcon;
  // (the single app: with no list beside the page, a button for it; a phone has it in the bottom bar)
  const listed = useMedia(SIDEBAR);

  return (
    <header className="topbar">
      {editing ? (
        <BlockBar />
      ) : (
        <div className="brand">
          {/* "Pedal": in the theme's accent */}
          <svg className="brand-mark" viewBox="0 0 48 48" aria-hidden="true">
            <rect width="48" height="48" rx="11" fill="var(--accent)" />
            <rect x="13" y="7" width="22" height="34" rx="4" fill="var(--accent-text)" />
            <circle cx="19" cy="14.5" r="3" fill="var(--accent)" />
            <circle cx="29" cy="14.5" r="3" fill="var(--accent)" />
            <circle cx="24" cy="31" r="5.5" fill="var(--accent)" />
          </svg>
          <span>Open Stomp</span>
        </div>
      )}
      <nav className="top-nav" aria-label="Pages">
        {[SOUND, ...(onMac ? [LIBRARY] : []), ...(inEngine && !listed ? [PRESETS] : []), ...TOOLS, MIXER, ...(usb || tab === "screen" ? [SCREEN] : []), SETTINGS].map(({ id, label, Icon }) => (
          <button key={id} aria-current={tab === id ? "page" : undefined} onClick={() => setTab(id)}>
            <Icon size={18} weight={tab === id ? "fill" : "regular"} />
            {label}
            {running(id) && <span className={`run-dot run-${running(id)}`} />}
          </button>
        ))}
      </nav>
      {linked ? (
        <button className="status" onClick={() => setSheet(true)} aria-label={`${STATUS_LABELS[status]}. Pedal details`}>
          <span className={`status-dot status-${status}`} />
          {dsp != null && (
            <span className={`status-dsp ${dsp >= 90 ? "status-warn" : ""}`}>
              DSP <b>{Math.round(dsp)}%</b>
            </span>
          )}
          {battery != null && (
            <span className={low ? "status-warn" : ""}>
              <Battery size={18} /> <b>{battery}%</b>
            </span>
          )}
        </button>
      ) : (
        <button className="status" onClick={() => setBrowsing(false)}>
          <span className={`status-dot status-${status}`} />
          {status === "disconnected" ? (
            <>
              <PlugIcon size={16} /> Connect
            </>
          ) : (
            STATUS_LABELS[status]
          )}
        </button>
      )}
      {sheet && <PedalSheet onClose={() => setSheet(false)} />}
    </header>
  );
}

/** Phones: five places, the tools behind one of them. */
function BottomNav({ tab }: { tab: FwTab }) {
  const running = useRunning();
  const lastTool = useRef<FwTab>("tuner");
  useEffect(() => {
    if (isTool(tab)) lastTool.current = tab;
  }, [tab]);
  const active = TOOLS.map((t) => running(t.id));
  const dot = active.includes("rec") ? "rec" : active.includes("on") ? "on" : null;

  const item = (label: string, Icon: typeof WaveformIcon, on: boolean, go: () => void, mark?: string | null) => (
    <button key={label} aria-current={on ? "page" : undefined} onClick={go}>
      <span className="nav-icon">
        <Icon size={22} weight={on ? "fill" : "regular"} />
        {mark && <span className={`run-dot run-${mark}`} />}
      </span>
      {label}
    </button>
  );
  const page = (p: Page) => item(p.label, p.Icon, tab === p.id, () => setTab(p.id));

  return (
    <nav className="bottom-nav" aria-label="Pages">
      {page(SOUND)}
      {page(PRESETS)}
      {item("Tools", ToolboxIcon, isTool(tab), () => !isTool(tab) && setTab(lastTool.current), dot)}
      {page(MIXER)}
      {item(SETTINGS.label, SETTINGS.Icon, tab === "settings", () => {
        setSettingsSection(null);
        setTab("settings");
      })}
    </nav>
  );
}

export default function App() {
  const tab = useFwStore((s) => s.activeTab);
  // (the pedal's description changed the tables: draw everything again)
  const descRev = useFwStore((s) => s.descRev);
  const section = useFwStore((s) => s.settingsSection);
  const blockOpen = useFwStore((s) => s.blockOpen && s.activeTab === "sound");
  const phone = useMedia(PHONE);
  const status = useFwStore((s) => s.linkStatus);
  const browsing = useFwStore((s) => s.browsing);
  const error = useFwStore((s) => s.error);
  const clipNote = useClipNote();
  const leaving = useFwStore((s) => s.leaving);
  const { isOffline, updateReady } = usePwaState();
  const sidebar = useMedia(SIDEBAR);
  const main = useRef<HTMLElement>(null);

  // (the single app: the list appeared beside the page, as on turning an iPad: not a second one in the middle)
  useEffect(() => {
    if (inEngine && sidebar && tab === "presets") setTab("sound");
  }, [sidebar, tab]);

  useEffect(() => {
    main.current?.scrollTo(0, 0);
  }, [tab, section, blockOpen]);

  useEffect(() => {
    let lock: WakeLockSentinel | null = null;
    // (the browser lets go of it when the page is hidden)
    const ask = () => {
      if (document.visibilityState !== "visible") return;
      navigator.wakeLock
        ?.request("screen")
        .then((l) => {
          lock = l;
        })
        .catch(() => {});
    };
    ask();
    document.addEventListener("visibilitychange", ask);
    return () => {
      document.removeEventListener("visibilitychange", ask);
      lock?.release().catch(() => {});
    };
  }, []);

  const linked = status === "connected" || status === "reconnecting";
  const View = VIEWS[tab];

  const live = useFwStore((s) => s.live) && (linked || browsing);
  const editing = blockOpen && phone && (linked || browsing);

  return (
    <div className="app">
      {!live && <TopBar tab={tab} editing={editing} />}
      {updateReady && (
        <div className="banner" role="status">
          <span>A new version is ready.</span>
          <button className="btn btn-primary" onClick={applyPwaUpdate}>
            Reload
          </button>
        </div>
      )}
      {inEngine && status === "reconnecting" && (
        <div className="banner" role="status">
          Reconnecting to the pedal: what you press now isn't sent.
        </div>
      )}
      {isOffline && (
        <div className="banner" role="status">
          You're offline. The app keeps working with the pedal.
        </div>
      )}
      {/* (the Mac's firmware page stays while the pedal is off: an update asks for that) */}
      {!linked && !browsing && !(onMac && tab === "settings" && section === "firmware") ? (
        <main className="main main-welcome">
          <Welcome />
          {/* (also with no pedal: one in update mode, or with its original firmware, shows as none) */}
          {onMac && <MacPanel />}
        </main>
      ) : live ? (
        <LiveView />
      ) : (
        <>
          <div className="app-body">
            {sidebar && (
              <aside className="sidebar" aria-label="Presets">
                <PresetList />
              </aside>
            )}
            <main className="main" ref={main}>
              {isTool(tab) && (
                <div className="segmented tool-tabs" role="tablist" aria-label="Tools">
                  {TOOLS.map(({ id, label }) => (
                    <button key={id} role="tab" aria-selected={tab === id} onClick={() => setTab(id)}>
                      {label}
                    </button>
                  ))}
                </div>
              )}
              <View key={descRev} />
            </main>
          </div>
          {!editing && <BottomNav tab={tab} />}
        </>
      )}
      <MidiLayer />
      {onMac && tab !== "library" && <TransferBar />}
      {clipNote && (
        <div className="toast" role="alert">
          <span>{clipNote}</span>
          <button className="btn" onClick={clearClipNote}>
            Dismiss
          </button>
        </div>
      )}
      {leaving && <LeaveSheet go={leaving} />}
      {error && (
        <div className="toast" role="alert">
          <span>{error}</span>
          <button className="btn" onClick={() => downloadDebugLog()}>
            <DownloadSimpleIcon size={16} /> Log
          </button>
          <button className="btn" onClick={clearError}>
            Dismiss
          </button>
        </div>
      )}
    </div>
  );
}
