import { describe, expect, it, vi } from "vitest";

describe("the engine's effects", () => {
  it("says when they change, not the first time", async () => {
    vi.stubGlobal("window", { webkit: { messageHandlers: { engine: { postMessage: () => {} } } }, engine: undefined });
    vi.stubGlobal("document", { addEventListener: () => {}, visibilityState: "visible" });
    const { EngineLink } = await import("./engineLink");
    const onModules = vi.fn();
    new EngineLink({ onModules, onStatus: () => {}, onLists: () => {}, onProblem: () => {}, onStatusChange: () => {}, onLine: () => {} });
    const send = (modules: unknown[]) =>
      (window as unknown as { engine: { event: (n: string, b: string) => void } }).engine.event("fw", btoa(JSON.stringify({ connected: true, presets: [], modules })));
    send([1]);
    send([1]);
    expect(onModules).not.toHaveBeenCalled();
    send([1, 2]);
    expect(onModules).toHaveBeenCalledTimes(1);
  });
});
