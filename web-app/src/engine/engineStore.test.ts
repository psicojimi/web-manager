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
            (win.engine as Page).reply(id, true, b64(cmd === "fw_snapshot" ? { state } : pedal(args.line)));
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
