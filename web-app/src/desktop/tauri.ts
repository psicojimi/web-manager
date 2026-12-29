/**
 * The single app on the Mac: the same pages inside Tauri (mac-app/). This stands where Engine.swift stands on the
 * iPhone: it takes the page's messages to the Rust engine and brings the engine's news back.
 */
type Tauri = {
  core: { invoke(cmd: string, args?: Record<string, unknown>): Promise<unknown> };
  event: { listen(name: string, cb: (e: { payload: unknown }) => void): Promise<unknown> };
};
type Page = { engine?: { event(name: string, body: string): void; reply(id: number, ok: boolean, body: string): void } };

const tauri: Tauri | undefined = typeof window === "undefined" ? undefined : (window as { __TAURI__?: Tauri }).__TAURI__;
export const onMac = tauri != null;

export const listen = (name: string, cb: (payload: unknown) => void) => tauri!.event.listen(name, (e) => cb(e.payload)) as Promise<() => void>;

export const invoke = <T>(cmd: string, args?: Record<string, unknown>) => tauri!.core.invoke(cmd, args) as Promise<T>;

const encode = (v: unknown) => btoa(Array.from(new TextEncoder().encode(typeof v === "string" ? v : JSON.stringify(v)), (b) => String.fromCharCode(b)).join(""));

let listening = false;

export function tauriHost() {
  if (!tauri) return undefined;
  const page = () => (window as Page).engine;
  return {
    postMessage(message: string) {
      if (!listening) {
        listening = true;
        for (const name of ["fw", "fw-status"]) void tauri.event.listen(name, (e) => page()?.event(name, encode(e.payload)));
      }
      if (message === "connect" || message === "disconnect") return void invoke("fw_hold", { on: message === "disconnect" });
      if (!message.startsWith("{")) return;
      const { id, cmd, args } = JSON.parse(message) as { id: number; cmd: string; args: Record<string, unknown> };
      invoke(cmd, args).then(
        (v) => page()?.reply(id, true, v == null ? "" : encode(JSON.stringify(v))),
        (e) => page()?.reply(id, false, encode(String(e))),
      );
    },
  };
}
