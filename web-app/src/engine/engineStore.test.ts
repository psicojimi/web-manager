import { describe, expect, it, vi } from "vitest";

/** A fake engine in the place of the app's: it answers `fw_ask` with what `pedal` says. */
const sent: string[] = [];
let pedal: (line: string) => string[] = (line) => [`ok ${line}`];
let held: (() => void)[] | null = null;
const b64 = (v: unknown) => btoa(JSON.stringify(v));
type Page = { reply(id: number, ok: boolean, body: string): void };
const win: Record<string, unknown> = {
  webkit: {
    messageHandlers: {
      engine: {
        postMessage(text: string) {
          if (text[0] !== "{") return;
          const { id, cmd, args } = JSON.parse(text);
          const answer = () => {
            const state = { connected: true, port: "P", version: "0.9.0 build 210", presets: ["A", null, null], folders: [], namSlots: [], irSlots: [], settings: { bright: 1 }, unsaved: [], themes: [] };
            if (cmd === "fw_ask") sent.push(args.line);
            (win.engine as Page).reply(id, true, b64(cmd === "fw_snapshot" ? { state } : cmd === "fw_ask" ? pedal(args.line) : null));
          };
          if (held && cmd === "fw_ask") held.push(answer);
          else queueMicrotask(answer);
        },
      },
    },
  },
};
const store = new Map<string, string>();
vi.stubGlobal("window", win);
vi.stubGlobal("localStorage", { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v), removeItem: (k: string) => store.delete(k) });
vi.stubGlobal("document", { addEventListener: () => {}, visibilityState: "visible" });

const settle = () => new Promise((r) => setTimeout(r, 30));

describe("the store on the engine", () => {
  it("makes a new preset in another place when the chosen one is taken on the pedal", async () => {
    const { newPreset, getFwState } = await import("../store/fwStore");
    await settle();
    pedal = (line) =>
      line === "preset_new 2 free" ? ["err preset_new: not empty"]
      : line === "presets" ? ["1 A", "2 B", "3 (empty)", "ok presets"]
      : [`ok ${line}`];
    sent.length = 0;
    await Promise.all([newPreset(2, true), newPreset(2, true)]);
    expect(sent.filter((l) => l.startsWith("preset_new"))).toEqual(["preset_new 2 free", "preset_new 3 free"]);
    expect(getFwState().error).toBeNull();
  });

  it("takes a deleted preset off its folder at once, and puts it back if the pedal says no", async () => {
    const { deletePreset, getFwState } = await import("../store/fwStore");
    await settle();
    const folders = [{ name: "General", places: [1, 2, null] }, { name: "Live", places: [3] }];
    (win.engine as { event(n: string, b: string): void }).event("fw", b64({ connected: true, port: "P", presets: ["A", "B", "C"], folders }));
    pedal = () => ["ok deleted"];
    sent.length = 0;
    deletePreset(2);
    deletePreset(3);
    await settle();
    expect(getFwState().folders).toEqual([{ name: "General", places: [1, null, null] }, { name: "Live", places: [] }]);
    expect(sent).toEqual(["preset_delete 2", "preset_delete 3"]);
    pedal = () => ["err preset -1"];
    deletePreset(1);
    await settle();
    expect(getFwState().presets[0]).toBe("A");
    expect(getFwState().error).toContain("err preset");
  });

  it("shows a new preset in its folder before the pedal answers, and reads no names", async () => {
    const { newPreset, getFwState } = await import("../store/fwStore");
    await settle();
    const folders = [{ name: "General", places: [1, null, null] }, { name: "Live", places: [] }];
    (win.engine as { event(n: string, b: string): void }).event("fw", b64({ connected: true, port: "P", presets: ["A", null, null], folders }));
    pedal = (line) => (line.startsWith("preset_new") ? ["ok created 2 Preset 02"] : line === "folders" ? ["folder 0 1 General", "folder 1 2 Live", "ok folders"] : [`ok ${line.split(" ")[0]}`]);
    sent.length = 0;
    held = [];
    const done = newPreset(2, true, { folder: 1, place: 0 });
    expect(getFwState().folders?.[1].places).toEqual([2]);
    while (held.length) {
      held.shift()!();
      await settle();
    }
    held = null;
    await done;
    expect(getFwState().presets[1]).toBe("Preset 02");
    expect(sent).not.toContain("presets");
  });

  it("says why the pedal refuses a folder change", async () => {
    const { newFolder, getFwState } = await import("../store/fwStore");
    await settle();
    pedal = (line) => (line.startsWith("folder_new") ? ["err folder_new"] : line === "folders" ? ["folder 0 1 General", "ok folders"] : [`ok ${line}`]);
    await expect(newFolder("X")).resolves.toBe(false);
    expect(getFwState().error).toContain("err folder_new");
  });

  it("puts a name back when the pedal refuses it, and sends nothing while reconnecting", async () => {
    const { renamePreset, savePreset, fwSet, loadPreset, getFwState, clearError } = await import("../store/fwStore");
    await settle();
    const fw = (connected: boolean) => (win.engine as { event(n: string, b: string): void }).event("fw", b64({ connected, port: "P", presets: ["A", "B", "C"] }));
    fw(true);
    pedal = () => ["err preset -1"];
    renamePreset(1, "New");
    savePreset(2, "Other");
    await settle();
    expect(getFwState().presets.slice(0, 2)).toEqual(["A", "B"]);
    expect(getFwState().error).toContain("err preset");
    clearError();
    fw(false);
    sent.length = 0;
    pedal = (line) => [`ok ${line}`];
    loadPreset(3);
    void fwSet("bright", 9);
    renamePreset(1, "New");
    expect(getFwState().error).toContain("Reconnecting");
    fw(true);
    await settle();
    expect(sent.filter((l) => /^(preset|bright)/.test(l))).toEqual([]);
    expect(getFwState().presets[0]).toBe("A");
    clearError();
  });

  it("moves a slider at once and sends only the last value waiting", async () => {
    const { fwSet, getFwState } = await import("../store/fwStore");
    await settle();
    pedal = (line) => [`ok ${line}`];
    sent.length = 0;
    held = [];
    for (const v of [2, 3, 4, 5]) void fwSet("bright", v);
    expect(getFwState().settings.bright).toBe(5);
    while (held.length) {
      held.shift()!();
      await new Promise((r) => setTimeout(r, 100));
    }
    held = null;
    expect(sent.filter((l) => l.startsWith("bright")).map((l) => parseFloat(l.split(" ")[1]))).toEqual([2, 5]);
  });
});

describe("the engine link", () => {
  it("starts again after a lost connection, and reads again in a page loaded late", async () => {
    const { EngineLink } = await import("./engineLink");
    const seen: string[] = [];
    new EngineLink({ onStatus: () => {}, onLists: () => {}, onStatusChange: (s) => seen.push(s) });
    await settle();
    expect(seen).toEqual(["connecting", "connected"]);
    const fw = (connected: boolean) => (win.engine as { event(n: string, b: string): void }).event("fw", b64({ connected, port: "P", presets: [] }));
    fw(false);
    fw(true);
    expect(seen.slice(2)).toEqual(["reconnecting", "connecting", "connected"]);
  });
});

describe("the pedal's meters", () => {
  it("are turned off while none is shown, from build 211", async () => {
    const { EngineLink } = await import("./engineLink");
    const link = new EngineLink({ onStatus: () => {}, onLists: () => {} });
    await settle();
    sent.length = 0;
    const hide = link.watchMeters();
    await settle();
    hide();
    await new Promise((r) => setTimeout(r, 1100));
    expect(sent.filter((l) => l.startsWith("stmeters"))).toEqual([]);
    (win.engine as { event(n: string, b: string): void }).event("fw", b64({ connected: true, port: "P", version: "0.9.0 build 211", presets: [] }));
    await new Promise((r) => setTimeout(r, 1100));
    link.watchMeters();
    await settle();
    expect(sent.filter((l) => l.startsWith("stmeters"))).toEqual(["stmeters off", "stmeters on"]);
  });
});

describe("the chain", () => {
  it("sends only the last of the orders waiting", async () => {
    const { EngineLink } = await import("./engineLink");
    const link = new EngineLink({ onStatus: () => {}, onLists: () => {} });
    await settle();
    sent.length = 0;
    held = [];
    for (const l of ["chain a,b", "chain b,a", "chain a,b", "chain new x", "chain b,a"]) void link.sendCommand(l);
    while (held.length) {
      held.shift()!();
      await settle();
    }
    held = null;
    expect(sent.filter((l) => l.startsWith("chain"))).toEqual(["chain a,b", "chain a,b", "chain new x", "chain b,a"]);
  });
});

describe("the MIDI list", () => {
  it("is read once more, not once a preset, when presets go by", async () => {
    const midi = await import("../midi/store");
    await settle();
    pedal = (line) => (line === "ma" ? ["ma n=0/0"] : line.startsWith("cc list") ? ["cc n=0/0"] : line === "cc targets" ? ["cc targets a"] : [`ok ${line}`]);
    sent.length = 0;
    held = [];
    for (let i = 0; i < 6; i++) void midi.refresh();
    for (let i = 0; i < 20; i++) {
      held.shift()?.();
      await settle();
    }
    held = null;
    expect(sent.filter((l) => l === "ma").length).toBe(2);
  });
});

describe("a pedal that can't be reached", () => {
  it("is said, with the buttons back, until it is reached", async () => {
    vi.resetModules();
    const { connectBluetooth, disconnectPedal, getFwState } = await import("../store/fwStore");
    await settle();
    const fw = (s: object) => (win.engine as { event(n: string, b: string): void }).event("fw", b64(s));
    disconnectPedal();
    await connectBluetooth();
    fw({ connected: false, port: null, presets: [], message: { error: true, text: "Found the pedal at X (Bluetooth) but couldn't open it: Bluetooth is off." } });
    expect(getFwState().linkStatus).toBe("disconnected");
    expect(getFwState().error).toBe("Bluetooth is off.");
    fw({ connected: true, port: "P", presets: [] });
    expect(getFwState().linkStatus).toBe("connected");
    expect(getFwState().error).toBeNull();
  });
});

describe("a pedal that can't be reached when the app opens", () => {
  it("is said without pressing anything, and again when asked", async () => {
    vi.resetModules();
    const { connectBluetooth, disconnectPedal, clearError, getFwState } = await import("../store/fwStore");
    await settle();
    disconnectPedal();
    await connectBluetooth();
    clearError();
    disconnectPedal();
    const fw = (s: object) => (win.engine as { event(n: string, b: string): void }).event("fw", b64(s));
    vi.useFakeTimers();
    await connectBluetooth();
    const off = { connected: false, port: null, presets: [], message: { error: true, text: "Found the pedal at X but couldn't open it: Bluetooth is off." } };
    fw(off);
    expect(getFwState().error).toBe("Bluetooth is off.");
    await connectBluetooth();
    clearError();
    vi.advanceTimersByTime(14000);
    expect(getFwState().error).toBe("Bluetooth is off.");
    expect(getFwState().linkStatus).toBe("disconnected");
    // the port held by another program (the old Manager left open): said too, not "connecting" for ever
    await connectBluetooth();
    fw({ ...off, message: { error: true, text: "Found the pedal at X, but another program has it open (another Open Stomp Manager?)" } });
    expect(getFwState().error).toBe("another program has it open (another Open Stomp Manager?)");
    vi.useRealTimers();
  });
});

describe("a change the pedal doesn't take", () => {
  it("goes back: a preset value, which is not reported again, and a global setting, which is read again", async () => {
    vi.resetModules();
    const { connectBluetooth, fwSet, getFwState } = await import("../store/fwStore");
    await settle();
    await connectBluetooth();
    const page = win.engine as { event(n: string, b: string): void };
    page.event("fw", b64({ connected: true, port: "P", presets: ["A"], settings: { bright: 1 } }));
    page.event("fw-status", b64({ fields: { t: "1", drive: "0.300" } }));
    await settle();
    pedal = (line) => (line === "settings" ? ["settings bright=1.000"] : line.startsWith("drive ") || line.startsWith("bright ") ? ["err refused"] : ["ok"]);
    void fwSet("bright", 3);
    await settle();
    await settle();
    expect(getFwState().settings.bright).toBe(1);
    const { drive } = await (async () => {
      const store = await import("../store/fwStore");
      await store.fwSet("drive", 0.9);
      await new Promise((r) => setTimeout(r, 900));
      return { drive: store.fieldNow("drive") };
    })();
    expect(drive).toBe("0.300");
  });
});

describe("changes already on screen", () => {
  const folders = [{ name: "General", places: [1, 2, null] }];
  const open = async () => {
    vi.resetModules();
    const store = await import("../store/fwStore");
    await settle();
    await store.connectBluetooth();
    const page = win.engine as { event(n: string, b: string): void };
    page.event("fw", b64({ connected: true, port: "P", version: "0.9.0 build 211", presets: ["A", "B", null], folders }));
    page.event("fw-status", b64({ fields: { t: "1", drive: "0.300", preset: "0" } }));
    await settle();
    sent.length = 0;
    return store;
  };

  it("don't lose a name when a delete and then a new preset in its place both fail", async () => {
    const { deletePreset, newPreset, getFwState } = await open();
    pedal = (line) =>
      line === "presets" ? ["1 A", "2 B", "3 (empty)", "ok presets"] : line === "folders" ? ["folder 0 1-2 General", "ok folders"] : ["err refused"];
    held = [];
    deletePreset(2);
    void newPreset(2, true);
    for (let i = 0; i < 6; i++) {
      held.shift()?.();
      await settle();
    }
    held = null;
    expect(getFwState().presets[1]).toBe("B");
  });

  it("lists a preset saved where there was none", async () => {
    const { savePreset } = await open();
    pedal = (line) => (line === "folders" ? ["folder 0 1-3 General", "ok folders"] : ["ok saved"]);
    savePreset(3, "C");
    await settle();
    await settle();
    expect(sent).toContain("folders");
  });

  it("are undone past one the pedal didn't take", async () => {
    const { fwSet, undo } = await open();
    pedal = (line) => (line.startsWith("drive 0.9") ? ["err refused"] : ["ok"]);
    await fwSet("drive", 0.5);
    (win.engine as { event(n: string, b: string): void }).event("fw-status", b64({ fields: { drive: "0.500" } }));
    await new Promise((r) => setTimeout(r, 800));
    await fwSet("drive", 0.9);
    await new Promise((r) => setTimeout(r, 800));
    sent.length = 0;
    undo();
    await settle();
    expect(sent.some((l) => l.startsWith("drive 0.3"))).toBe(true);
  });

  it("names things as the pedal will keep them", async () => {
    const { renamePreset, newFolder, getFwState } = await import("../store/fwStore");
    await settle();
    pedal = (line) => (line === "folders" ? ["ok folders"] : [`ok ${line.split(" ")[0]}`]);
    sent.length = 0;
    renamePreset(1, "Canción ñu ¿sí?");
    await newFolder("Año");
    await settle();
    expect(sent).toContain("preset_name 1 Cancion nu ?si?");
    expect(sent).toContain("folder_new Ano");
    expect(getFwState().presets[0]).toBe("Cancion nu ?si?");
  });
});
