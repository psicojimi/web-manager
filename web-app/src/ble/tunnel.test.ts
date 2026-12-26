import { afterEach, describe, expect, it, vi } from "vitest";
import {
  buildCheckedFrame,
  buildControlFrame,
  ctlCheck,
  FLAG_CHECKED,
  FLAG_CONFIRM,
  FLAG_CTL_CHECK,
  FLAG_PICKER,
  fletcher,
  FRAME_RAW,
  isOpenStompName,
  KIND,
  pack,
  unpack,
  whole,
} from "./tunnel";
import { endsReply, parseNote, parseNumbered, parseSettings, parseSlots, parseStatus, parseThemes } from "./fwProto";
import { OpenStompLink } from "./link";
import { decodeBleMidiPacket, encodeBleMidiSysex } from "./webBluetooth";
import { SysexAssembler, type LinkTransport, type MidiPortInfo } from "./webMidi";

class FakeTransport implements LinkTransport {
  readonly kind = "replay" as const;
  onSysex: ((data: Uint8Array) => void) | null = null;
  onStateChange: ((connected: boolean) => void) | null = null;
  sent: Uint8Array[] = [];

  async listPorts(): Promise<MidiPortInfo[]> {
    return [{ id: "fake-1", name: "Open Stomp" }];
  }
  async connect(): Promise<MidiPortInfo> {
    this.onStateChange?.(true);
    return { id: "fake-1", name: "Open Stomp" };
  }
  disconnect(): void {
    this.onStateChange?.(false);
  }
  send(sysex: Uint8Array): void {
    this.sent.push(sysex);
  }
  emit(sysex: Uint8Array): void {
    this.onSysex?.(sysex);
  }
}

describe("tunnel pack/unpack", () => {
  it("round-trips empty and single-byte data", () => {
    expect(unpack(pack(new Uint8Array([])))).toEqual(new Uint8Array([]));
    expect(unpack(pack(new Uint8Array([0x00])))).toEqual(new Uint8Array([0x00]));
    expect(unpack(pack(new Uint8Array([0xff])))).toEqual(new Uint8Array([0xff]));
  });

  it("round-trips FRAME_RAW bytes with all high-bit combinations", () => {
    const raw = new Uint8Array(FRAME_RAW);
    for (let i = 0; i < raw.length; i++) raw[i] = (i * 37) & 0xff;
    const packed = pack(raw);
    for (const b of packed) {
      expect(b & 0x80).toBe(0);
    }
    expect(unpack(packed)).toEqual(raw);
  });
});

describe("fletcher and whole", () => {
  it("computes Fletcher mod 127", () => {
    expect(fletcher([])).toEqual([0, 0]);
    expect(fletcher([1, 2, 3])).toEqual([6, 10]);
    expect(fletcher([127])).toEqual([0, 0]);
  });

  it("validates control messages with whole()", () => {
    const flags = FLAG_PICKER | FLAG_CHECKED | FLAG_CTL_CHECK | FLAG_CONFIRM;
    const chk = ctlCheck(KIND.SYNCED, new Uint8Array([5, flags]));
    const goodSync = new Uint8Array([0xf0, 0x7d, 0x4f, 0x53, KIND.SYNCED, 5, flags, chk, 0xf7]);
    expect(whole(goodSync, true)).toBe(true);

    // Legacy 1-byte SYNCED
    const legacySync = new Uint8Array([0xf0, 0x7d, 0x4f, 0x53, KIND.SYNCED, 5, 0xf7]);
    expect(whole(legacySync, false)).toBe(true);

    // Corrupted/spliced SYNCED
    const badSync = new Uint8Array([0xf0, 0x7d, 0x4f, 0x53, KIND.SYNCED, 0x25, 0x2e, 0x39, 0xf7]);
    expect(whole(badSync, true)).toBe(false);

    // Checked TAKEN ACK
    const takenChk = ctlCheck(KIND.TAKEN, new Uint8Array([3]));
    const goodTaken = new Uint8Array([0xf0, 0x7d, 0x4f, 0x53, KIND.TAKEN, 3, takenChk, 0xf7]);
    expect(whole(goodTaken, true)).toBe(true);
    const badTaken = new Uint8Array([0xf0, 0x7d, 0x4f, 0x53, KIND.TAKEN, 3, (takenChk + 1) & 0x7f, 0xf7]);
    expect(whole(badTaken, true)).toBe(false);
  });

  it("recognizes Open Stomp port names", () => {
    expect(isOpenStompName("Open Stomp")).toBe(true);
    expect(isOpenStompName("Open Stomp Bluetooth")).toBe(true);
    expect(isOpenStompName("STOMPBOX")).toBe(false);
  });
});

describe("fwProto parsers", () => {
  it("parses status lines", () => {
    const s = parseStatus("t=12.3 dsp=41.2 preset=1 amp_on=1 nam=SVT_VR");
    expect(s).toEqual({
      t: "12.3",
      dsp: "41.2",
      preset: "1",
      amp_on: "1",
      nam: "SVT_VR",
    });
    expect(parseStatus("ok")).toBeNull();
  });

  it("parses numbered presets and slots", () => {
    const presets = parseNumbered(["1 Clean", "2 (empty)", "3 Crunch"], 4);
    expect(presets).toEqual(["Clean", null, "Crunch", null]);
    const slots = parseSlots(["1 SVT", "2 (empty)", "4 Twin"]);
    expect(slots).toEqual(["SVT", null, null, "Twin"]);
  });

  it("parses settings and themes", () => {
    const set = parseSettings("settings master=0.800 bright=0.500 (not saved yet)");
    expect(set?.values.master).toBeCloseTo(0.8);
    expect(set?.values.bright).toBeCloseTo(0.5);
    expect(set?.unsaved).toEqual(["bright"]);

    expect(parseThemes(" 0=Midnight,1=Graphite,2=Custom")).toEqual(["Midnight", "Graphite", "Custom"]);
  });
});

describe("OpenStompLink handshake and coalescing", () => {
  it("completes 09 01 -> 0A handshake and coalesces queued commands by key", async () => {
    const tr = new FakeTransport();
    const lines: string[] = [];
    const link = new OpenStompLink(tr, { onLine: (l) => lines.push(l) });

    await link.connect();
    expect(tr.sent.length).toBe(2);
    expect(Array.from(tr.sent[0])).toEqual([0xf0, 0x7d, 0x4f, 0x53, KIND.SYNC, 0x01, 0xf7]);
    expect(Array.from(tr.sent[1])).toEqual([0xf0, 0x7d, 0x4f, 0x53, KIND.TO_PEDAL, 0xf7]);

    // Respond with 0A <seq=0> <flags> <check>
    const flags = FLAG_PICKER | FLAG_CHECKED | FLAG_CTL_CHECK | FLAG_CONFIRM;
    const chk = ctlCheck(KIND.SYNCED, new Uint8Array([0, flags]));
    tr.emit(new Uint8Array([0xf0, 0x7d, 0x4f, 0x53, KIND.SYNCED, 0, flags, chk, 0xf7]));
    expect(link.getStatus()).toBe("connected");

    // Empty presence frame was sent as checked frame (0C)
    expect(tr.sent[2][4]).toBe(KIND.CHECKED);

    // Queue one in-flight command + two coalesced commands for "amp_gain"
    const p1 = link.sendCommand("set amp_gain 0.1", "amp_gain");
    const p2 = link.sendCommand("set amp_gain 0.2", "amp_gain");
    const p3 = link.sendCommand("set amp_gain 0.5", "amp_gain");

    // Only the first should have been sent right away (1 in-flight)
    const sentBeforeAck = tr.sent.length;
    expect(sentBeforeAck).toBe(4); // sync, empty legacy, empty presence, p1
    void p1;
    void p2.catch(() => {});
    void p3.catch(() => {});

    // Emit numbered frame 0: "ok\r\n"
    const text = new TextEncoder().encode("ok\r\n");
    const body = new Uint8Array(1 + text.length);
    body[0] = 0;
    body.set(text, 1);
    const [a, b] = fletcher(body);
    const rx = new Uint8Array(4 + 1 + body.length + 2 + 1);
    rx.set([0xf0, 0x7d, 0x4f, 0x53, KIND.NUMBERED], 0);
    rx.set(body, 5);
    rx[rx.length - 3] = a;
    rx[rx.length - 2] = b;
    rx[rx.length - 1] = 0xf7;
    tr.emit(rx);

    await p1;
    expect(lines).toContain("ok");
    // Now only the latest coalesced command (0.5) should have been sent
    expect(tr.sent.length).toBe(sentBeforeAck + 1);

    // Clean up timers
    link.disconnect();
  });

  it("builds valid checked and control frames", () => {
    const f = buildCheckedFrame(7, new Uint8Array([0x61, 0x62]));
    expect(f[4]).toBe(KIND.CHECKED);
    expect(f[5]).toBe(7);
    expect(f[f.length - 1]).toBe(0xf7);

    const c = buildControlFrame(KIND.CONFIRM, 12);
    expect(Array.from(c)).toEqual([0xf0, 0x7d, 0x4f, 0x53, KIND.CONFIRM, 12, 0xf7]);
  });
});

describe("SysexAssembler", () => {
  it("reassembles fragmented SysEx and ignores interleaved realtime bytes", () => {
    const asm = new SysexAssembler();
    const out: Uint8Array[] = [];
    asm.push([0xf0, 0x7d, 0x4f], (m) => out.push(m));
    expect(out.length).toBe(0);
    asm.push([0xf8, 0x53, 0x0a, 0x01], (m) => out.push(m));
    expect(out.length).toBe(0);
    asm.push([0xf7, 0xf0, 0x7d, 0x4f, 0x53, 0x0d, 0x02, 0xf7], (m) => out.push(m));
    expect(out.length).toBe(2);
    expect(Array.from(out[0])).toEqual([0xf0, 0x7d, 0x4f, 0x53, 0x0a, 0x01, 0xf7]);
    expect(Array.from(out[1])).toEqual([0xf0, 0x7d, 0x4f, 0x53, 0x0d, 0x02, 0xf7]);
  });
});

describe("BLE-MIDI SysEx packetizer", () => {
  it("encodes and decodes short and multi-packet SysEx messages", () => {
    const asm = new SysexAssembler();
    const shortMsg = new Uint8Array([0xf0, 0x7d, 0x4f, 0x53, 0x09, 0x01, 0xf7]);
    const shortPkts = encodeBleMidiSysex(shortMsg, 20);
    expect(shortPkts.length).toBe(1);

    const out1: Uint8Array[] = [];
    for (const pkt of shortPkts) {
      asm.push(decodeBleMidiPacket(pkt), (m) => out1.push(m));
    }
    expect(out1).toEqual([shortMsg]);

    // Multi-packet (50 bytes)
    const longMsg = new Uint8Array(50);
    longMsg[0] = 0xf0;
    longMsg[1] = 0x7d;
    longMsg[2] = 0x4f;
    longMsg[3] = 0x53;
    longMsg[4] = 0x04;
    for (let i = 5; i < 49; i++) longMsg[i] = i & 0x7f;
    longMsg[49] = 0xf7;

    const longPkts = encodeBleMidiSysex(longMsg, 20);
    expect(longPkts.length).toBeGreaterThan(2);
    for (const p of longPkts) expect(p.length).toBeLessThanOrEqual(20);

    const out2: Uint8Array[] = [];
    for (const pkt of longPkts) {
      asm.push(decodeBleMidiPacket(pkt), (m) => out2.push(m));
    }
    expect(out2).toEqual([longMsg]);
  });
});

describe("OpenStompLink: what the person does reaches the pedal", () => {
  afterEach(() => void vi.useRealTimers());

  const flags = FLAG_PICKER | FLAG_CHECKED | FLAG_CTL_CHECK | FLAG_CONFIRM;
  const synced = (seq = 0) => new Uint8Array([0xf0, 0x7d, 0x4f, 0x53, KIND.SYNCED, seq, flags, ctlCheck(KIND.SYNCED, new Uint8Array([seq, flags])), 0xf7]);
  const reply = (seq: number, text: string) => {
    const body = new Uint8Array([seq, ...new TextEncoder().encode(`${text}\r\n`)]);
    return new Uint8Array([0xf0, 0x7d, 0x4f, 0x53, KIND.NUMBERED, ...body, ...fletcher(body), 0xf7]);
  };
  /** The command lines sent in checked frames, with their numbers. */
  const commands = (tr: FakeTransport) =>
    tr.sent.filter((m) => m[4] === KIND.CHECKED).map((m) => [m[5], new TextDecoder().decode(unpack(m.subarray(6, m.length - 3))).trim()] as const);

  it("knows the replies that have no ok (commands.h)", () => {
    expect(endsReply("settings", "settings theme=0 fs_mode=1")).toBe(true);
    expect(endsReply("themes", " 0=Midnight, 1=Amber")).toBe(true);
    expect(endsReply("loop wave", "loopwave 00ff")).toBe(true);
    expect(endsReply("chain free", "chain free gate,amp")).toBe(true);
    expect(endsReply("presets", "1 Clean_Funk")).toBe(false);
    expect(endsReply("presets", "ok presets")).toBe(true);
    expect(parseNote("3:Overload:_Reverb_kept_off")).toBe("Overload: Reverb kept off");
  });

  it("sends a change right after settings answers, and before the lists still to read", async () => {
    const tr = new FakeTransport();
    const link = new OpenStompLink(tr);
    await link.connect();
    tr.emit(synced());
    const settings = link.sendCommand("settings", undefined, undefined, true);
    void link.sendCommand("themes", undefined, undefined, true).catch(() => {});
    void link.sendCommand("amp 0", "set:amp").catch(() => {});
    tr.emit(reply(0, "settings theme=0"));
    await settings;
    expect(commands(tr).map(([, c]) => c)).toEqual(["", "settings", "amp 0"]);
    link.disconnect();
  });

  it("keeps its numbers when the pedal answers a second sync late", async () => {
    const tr = new FakeTransport();
    const link = new OpenStompLink(tr);
    await link.connect();
    tr.emit(synced());
    void link.sendCommand("version").catch(() => {});
    tr.emit(synced());
    tr.emit(reply(0, "ok version"));
    void link.sendCommand("amp 0").catch(() => {});
    expect(commands(tr).map(([n]) => n)).toEqual([0, 1, 2]);
    link.disconnect();
  });

  it("starts over after a silence, and sends what was asked for meanwhile", async () => {
    vi.useFakeTimers();
    const tr = new FakeTransport();
    const link = new OpenStompLink(tr);
    await link.connect();
    tr.emit(synced());
    vi.advanceTimersByTime(30000);
    expect(link.getStatus()).toBe("reconnecting");
    void link.sendCommand("amp 0", "set:amp").catch(() => {});
    tr.sent = [];
    vi.advanceTimersByTime(20000);
    expect(tr.sent.some((m) => m[4] === KIND.SYNC)).toBe(true);
    expect(commands(tr)).toEqual([]);
    tr.emit(synced(9));
    expect(link.getStatus()).toBe("connected");
    expect(commands(tr).map(([, c]) => c)).toContain("amp 0");
    link.disconnect();
  });

  it("tries the pedal's other port, and says so when the pedal only talks", async () => {
    vi.useFakeTimers();
    const tr = new FakeTransport() as FakeTransport & { nextOutput: () => void };
    tr.nextOutput = vi.fn();
    const errors: string[] = [];
    const link = new OpenStompLink(tr, { onError: (e) => errors.push(e) });
    await link.connect();
    tr.emit(reply(5, "t=1.0 amp=1"));
    vi.advanceTimersByTime(12000);
    expect(tr.nextOutput).toHaveBeenCalled();
    expect(link.getStatus()).toBe("syncing");
    expect(errors).toHaveLength(1);
    tr.emit(synced());
    expect(link.getStatus()).toBe("connected");
    link.disconnect();
  });

  it("starts over when commands get no reply though the pedal still talks", async () => {
    vi.useFakeTimers();
    const tr = new FakeTransport();
    const link = new OpenStompLink(tr);
    await link.connect();
    tr.emit(synced());
    void link.sendCommand("amp 0").catch(() => {});
    void link.sendCommand("amp 1").catch(() => {});
    for (let i = 0; i < 11; i++) {
      tr.emit(reply(i, "t=1.0 amp=1"));
      vi.advanceTimersByTime(1000);
    }
    expect(link.getStatus()).toBe("reconnecting");
    link.disconnect();
  });

  describe("after the connection breaks off", () => {
    const dropped = async (reach: () => boolean, keyed = "amp 0") => {
      vi.useFakeTimers();
      const tr = new FakeTransport() as FakeTransport & { reconnect: () => Promise<void> };
      tr.reconnect = vi.fn(async () => {
        if (!reach()) throw new Error("out of reach");
        tr.onStateChange?.(true);
      });
      const link = new OpenStompLink(tr);
      await link.connect();
      tr.emit(synced());
      void link.sendCommand(keyed, "set:amp").catch(() => {});
      const action = link.sendCommand("loop rec").catch((e: Error) => e.message);
      tr.sent = [];
      tr.onStateChange?.(false);
      return { tr, link, action };
    };

    it("goes back to the pedal, and sends the values set meanwhile", async () => {
      let near = false;
      const { tr, link } = await dropped(() => near);
      void link.sendCommand("amp_in 3", "set:amp_in").catch(() => {});
      await vi.advanceTimersByTimeAsync(5000);
      expect(link.getStatus()).toBe("reconnecting");
      expect(tr.reconnect).toHaveBeenCalledTimes(3);
      near = true;
      link.retryNow();
      await vi.advanceTimersByTimeAsync(0);
      tr.emit(synced(4));
      expect(link.getStatus()).toBe("connected");
      expect(commands(tr).map(([, c]) => c)).toContain("amp 0");
      link.disconnect();
    });

    it("gives up in the end, and stops at once when the person disconnects", async () => {
      const a = await dropped(() => false);
      await vi.advanceTimersByTimeAsync(200000);
      expect(a.link.getStatus()).toBe("disconnected");
      const b = await dropped(() => false);
      b.link.disconnect();
      await vi.advanceTimersByTimeAsync(20000);
      expect(b.link.getStatus()).toBe("disconnected");
      expect(b.tr.reconnect).not.toHaveBeenCalled();
    });
  });

  it("settles a value a newer one takes the place of", async () => {
    const link = new OpenStompLink(new FakeTransport());
    await link.connect();
    const old = link.sendCommand("amp_in 1", "set:amp_in");
    void link.sendCommand("amp_in 2", "set:amp_in").catch(() => {});
    await expect(old).resolves.toEqual([]);
    link.disconnect();
  });
});

describe("command timeout", () => {
  afterEach(() => vi.useRealTimers());

  it("waits while a long list is still coming, and gives up when only status goes on", async () => {
    vi.useFakeTimers();
    const transport = new FakeTransport();
    const link = new OpenStompLink(transport);
    await link.connect();
    const synced = [0xf0, 0x7d, 0x4f, 0x53, KIND.SYNCED, 0, 0xf7];
    transport.emit(new Uint8Array(synced));
    const text = (line: string) =>
      transport.emit(new Uint8Array([0xf0, 0x7d, 0x4f, 0x53, KIND.TEXT, ...new TextEncoder().encode(line), 0xf7]));

    const list = link.sendCommand("presets");
    for (let i = 1; i <= 5; i++) {
      await vi.advanceTimersByTimeAsync(4000);
      text(`${i} (empty)\n`);
    }
    text("ok presets\n");
    await expect(list).resolves.toHaveLength(6);

    const lost = expect(link.sendCommand("slots")).rejects.toThrow("timed out");
    for (let i = 0; i < 10; i++) {
      text("t=1.0\n");
      await vi.advanceTimersByTimeAsync(1000);
    }
    await lost;

    const order: string[] = [];
    const sent = () => transport.sent.length;
    void link.sendCommand("presets", undefined, undefined, true).then(() => order.push("list"));
    const before = sent();
    const change = link.sendCommand("amp 1").then((l) => order.push(l[0]));
    expect(sent()).toBeGreaterThan(before); // (without waiting for the list)
    text("ok presets\n");
    text("ok amp\n");
    await change;
    expect(order).toEqual(["list", "ok amp"]);
    link.disconnect();
  });
});
