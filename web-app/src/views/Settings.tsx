import { CaretLeftIcon, CaretRightIcon, CheckIcon, CopyIcon, DownloadSimpleIcon, MagnifyingGlassIcon, PaperPlaneRightIcon, TrashIcon } from "@phosphor-icons/react";
import { Fragment, useEffect, useRef, useState } from "react";
import { clearDebugLog, copyDebugLog, downloadDebugLog } from "../ble/debugLog";
import EqEditor, { EqPresetPicker } from "../components/EqEditor";
import { BLOCKS, footswitchJobs, GEQ_PRESETS, groupShown, parametric, SETTING_DEFAULTS, SETTING_HINTS, SETTINGS_GROUPS, type FwSetting, type SettingsGroup } from "../fw/fwParams";
import { clearConsole, fwSet, num, sendCommand, sendUi, setSettingsSection, useFwField, useFwStatus, useFwStore, type SettingsSection } from "../store/fwStore";
import { MidiPage } from "../midi/Midi";
import { kindNumber } from "../fw/fwFx";
import { nativeApp } from "../nativeApp";
import { onMac } from "../desktop/tauri";
import { MacPanel } from "./Mac";
import { MidiBridge } from "./MidiBridge";
import { ButtonMap, PedalColours, PerPreset, ResetAll } from "./MacExtras";
import { useMedia, WIDE } from "../ui/hooks";
import { currentTheme, saveTheme, THEMES } from "../ui/theme";
import { MemoryPage } from "./Memory";
import { SettingControl, shownSettings, Switch } from "./Controls";

const APP_SECTIONS: { id: SettingsSection; title: string }[] = [
  { id: "look", title: "App theme" },
  { id: "remote", title: "Remote control" },
  { id: "device", title: "Pedal status" },
  { id: "memory", title: "Memory" },
  { id: "console", title: "Console" },
  ...(onMac ? [{ id: "bridge" as const, title: "MIDI bridge" }, { id: "colours" as const, title: "Pedal colours" }, { id: "firmware" as const, title: "Firmware" }] : []),
];

const CATEGORIES: [string, string[]][] = [
  ["Playing", ["Footswitches", "Footswitch lights", "Buttons", "Expression pedal", "Exp / Ctrl jack", "Looper", "Drums", "Tuner"]],
  ["Sound", ["Mixer", "Chain", "NAM and IR", "Global EQ", "Audio"]],
  ["Connections", ["MIDI", "MIDI assignments", "Bluetooth", "USB"]],
  ["Pedal", ["Menu", "Display", "Knob and lists", "Power", "Info", "Reset all settings"]],
];
const categoryOf = (title: string) => CATEGORIES.find(([, t]) => t.includes(title))?.[0] ?? "Pedal";
const APP_CATEGORY = "App and tools";

/** The groups left open in the list, kept from one visit to the next. */
const OPEN_KEY = "os-web-settings-open";
function savedOpen(): string[] {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(OPEN_KEY) ?? "null");
    if (Array.isArray(v)) return v.map(String);
  } catch {
    /* no storage */
  }
  return ["Playing"];
}
function saveOpen(names: string[]) {
  try {
    localStorage.setItem(OPEN_KEY, JSON.stringify(names));
  } catch {
    /* no storage */
  }
}

const settingId = (s: FwSetting) => `${s.key}.${s.bit ?? ""}`;

function PedalSetting({ setting }: { setting: FwSetting }) {
  const fields = useFwStatus();
  const isJob = setting.key === "fs_left" || setting.key === "fs_right";
  return <SettingControl setting={setting} labels={isJob ? footswitchJobs(fields) : undefined} />;
}

const GEQ = parametric("geq");

function GlobalEq() {
  const settings = useFwStore((s) => s.settings);
  const get = (k: string) => settings[k] ?? SETTING_DEFAULTS[k] ?? null;
  return (
    <>
      <div className="setting">
        <div className="setting-text">
          <span className="setting-label">Global EQ</span>
          <span className="setting-hint">Shapes every preset, after its chain</span>
        </div>
        <Switch on={(settings.geq ?? 0) > 0.5} label="Global EQ" onChange={(on) => fwSet("geq", on ? 1 : 0)} />
      </div>
      <EqPresetPicker params={GEQ} get={get} presets={GEQ_PRESETS} onSet={fwSet} superlux={settings.geq_superlux} />
      <EqEditor type={0} params={GEQ} get={get} flat={GEQ_PRESETS[0]} onSet={fwSet} />
    </>
  );
}

function Look() {
  const [theme, setTheme] = useState(currentTheme);
  return (
    <div className="themes">
      {THEMES.map((t) => (
        <button
          key={t.id}
          className="theme"
          data-theme={t.id}
          aria-pressed={theme === t.id}
          onClick={() => {
            saveTheme(t.id);
            setTheme(t.id);
          }}
        >
          <span className="theme-bars" aria-hidden="true">
            <i />
            <i />
            <i />
          </span>
          {t.name}
        </button>
      ))}
    </div>
  );
}

const REMOTE: { title: string; keys: [string, string][] }[] = [
  { title: "Knob", keys: [["ccw", "Turn left"], ["press", "Press"], ["cw", "Turn right"]] },
  { title: "Buttons", keys: [["back", "Back"], ["sys", "Sys"], ["savebtn", "Save"], ["geqbtn", "G-EQ"]] },
  { title: "Footswitches", keys: [["fsl", "Left"], ["fsboth", "Both"], ["fsr", "Right"], ["fshold", "Hold"]] },
];

function Remote() {
  const connected = useFwStore((s) => s.connected);
  return (
    <>
      {REMOTE.map((g) => (
        <div className="field" key={g.title}>
          <span className="field-label">{g.title}</span>
          <div className="remote">
            {g.keys.map(([action, label]) => (
              <button key={action} className="btn" disabled={!connected} onClick={() => sendUi(action)}>
                {label}
              </button>
            ))}
          </div>
        </div>
      ))}
    </>
  );
}

function Device() {
  const dsp = useFwField("dsp");
  const bat = useFwField("bat");
  const version = useFwStore((s) => s.version);
  const connected = useFwStore((s) => s.connected);
  const modules = useFwStore((s) => s.fxModules);
  const store = useFwStore((s) => s.fxStore);
  const up = num({ t: useFwField("t") ?? "" }, "t");
  const rows = [
    ["Firmware", version ?? "—"],
    ["Processor", dsp ? `${dsp}%` : "—"],
    ["Battery", bat && bat !== "?" ? `${bat}%` : "—"],
    ["On for", up == null ? "—" : up < 60 ? `${Math.round(up)} s` : `${Math.floor(up / 60)} min`],
  ];
  return (
    <>
      <dl className="facts">
        {rows.map(([k, v]) => (
          <div key={k}>
            <dt>{k}</dt>
            <dd>{v}</dd>
          </div>
        ))}
      </dl>
      <h3 className="sub-title">
        Installed effects
        {store?.storeUsed != null && store.storeCap != null && <small> {store.storeUsed} of {store.storeCap} used</small>}
      </h3>
      {modules.length === 0 ? (
        <p className="empty">{connected ? "This pedal reports no installed effects." : "Connect the pedal to see its installed effects."}</p>
      ) : (
        <dl className="facts">
          {modules.map((m) => (
            <div key={`${m.index}-${m.id ?? m.name}`}>
              <dt>{m.name}</dt>
              <dd>{[BLOCKS.find((b) => kindNumber(b.kind) === m.kindNum)?.name ?? "Effect", m.origin].filter(Boolean).join(" · ")}</dd>
            </div>
          ))}
        </dl>
      )}
    </>
  );
}

const QUICK = ["version", "help", "presets", "settings", "perf", "loop wave"];

function Console() {
  const log = useFwStore((s) => s.consoleLog);
  const [cmd, setCmd] = useState("");
  const [copied, setCopied] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const follow = useRef(true);
  useEffect(() => {
    if (follow.current) box.current!.scrollTop = box.current!.scrollHeight;
  }, [log]);

  return (
    <>
      <div className="scroller">
        {QUICK.map((q) => (
          <button key={q} className="pill" onClick={() => void sendCommand(q)}>
            {q}
          </button>
        ))}
      </div>
      <div
        className="console"
        ref={box}
        onScroll={(e) => {
          const el = e.currentTarget;
          follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 30;
        }}
      >
        {log.length === 0 && <p>No messages yet</p>}
        {log.map((entry, i) => (
          <div key={i} className={entry.sent ? "console-sent" : ""}>
            <time>{entry.ts}</time>
            <span>
              {entry.sent ? "> " : "< "}
              {entry.text}
            </span>
          </div>
        ))}
      </div>
      <form
        className="name-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (!cmd.trim()) return;
          void sendCommand(cmd.trim());
          setCmd("");
        }}
      >
        <input className="input" aria-label="Command" placeholder="Command" autoCapitalize="off" autoCorrect="off" spellCheck={false} value={cmd} onChange={(e) => setCmd(e.target.value)} />
        <button className="btn btn-primary" disabled={!cmd.trim()}>
          <PaperPlaneRightIcon size={16} /> Send
        </button>
      </form>
      <div className="row">
        <button className="btn" onClick={() => downloadDebugLog()}>
          <DownloadSimpleIcon size={16} /> Download log
        </button>
        <button
          className="btn"
          onClick={async () => {
            if (!(await copyDebugLog())) return;
            setCopied(true);
            setTimeout(() => setCopied(false), 1800);
          }}
        >
          {copied ? <CheckIcon size={16} /> : <CopyIcon size={16} />}
          {copied ? "Copied" : "Copy log"}
        </button>
        <button
          className="btn"
          onClick={() => {
            clearConsole();
            clearDebugLog();
          }}
        >
          <TrashIcon size={16} /> Clear
        </button>
      </div>
    </>
  );
}

/** The groups this pedal has and this page can show (those with settings), with their place in SETTINGS_GROUPS. */
function useGroups(): { id: number; group: SettingsGroup; settings: FwSetting[] }[] {
  const f = useFwStatus();
  const settings = useFwStore((s) => s.settings);
  const known = Object.keys(settings).length > 0;
  const model = Math.round(num(f, "model") ?? 0);
  const exp = useFwField("exp")?.split(",")[0] ?? null;
  return SETTINGS_GROUPS.map((group, id) => ({ id, group, settings: shownSettings(group.settings, settings) })).filter(
    (g) => g.settings.length > 0 && groupShown(g.group, model, exp) && (model !== 0 || !g.group.models?.includes(3)) && (!known || !g.group.needs || g.group.needs in settings)
  );
}

export function SettingsView() {
  const wide = useMedia(WIDE);
  const section = useFwStore((s) => s.settingsSection);
  const [filter, setFilter] = useState("");
  const groups = useGroups();
  const [unfolded, setUnfolded] = useState(savedOpen);
  const unfold = (names: string[]) => {
    setUnfolded(names);
    saveOpen(names);
  };
  // a page opened, from here or from elsewhere in the app: its group shows
  const pageTitle = groups.find((g) => g.id === section)?.group.title;
  const home = pageTitle ? categoryOf(pageTitle) : APP_SECTIONS.some((s) => s.id === section) ? APP_CATEGORY : null;
  useEffect(() => {
    if (home && !unfolded.includes(home)) unfold([...unfolded, home]);
    // (only as the page changes: its group can be closed again)
  }, [section, home]); // eslint-disable-line react-hooks/exhaustive-deps
  const q = filter.trim().toLowerCase();
  const open = section ?? (wide ? groups[0]?.id : null) ?? null;
  const group = groups.find((g) => g.id === open);
  const title = group?.group.title ?? APP_SECTIONS.find((s) => s.id === open)?.title;

  const found = q
    ? groups
        .map((g) => ({
          ...g,
          settings: g.settings.filter((s) => `${g.group.title} ${s.label} ${SETTING_HINTS[s.key] ?? ""}`.toLowerCase().includes(q)),
        }))
        .filter((g) => g.settings.length > 0)
    : [];

  const link = (id: SettingsSection, text: string) => (
    <button
      key={id}
      className="nav-row"
      aria-current={(!q && open === id) || undefined}
      onClick={() => {
        setFilter("");
        setSettingsSection(id);
      }}
    >
      {text}
      <CaretRightIcon size={15} aria-hidden="true" />
    </button>
  );

  const category = (name: string, rows: React.ReactNode[]) => {
    const shown = unfolded.includes(name);
    return (
      <Fragment key={name}>
        <h3>
          <button className="nav-group" aria-expanded={shown} onClick={() => unfold(shown ? unfolded.filter((n) => n !== name) : [...unfolded, name])}>
            <CaretRightIcon size={13} weight="bold" aria-hidden="true" />
            <span>{name}</span>
            <span className="nav-count">{rows.length}</span>
          </button>
        </h3>
        {shown && rows}
      </Fragment>
    );
  };

  const nav = (
    <nav className="settings-nav" aria-label="Settings">
      <label className="search">
        <MagnifyingGlassIcon size={16} aria-hidden="true" />
        <input type="search" aria-label="Search settings" placeholder="Search settings" value={filter} onChange={(e) => setFilter(e.target.value)} />
      </label>
      {(wide || !q) && (
        <>
          {CATEGORIES.map(([name, titles]) => {
            // (what is in no list goes with the pedal's own: nothing is left out)
            const mine = groups.filter((g) => categoryOf(g.group.title) === name).sort((x, y) => titles.indexOf(x.group.title) - titles.indexOf(y.group.title));
            return mine.length ? category(name, mine.map((g) => link(g.id, g.group.title))) : null;
          })}
          {category(APP_CATEGORY, [
            ...(nativeApp
              ? [
                  <button key="bridge-native" className="nav-row" onClick={nativeApp.showDevices}>
                    MIDI bridge
                    <CaretRightIcon size={15} aria-hidden="true" />
                  </button>,
                ]
              : []),
            ...APP_SECTIONS.map((s) => link(s.id, s.title)),
          ])}
        </>
      )}
    </nav>
  );

  const results = (
    <div className="settings-page">
      {found.length === 0 && <p className="empty">No setting matches “{filter}”.</p>}
      {found.map((g) => (
        <div key={g.id}>
          <h3 className="sub-title">{g.group.title}</h3>
          <div className="settings">
            {g.settings.map((s) => (
              <PedalSetting key={settingId(s)} setting={s} />
            ))}
          </div>
        </div>
      ))}
    </div>
  );

  const page = open != null && (
    <div className="settings-page">
      <header className="page-head">
        {!wide && (
          <button className="icon-btn" aria-label="Back to settings" onClick={() => setSettingsSection(null)}>
            <CaretLeftIcon size={20} weight="bold" />
          </button>
        )}
        <h1 className="page-title">{title}</h1>
      </header>
      {group?.group.page === "geq" ? (
        <GlobalEq />
      ) : group ? (
        <>
          {group.group.page === "cc" && <MidiPage />}
          {onMac && group.group.page === "reset" && <ResetAll />}
          <div className="settings">
            {group.settings.map((s) => (
              <PedalSetting key={settingId(s)} setting={s} />
            ))}
          </div>
          {onMac && group.group.page === "buttons" && <ButtonMap />}
          {onMac && group.group.page === "footswitches" && <PerPreset />}
        </>
      ) : open === "look" ? (
        <Look />
      ) : open === "remote" ? (
        <Remote />
      ) : open === "device" ? (
        <Device />
      ) : open === "memory" ? (
        <MemoryPage />
      ) : open === "bridge" ? (
        <MidiBridge />
      ) : open === "colours" ? (
        <PedalColours />
      ) : open === "firmware" ? (
        <MacPanel titled={false} />
      ) : (
        <Console />
      )}
    </div>
  );

  if (wide)
    return (
      <section className="panel settings-split">
        {nav}
        {q ? results : page}
      </section>
    );
  if (open != null) return <section className="panel">{page}</section>;
  return (
    <section className="panel">
      <h1 className="page-title">Settings</h1>
      {nav}
      {q && results}
    </section>
  );
}
