/**
 * On the Mac a page can't download: Tauri's view does nothing with it. The engine writes the file into Downloads and
 * shows it in the Finder instead.
 */
import { invoke, onMac } from "./tauri";

/** False: not on the Mac, the page downloads it itself. */
export function savedOnMac(name: string, blob: Blob): boolean {
  if (!onMac) return false;
  void blob
    .arrayBuffer()
    .then((b) => invoke("save_download", { name, data: Array.from(new Uint8Array(b)) }))
    .catch((e) => console.error(e));
  return true;
}
