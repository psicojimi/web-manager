import { describe, expect, it, vi } from "vitest";

vi.mock("./tauri", () => ({ invoke: vi.fn(), onMac: true }));
import { dataBlocked, NO_PEDAL, sortDrop } from "./library";

describe("the Mac's Library", () => {
  it("tells dropped effect modules from models and packs", () => {
    expect(sortDrop(["/a.osfx", "/b.NAM", "/c.zip", "/folder"])).toEqual({ effects: ["/a.osfx"], models: ["/b.NAM", "/c.zip", "/folder"] });
  });
  it("only backs up and restores over USB, on a new enough build", () => {
    expect(dataBlocked(NO_PEDAL, 66)).toContain("Connect");
    const p = { ...NO_PEDAL, connected: true, transport: "bluetooth", version: "1.0.0 build 211 model=1" };
    expect(dataBlocked(p, 66)).toContain("cable");
    expect(dataBlocked({ ...p, transport: "usb" }, 67)).toBeNull();
    expect(dataBlocked({ ...p, transport: "usb", version: "0.9 build 60" }, 66)).toContain("66");
  });
});
