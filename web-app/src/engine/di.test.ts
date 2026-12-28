import { describe, expect, it, vi } from "vitest";

/** The single app: an engine to answer, so that what is only in it is there. */
const sent: string[] = [];
const b64 = (v: unknown) => btoa(JSON.stringify(v));
type Page = { reply(id: number, ok: boolean, body: string): void };
const win: Record<string, unknown> = {
  webkit: {
    messageHandlers: {
      engine: {
        postMessage(text: string) {
          if (text[0] !== "{") return;
          const { id, cmd, args } = JSON.parse(text);
          if (cmd === "fw_ask") sent.push(args.line);
          const state = { connected: true, port: "P", version: "0.9.0 build 211", presets: ["A"], folders: [], namSlots: [], irSlots: [], settings: {}, unsaved: [], themes: [] };
          const status = { fields: { t: "1", chain_free: "1", pos_gate: "0", pos_drive: "1", pos_future: "2", pos_di: "3", pos_mod4: "-1" } };
          queueMicrotask(() => (win.engine as Page).reply(id, true, b64(cmd === "fw_snapshot" ? { state, status } : ["ok " + args.line])));
        },
      },
    },
  },
};
vi.stubGlobal("window", win);
vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {}, removeItem: () => {} });
vi.stubGlobal("document", { addEventListener: () => {}, visibilityState: "visible" });
const settle = () => new Promise((r) => setTimeout(r, 30));

describe("the DI and blocks the app doesn't know", () => {
  it("keeps them all when the chain changes, the DI only on a firmware with it", async () => {
    const { setChainOrder } = await import("../store/fwStore");
    const { chainOrder, kindMax, rowOk } = { ...(await import("../fw/fwChain")), ...(await import("../fw/fwParams")) };
    await settle();
    expect(chainOrder({ chain_free: "1", pos_gate: "0", pos_drive: "1", pos_di: "2" })).toContain("di");
    expect(kindMax("di", Infinity, { pos_di: "-1" })).toBe(1);
    expect(kindMax("di", Infinity, {})).toBe(0);
    expect(rowOk("di")).toBe(false);
    sent.length = 0;
    setChainOrder(["drive", "gate", "di"]);
    await settle();
    expect(sent).toContain("chain drive,gate,future,di");
  });
});
