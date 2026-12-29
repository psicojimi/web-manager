import { savedOnMac } from "../desktop/save";
import { CameraIcon } from "@phosphor-icons/react";
import { useEffect, useRef, useState } from "react";
import { fwSet, readScreen, sendUi, useFwStore } from "../store/fwStore";
import { BAND_ROWS, SCREEN_H, SCREEN_W, toRgba, type ScreenNote } from "../fw/fwScreen";

const NOTES: Record<ScreenNote, string> = {
  off: "The pedal can't share its screen right now. Restart it and try again.",
  disabled: "Screen sharing is off on the pedal.",
  old: "This firmware can't share its screen. Update the pedal to see it here.",
};

const BUTTONS: [string, string][] = [
  ["back", "Back"],
  ["sys", "Settings"],
  ["savebtn", "Save"],
  ["geqbtn", "Global EQ"],
];
const FEET: [string, string][] = [
  ["fsl", "Left"],
  ["fsboth", "Both"],
  ["fsr", "Right"],
];
const KEYS: Record<string, string> = { ArrowRight: "cw", ArrowDown: "cw", ArrowLeft: "ccw", ArrowUp: "ccw", Enter: "press", Backspace: "back", Escape: "back", "[": "fsl", "]": "fsr" };

/** The time between two looks at what changed. */
const EVERY_MS = 70;

/** The pedal's screen as it is now, and its controls. Over USB only: Bluetooth would take minutes for a picture. */
export function ScreenView() {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [drawn, setDrawn] = useState(false);
  const usb = useFwStore((s) => s.connected && s.transportKind === "webserial");
  const [note, setNote] = useState<ScreenNote | null>(null);

  useEffect(() => {
    if (!usb) return;
    let live = true;
    let sums: string[] = [];
    const look = async () => {
      while (live) {
        const r = await readScreen(sums).catch(() => null); // (a garbled reply: again)
        if (!live) return;
        if (r) {
          setNote(r.note ?? null);
          const c = canvas.current?.getContext("2d");
          if (r.bands.length) setDrawn(true);
          if (c) for (const { band, pixels } of r.bands) c.putImageData(new ImageData(toRgba(pixels), SCREEN_W), 0, band * BAND_ROWS);
          sums = r.sums;
        }
        await new Promise((done) => setTimeout(done, r?.note ? 1000 : EVERY_MS));
      }
    };
    void look();
    return () => {
      live = false;
    };
  }, [usb]);

  useEffect(() => {
    if (!usb) return;
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      const action = KEYS[e.key];
      if (!action || e.ctrlKey || e.metaKey || e.altKey || t.closest("input, select, textarea, dialog") || (e.key === "Enter" && t.closest("button"))) return;
      e.preventDefault();
      sendUi(action);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [usb]);

  const shoot = () =>
    canvas.current?.toBlob((blob) => {
      if (!blob) return;
      const name = `open-stomp-screen-${new Date().toISOString().slice(0, 19).replace(/:/g, "-")}.png`;
      if (savedOnMac(name, blob)) return;
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = name;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    });

  const button = ([action, label]: [string, string]) => (
    <button key={action} className="btn" onClick={() => sendUi(action)}>
      {label}
    </button>
  );
  const why = !usb ? "The pedal's screen needs the USB cable. Disconnect, then connect with USB." : note && NOTES[note];

  return (
    <section className="panel page-narrow screen-page">
      <header className="page-head">
        <h1 className="page-title">Screen</h1>
        <button className="btn" disabled={!!why} onClick={shoot}>
          <CameraIcon size={18} /> Save picture
        </button>
      </header>
      <div className="screen-glass">
        <canvas ref={canvas} width={SCREEN_W} height={SCREEN_H} aria-label="The pedal's screen" onWheel={(e) => usb && sendUi(e.deltaY > 0 ? "cw" : "ccw")} />
        {!why && !drawn && <div className="screen-why" role="status"><p>Waiting for the pedal's screen…</p></div>}
        {why && (
          <div className="screen-why">
            <p>{why}</p>
            {usb && note === "disabled" && (
              <button className="btn btn-primary" onClick={() => void fwSet("screen_share", 1)}>
                Turn on screen sharing
              </button>
            )}
          </div>
        )}
      </div>
      <fieldset className="screen-remote" disabled={!usb}>
        <div role="group" aria-label="Knob">
          {button(["ccw", "‹ Turn"])}
          {button(["press", "Press"])}
          {button(["cw", "Turn ›"])}
        </div>
        <div role="group" aria-label="Buttons">
          {BUTTONS.map(button)}
        </div>
        <div role="group" aria-label="Footswitches">
          {FEET.map(button)}
        </div>
      </fieldset>
      <p className="setting-hint">Arrow keys or the mouse wheel turn the knob, Enter presses it, Esc goes back, [ and ] are the footswitches.</p>
    </section>
  );
}
