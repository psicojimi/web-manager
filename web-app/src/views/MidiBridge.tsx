/** The Mac's MIDI bridge: the iPhone app's screen (DevicesView.swift), in Settings. The engine does it (bridge.rs). */
import { useEffect, useState } from "react";
import Sheet from "../components/Sheet";
import { invoke } from "../desktop/tauri";
import { savedOnMac } from "../desktop/save";
import { useFwStore } from "../store/fwStore";
import { Switch } from "./Controls";

interface Device {
  id: string;
  name: string;
}

interface Bridge {
  on: boolean;
  controller: Device | null;
  link: "off" | "connecting" | "ready";
  problem: string | null;
  bluetooth: string | null;
  found: Device[];
  lastMessage: string | null;
  passed: number;
  sendError: string | null;
}

const LINK = { ready: "Connected", connecting: "Looking for it…", off: "Not connected" };

function Choose({ found, onClose, onPick }: { found: Device[]; onClose: () => void; onPick: (d: Device) => void }) {
  const [all, setAll] = useState(false);
  useEffect(() => {
    void invoke("bridge_scan", { scan: all });
    return () => void invoke("bridge_scan", { scan: null });
  }, [all]);
  return (
    <Sheet title="Choose your controller" onClose={onClose}>
      <div className="lib-list">
        {found.map((d) => (
          <button key={d.id} className="nav-row" onClick={() => onPick(d)}>
            {d.name}
          </button>
        ))}
        <p className="setting-hint">Looking for devices… Turn the controller on. If it doesn't show, disconnect it from other phones and computers.</p>
      </div>
      <label className="inline-switch">
        Show every Bluetooth device
        <Switch on={all} label="Show every Bluetooth device" onChange={setAll} />
      </label>
    </Sheet>
  );
}

export function MidiBridge() {
  const [b, setB] = useState<Bridge | null>(null);
  const [choosing, setChoosing] = useState(false);
  const pedal = useFwStore((s) => s.linkStatus);
  useEffect(() => {
    let live = true;
    const look = () => void invoke<Bridge>("bridge_state").then((s) => live && setB(s));
    look();
    const id = setInterval(look, 400);
    return () => {
      live = false;
      clearInterval(id);
    };
  }, []);
  if (!b) return null;
  const choose = (controller: Device | null) => void invoke<Bridge>("bridge_choose", { controller }).then(setB);
  return (
    <div className="lib-list">
      {b.bluetooth && <p className="setting-hint lib-error">{b.bluetooth}</p>}
      <h3 className="sub-title">Pedal</h3>
      <div className="lib-row">
        <span className="lib-name">Open Stomp</span>
        <small>{pedal === "connected" ? "Connected" : "Not connected"}</small>
      </div>
      <h3 className="sub-title">MIDI controller</h3>
      {b.controller && (
        <div className="lib-row">
          <span className="lib-name">
            {b.controller.name}
            {b.problem && <small>{b.problem}</small>}
          </span>
          <small>{b.on ? LINK[b.link] : LINK.off}</small>
          <button className="btn btn-quiet" onClick={() => choose(null)}>
            Forget
          </button>
        </div>
      )}
      <button className="btn" onClick={() => setChoosing(true)}>
        {b.controller ? "Choose another" : "Choose"}
      </button>
      <h3 className="sub-title">MIDI bridge</h3>
      <label className="lib-row">
        <span className="lib-name">Send the controller to the pedal</span>
        <Switch on={b.on} label="Send the controller to the pedal" onChange={(on) => void invoke<Bridge>("bridge_set", { on }).then(setB)} />
      </label>
      {b.lastMessage && (
        <>
          <div className="lib-row">
            <span className="lib-name">Last message</span>
            <small>{b.lastMessage}</small>
          </div>
          <div className="lib-row">
            <span className="lib-name">Sent to the pedal</span>
            <small>{b.passed}</small>
          </div>
        </>
      )}
      {b.sendError && <p className="setting-hint lib-error">The last message didn't reach the pedal: {b.sendError}</p>}
      <button className="btn btn-quiet" onClick={() => void invoke<string>("bridge_log").then((t) => savedOnMac("open-stomp-bridge-log.txt", new Blob([t])))}>
        Download bridge log
      </button>
      <p className="setting-hint">It goes on with the window minimised or behind other apps. It stops while the Mac sleeps, and when the app is closed.</p>
      {choosing && (
        <Choose
          found={b.found}
          onClose={() => setChoosing(false)}
          onPick={(d) => {
            choose(d);
            setChoosing(false);
          }}
        />
      )}
    </div>
  );
}
