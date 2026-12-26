import { CaretDownIcon, CaretRightIcon, DotsSixVerticalIcon, DotsThreeIcon, FolderIcon, FolderOpenIcon, FolderPlusIcon } from "@phosphor-icons/react";
import { useRef, useState } from "react";
import Sheet, { ConfirmSheet } from "../components/Sheet";
import { findSlot, FOLDERS_MAX, freeSlot, type Folder } from "../fw/folders";
import {
  deleteFolder,
  leavePreset,
  loadPreset,
  moveFolder,
  newFolder,
  newPreset,
  placePreset,
  presetTitle,
  renameFolder,
  useFwField,
  useFwStore,
} from "../store/fwStore";
import { NameForm } from "./Controls";

const num = (n: number) => String(n).padStart(2, "0");

const CLOSED_KEY = "os-web-folders-closed";
function keptClosed(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(CLOSED_KEY) ?? "[]");
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

/** Where a dragged preset would go: place 0 is the end of the folder. */
interface Target {
  folder: number;
  place: number;
}

/** The pedal's presets in their folders. A preset is dragged by its grip within a folder, or to another. */
export default function FolderList({ folders, filter, onLoad, onMenu }: { folders: Folder[]; filter: string; onLoad?: () => void; onMenu: (slot: number) => void }) {
  const presets = useFwStore((s) => s.presets);
  const connected = useFwStore((s) => s.connected);
  const active = Math.round(Number.parseFloat(useFwField("preset") ?? "") || 1);
  const [closed, setClosed] = useState(keptClosed);
  const [empties, setEmpties] = useState(false);
  const [sheet, setSheet] = useState<{ folder: number; step: "menu" | "rename" | "delete" } | "new" | null>(null);
  const [drag, setDrag] = useState<{ slot: number; to: Target | null } | null>(null);
  const list = useRef<HTMLUListElement>(null);

  const toggle = (name: string) => {
    const next = closed.includes(name) ? closed.filter((n) => n !== name) : [...closed, name];
    setClosed(next);
    localStorage.setItem(CLOSED_KEY, JSON.stringify(next));
  };

  const dragTo = (e: React.PointerEvent) => {
    if (!drag) return;
    const ul = list.current!;
    const box = ul.getBoundingClientRect();
    if (e.clientY < box.top + 40) ul.scrollBy(0, -12);
    if (e.clientY > box.bottom - 40) ul.scrollBy(0, 12);
    const el = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>("[data-folder]");
    if (!el) return;
    const to = { folder: Number(el.dataset.folder), place: Number(el.dataset.place) };
    if (to.folder !== drag.to?.folder || to.place !== drag.to.place) setDrag({ ...drag, to });
  };
  const drop = () => {
    const at = drag && findSlot(folders, drag.slot);
    if (drag?.to && at && !(drag.to.folder === at.folder && drag.to.place === at.place + 1)) void placePreset(drag.slot, drag.to.folder, drag.to.place);
    setDrag(null);
  };

  const row = (slot: number | null, folder: number, place: number, where?: string) => {
    const name = slot ? presetTitle(presets[slot - 1] ?? "") : null;
    const over = drag?.to?.folder === folder && drag.to.place === place;
    return (
      <li
        key={slot ?? `e${place}`}
        data-folder={folder}
        data-place={place}
        className={`preset${slot && drag?.slot === slot ? " preset-dragged" : over ? " preset-over" : ""}`}
        aria-current={slot === active || undefined}
      >
        <button
          className="preset-load"
          disabled={!connected}
          onClick={() => {
            if (!slot) {
              const free = freeSlot(presets, folder === 0 ? place : undefined);
              if (free) leavePreset(() => newPreset(free, true, { folder, place }));
              return;
            }
            leavePreset(() => {
              loadPreset(slot);
              onLoad?.();
            });
          }}
        >
          <span className="preset-num">{num(place)}</span>
          <span className={name ? "preset-name" : "preset-name preset-empty"}>
            {name ?? "Empty"}
            {where && <small className="preset-where"> · {where}</small>}
          </span>
        </button>
        {slot && !where && (
          <button
            className="icon-btn preset-grip"
            aria-label={`Move ${name}. Drag, or press the up and down arrows`}
            title="Drag to move"
            disabled={!connected}
            onPointerDown={(e) => {
              e.currentTarget.setPointerCapture(e.pointerId);
              setDrag({ slot, to: null });
            }}
            onPointerMove={dragTo}
            onPointerUp={drop}
            onPointerCancel={() => setDrag(null)}
            onKeyDown={(e) => {
              const by = e.key === "ArrowUp" ? -1 : e.key === "ArrowDown" ? 1 : 0;
              if (!by || place + by < 1 || place + by > folders[folder].places.length) return;
              e.preventDefault();
              void placePreset(slot, folder, place + by);
            }}
          >
            <DotsSixVerticalIcon size={18} />
          </button>
        )}
        {slot && (
          <button className="icon-btn preset-more" aria-label={`More for ${name}`} disabled={!connected} onClick={() => onMenu(slot)}>
            <DotsThreeIcon size={20} weight="bold" />
          </button>
        )}
      </li>
    );
  };

  const found = filter
    ? folders.flatMap((f, folder) =>
        f.places.flatMap((slot, i) => {
          const name = slot ? presetTitle(presets[slot - 1] ?? "").toLowerCase() : "";
          return slot && (name.includes(filter) || num(i + 1) === filter || String(i + 1) === filter) ? [row(slot, folder, i + 1, f.name)] : [];
        }),
      )
    : null;

  const holes = folders[0].places.filter((s) => !s).length;
  const shown = sheet && sheet !== "new" ? folders[sheet.folder] : undefined;
  const close = () => setSheet(null);

  return (
    <>
      <ul className="preset-list" ref={list}>
        {found
          ? found.length
            ? found
            : [<li key="none" className="empty">No preset matches “{filter}”.</li>]
          : folders.map((f, folder) => {
              const open = !closed.includes(f.name);
              return (
                <li key={folder} className="folder">
                  <div className={`folder-head${drag?.to?.folder === folder && drag.to.place === 0 ? " preset-over" : ""}`} data-folder={folder} data-place={0}>
                    <button className="folder-name" aria-expanded={open} onClick={() => toggle(f.name)}>
                      {open ? <CaretDownIcon size={14} /> : <CaretRightIcon size={14} />}
                      {open ? <FolderOpenIcon className="folder-icon" size={20} weight="fill" /> : <FolderIcon className="folder-icon" size={20} weight="fill" />}
                      <span>{f.name}</span>
                      <small>{f.places.filter(Boolean).length}</small>
                    </button>
                    {folder > 0 && (
                      <button className="icon-btn" aria-label={`More for folder ${f.name}`} disabled={!connected} onClick={() => setSheet({ folder, step: "menu" })}>
                        <DotsThreeIcon size={20} weight="bold" />
                      </button>
                    )}
                  </div>
                  {open && (
                    <ul>
                      {f.places.map((slot, i) => (slot || empties ? row(slot, folder, i + 1) : null))}
                      {folder > 0 && freeSlot(presets) && (
                        <li data-folder={folder} data-place={0}>
                          <button
                            className="btn btn-quiet preset-toggle"
                            disabled={!connected}
                            onClick={() => leavePreset(() => newPreset(freeSlot(presets)!, true, { folder, place: 0 }))}
                          >
                            New preset
                          </button>
                        </li>
                      )}
                      {folder === 0 && holes > 0 && (
                        <li>
                          <button className="btn btn-quiet preset-toggle" onClick={() => setEmpties(!empties)}>
                            {empties ? "Hide empty slots" : `Show ${holes} empty slots`}
                          </button>
                        </li>
                      )}
                    </ul>
                  )}
                </li>
              );
            })}
        {!found && folders.length < FOLDERS_MAX && (
          <li>
            <button className="btn btn-quiet preset-toggle" disabled={!connected} onClick={() => setSheet("new")}>
              <FolderPlusIcon size={18} /> New folder
            </button>
          </li>
        )}
      </ul>
      {sheet === "new" && (
        <Sheet title="New folder" onClose={close}>
          <NameForm
            label="Folder name"
            initial=""
            yes="Create"
            onSubmit={(name) => {
              void newFolder(name);
              close();
            }}
          />
        </Sheet>
      )}
      {sheet && sheet !== "new" && shown && sheet.step === "menu" && (
        <Sheet title={shown.name} onClose={close}>
          <div className="menu">
            <button onClick={() => setSheet({ ...sheet, step: "rename" })}>Rename</button>
            <button disabled={sheet.folder <= 1} onClick={() => (void moveFolder(sheet.folder, sheet.folder - 1), close())}>
              Move up
            </button>
            <button disabled={sheet.folder >= folders.length - 1} onClick={() => (void moveFolder(sheet.folder, sheet.folder + 1), close())}>
              Move down
            </button>
            <button className="menu-danger" onClick={() => setSheet({ ...sheet, step: "delete" })}>
              Delete
            </button>
          </div>
        </Sheet>
      )}
      {sheet && sheet !== "new" && shown && sheet.step === "rename" && (
        <Sheet title="Rename folder" onClose={close}>
          <NameForm
            label="Folder name"
            initial={shown.name}
            yes="Rename"
            onSubmit={(name) => {
              void renameFolder(sheet.folder, name);
              close();
            }}
          />
        </Sheet>
      )}
      {sheet && sheet !== "new" && shown && sheet.step === "delete" && (
        <ConfirmSheet
          title="Delete this folder?"
          text={`The presets in “${shown.name}” go to General. None is deleted.`}
          yes="Delete"
          onYes={() => void deleteFolder(sheet.folder)}
          onClose={close}
        />
      )}
    </>
  );
}
