import { onMac } from "../desktop/tauri";
import { ArrowsClockwiseIcon, BluetoothConnectedIcon, UsbIcon } from "@phosphor-icons/react";
import { useEffect, useState } from "react";
import Sheet from "../components/Sheet";
import { FOOTSWITCH_MODES } from "../fw/fwParams";
import { connectBluetooth, connectPedal, connectUsb, disconnectPedal, num, refreshAll, scanPorts, setBrowsing, useFwField, useFwStatus, useFwStore } from "../store/fwStore";
import { nativeApp } from "../nativeApp";
import type { LinkStatus } from "../ble/link";

export const STATUS_LABELS: Record<LinkStatus, string> = {
  disconnected: "Not connected",
  connecting: "Connecting…",
  syncing: "Syncing…",
  connected: "Connected",
  reconnecting: "Reconnecting…",
};

const MARK = ["gate", "odfx", "amp", "cab", "eq", "mod", "delay", "reverb"];

/** What there is to do before a pedal is connected. */
export function Welcome() {
  const status = useFwStore((s) => s.linkStatus);
  const ports = useFwStore((s) => s.ports);
  const webBt = useFwStore((s) => s.webBluetoothSupported);
  const webMidi = useFwStore((s) => s.webMidiSupported);
  const usb = useFwStore((s) => s.webSerialSupported);
  const [port, setPort] = useState("");
  const busy = status === "connecting" || status === "syncing";

  useEffect(() => {
    if (!webBt) void scanPorts();
  }, [webBt]);

  return (
    <section className="welcome">
      <div className={`welcome-mark ${busy ? "welcome-busy" : ""}`} aria-hidden="true">
        {MARK.map((m) => (
          <i key={m} data-module={m} />
        ))}
      </div>
      {webBt || webMidi ? (
        <>
          <h1>Connect your pedal</h1>
          <p>
            {onMac
              ? "Plug the pedal in, or turn Bluetooth on in its settings: it is found by itself."
              : webBt
              ? "Turn the pedal on, with Bluetooth on in its settings, then pick Open Stomp from the list."
              : "Turn the pedal on, then pick its MIDI port."}
          </p>
          {!webBt && ports.length > 0 && (
            <select className="select" aria-label="MIDI port" value={port} onChange={(e) => setPort(e.target.value)}>
              {ports.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          )}
          <button className="btn btn-primary btn-large" disabled={busy} onClick={() => void (webBt ? connectBluetooth() : connectPedal(port || undefined))}>
            <BluetoothConnectedIcon size={20} weight="bold" />
            {busy ? STATUS_LABELS[status] : "Connect"}
          </button>
          {usb && !busy && (
            <button className="btn" onClick={() => void connectUsb()}>
              <UsbIcon size={18} /> Connect with a USB cable
            </button>
          )}
          {!webBt && (
            <button className="btn btn-quiet" onClick={() => void scanPorts()}>
              Look for ports again
            </button>
          )}
        </>
      ) : (
        <>
          <h1>This browser can't reach the pedal</h1>
          <p>It has neither Web Bluetooth nor Web MIDI. Open this page in one that does:</p>
          <ul>
            <li>
              <b>iPhone and iPad:</b> MIDIWeb Browser
            </li>
            <li>
              <b>Android and computers:</b> Chrome or Edge
            </li>
          </ul>
          <button className="btn" onClick={() => void scanPorts()}>
            Try again
          </button>
        </>
      )}
      {nativeApp && !busy && (
        <button className="btn" onClick={nativeApp.showDevices}>
          MIDI bridge
        </button>
      )}
      {!busy && (
        <button className="btn btn-quiet" onClick={() => setBrowsing(true)}>
          Look around without a pedal
        </button>
      )}
    </section>
  );
}

/** The connected pedal: how it is doing, reading it again, disconnecting. */
export function PedalSheet({ onClose }: { onClose: () => void }) {
  const f = useFwStatus();
  const bat = useFwField("bat");
  const dsp = useFwField("dsp");
  const inp = useFwField("in");
  const version = useFwStore((s) => s.version);
  const status = useFwStore((s) => s.linkStatus);
  const level = num(f, "level");
  const mode = num(f, "fs_mode");
  const input = inp == null ? null : inp === "-inf" ? "Silent" : `${parseFloat(inp).toFixed(1)} dB`;
  const facts = [
    ["Firmware", version],
    ["Battery", bat && bat !== "?" ? `${bat}%` : null],
    ["Processor", dsp ? `${Math.round(Number(dsp))}%` : null],
    ["Input", input],
    ["Master knob", level == null ? null : `${Math.round(level * 100)}%`],
    ["Footswitches", mode == null ? null : FOOTSWITCH_MODES[Math.round(mode)]],
  ].filter((x) => x[1]);
  return (
    <Sheet title={STATUS_LABELS[status]} onClose={onClose}>
      <dl className="facts">
        {facts.map(([k, v]) => (
          <div key={k}>
            <dt>{k}</dt>
            <dd>{v}</dd>
          </div>
        ))}
      </dl>
      <div className="sheet-actions">
        <button
          className="btn btn-danger"
          onClick={() => {
            disconnectPedal();
            onClose();
          }}
        >
          Disconnect
        </button>
        <button
          className="btn"
          onClick={() => {
            void refreshAll();
            onClose();
          }}
        >
          <ArrowsClockwiseIcon size={16} /> Read again
        </button>
      </div>
    </Sheet>
  );
}
