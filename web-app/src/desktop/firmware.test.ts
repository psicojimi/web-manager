import { describe, expect, it } from "vitest";
import { Updater, MODELS, type Api } from "./firmware";

/** A pedal and the engine's install commands: `cuts` writes stop part way before one gets through. */
function fake({ cuts = 0, connected = true, verify = true, ok = true, bat = 80 as number | null, neverBack = false } = {}) {
  const log: string[] = [];
  let kept: string | null = null;
  let device = "none";
  let flash: unknown = null;
  let looks = 0;
  let written = false;
  const api: Api = {
    sleep: async () => {},
    store: { get: () => kept, set: (v) => (kept = v) },
    battery: () => bat,
    async invoke<T>(cmd: string): Promise<T> {
      log.push(cmd);
      const r = (v: unknown) => v as T;
      switch (cmd) {
        case "fw_snapshot":
          return r({ state: { connected: connected && !(written && neverBack), version: "1.0.0 build 211 model=1" } });
        case "install_backups":
          return r([]);
        case "install_match":
          return r([]);
        case "install_check":
          return r({ ok, kind: "openStomp", failures: ok ? [] : ["bad vectors"], token: "t", fileName: "f.bin", version: "x", noBackup: true });
        case "install_state":
          if (++looks > 2) device = "one";
          return r({ device: { state: device }, flash, backup: null });
        case "install_flash":
          if (cuts-- > 0) {
            flash = { stage: "failed", done: 5, total: 9, text: "cable pulled" };
            device = "none";
            looks = 0;
          } else {
            flash = { stage: "done", done: 9, total: 9, text: "" };
            written = true;
          }
          return r(null);
        case "install_verify":
          return r(verify);
        default:
          return r(null);
      }
    },
  };
  return { api, log, kept: () => kept };
}

const run = async (opts: Parameters<typeof fake>[0]) => {
  const f = fake(opts);
  const u = new Updater(f.api);
  const seen: string[] = [];
  u.subscribe(() => seen.push(u.step.at));
  await u.prepare({ file: "f.bin" });
  if (u.step.at === "confirm") await u.install(u.step.plan);
  return { ...f, u, seen, flashes: f.log.filter((c) => c === "install_flash").length };
};

describe("installing firmware in one go", () => {
  it("checks, asks once, writes and verifies", async () => {
    const r = await run({});
    expect(r.seen.filter((s) => s === "confirm")).toHaveLength(1);
    expect(r.u.step.at).toBe("done");
    expect(r.flashes).toBe(1);
    expect(r.kept()).toBeNull();
  });

  it("writes nothing when the file fails the check", async () => {
    const r = await run({ ok: false });
    expect(r.u.step.at).toBe("failed");
    expect(r.flashes).toBe(0);
  });

  it("sends it again by itself after a cut", async () => {
    const r = await run({ cuts: 2 });
    expect(r.u.step.at).toBe("done");
    expect(r.flashes).toBe(3);
  });

  it("gives up after three cuts and keeps the update to finish later", async () => {
    const r = await run({ cuts: 3 });
    expect(r.u.step).toMatchObject({ at: "failed", again: true });
    expect(r.kept()).not.toBeNull();
    // (the app opened again)
    const again = new Updater(r.api);
    await again.install(again.pending()!);
    expect(again.step.at).toBe("done");
    expect(r.kept()).toBeNull();
  });

  it("says so when the pedal holds something else, or doesn't come back", async () => {
    for (const opts of [{ verify: false }, { neverBack: true }]) {
      const r = await run(opts);
      expect(r.u.step).toMatchObject({ at: "failed", again: true });
      expect(r.kept()).not.toBeNull();
    }
  });

  it("warns about a low battery, and asks the model only when nothing tells it", async () => {
    const low = new Updater(fake({ bat: 12 }).api);
    await low.prepare({ file: "f.bin" });
    expect(low.step).toMatchObject({ at: "confirm" });
    expect(low.step.at === "confirm" && low.step.warnings[0]).toContain("12%");

    const f = fake({ connected: false });
    const invoke = f.api.invoke;
    f.api.invoke = (cmd) => (cmd === "install_backup_start" ? Promise.reject("no pedal") : invoke(cmd));
    const u = new Updater(f.api);
    await u.prepare({ file: "f.bin" });
    expect(u.step.at).toBe("model");
    await u.prepare({ file: "f.bin" }, MODELS.tiny);
    expect(u.step).toMatchObject({ at: "confirm", plan: { backup: { type: "none", boot: MODELS.tiny } } });
  });

  it("writes nothing and keeps nothing when the engine refuses", async () => {
    const f = fake({});
    const invoke = f.api.invoke;
    f.api.invoke = (cmd) => (cmd === "install_flash" ? Promise.reject("The file is not the one that was checked.") : invoke(cmd));
    const u = new Updater(f.api);
    await u.prepare({ file: "f.bin" });
    await u.install((u.step as unknown as { plan: never }).plan);
    expect(u.step).toMatchObject({ at: "failed", again: false });
    expect(f.kept()).toBeNull();
  });

  it("only checks when the app was closed after the write", async () => {
    const f = fake({ neverBack: false });
    f.api.store.set(JSON.stringify({ source: { type: "file", path: "f.bin" }, backup: { type: "none", boot: MODELS.dual }, summary: { kind: "openStomp", token: "t" }, written: true }));
    const u = new Updater(f.api);
    await u.install(u.pending()!);
    expect(u.step.at).toBe("done");
    expect(f.log).not.toContain("install_flash");
  });

  it("saves the data before the original firmware, and stops if that fails", async () => {
    const f = fake({});
    const invoke = f.api.invoke;
    let asked = false;
    f.api.invoke = async <T>(cmd: string): Promise<T> => {
      if (cmd === "install_match") return ["b"] as T;
      if (cmd === "fw_job") return (asked = true) as T;
      if (cmd === "fw_snapshot" && asked) return { state: { connected: true, version: "x", message: { text: "Needs the USB cable", error: true } } } as T;
      return invoke<T>(cmd);
    };
    const u = new Updater(f.api);
    await u.prepare("restore");
    await u.install((u.step as unknown as { plan: never }).plan);
    expect(u.step).toMatchObject({ at: "failed", text: "Needs the USB cable Nothing was changed." });
    expect(f.log).not.toContain("install_flash");
  });

  it("says so when the pedal is switched off and comes back normally, or when its update mode can't be opened", async () => {
    const f = fake({});
    const invoke = f.api.invoke;
    // on, on, off, on again as itself; then update mode that doesn't answer; then fine
    const pedal = [true, true, false, true, true];
    let looks = 0;
    f.api.invoke = async <T>(cmd: string): Promise<T> => {
      if (cmd === "fw_snapshot" && looks > 0) return { state: { connected: pedal.shift() ?? true, version: "1.0.0 build 211 model=1" } } as T;
      if (cmd === "install_state" && ++looks < 6) return { device: { state: looks === 5 ? "error" : "none", text: looks === 5 ? "Couldn't open it." : undefined }, flash: null, backup: null } as T;
      return invoke<T>(cmd);
    };
    const u = new Updater(f.api);
    const texts: string[] = [];
    u.subscribe(() => u.step.at === "waiting" && texts.push(u.step.text));
    await u.prepare({ file: "f.bin" });
    await u.install((u.step as unknown as { plan: never }).plan);
    expect(texts.some((t) => t.includes("started normally"))).toBe(true);
    expect(texts.some((t) => t.startsWith("Couldn't open it."))).toBe(true);
    expect(u.step.at).toBe("done");
  });

  it("treats SORAN's official file as a restore: warns and saves the data first", async () => {
    const f = fake({});
    const invoke = f.api.invoke;
    let saved = false;
    f.api.invoke = async <T>(cmd: string): Promise<T> => {
      if (cmd === "install_match") return ["b"] as T;
      if (cmd === "install_check") return { ok: true, kind: "official", failures: [], token: "t", fileName: "o.bin", version: null } as T;
      if (cmd === "fw_job") saved = true;
      if (cmd === "fw_snapshot" && saved) return { state: { connected: true, version: "x", message: { text: "Saved", error: false } } } as T;
      return invoke<T>(cmd);
    };
    const u = new Updater(f.api);
    await u.prepare({ file: "o.bin" });
    const step = u.step as unknown as { plan: never; warnings: string[] };
    expect(step.warnings.join(" ")).toContain("unusable");
    await u.install(step.plan);
    expect(saved).toBe(true);
    expect(u.step.at).toBe("done");
  });
});
