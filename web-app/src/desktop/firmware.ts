/**
 * Installing firmware in one go: the file is checked before anything, one confirmation, then everything else by
 * itself (waiting for update mode, writing, sending again after a cut, checking what was written after the restart).
 * The checks are the engine's (app/src-tauri/src/install.rs and the open-stomp-flash crate).
 */
export type Source = { type: "file"; path: string } | { type: "restore" };
export type Choice = { type: "backup"; id: string } | { type: "none"; boot: number };

export interface Summary {
  ok: boolean;
  kind: "openStomp" | "official" | "restore" | "unknown";
  failures: string[];
  version: string | null;
  fileName: string;
  token: string;
  noBackup: boolean;
}

export interface Plan {
  source: Source;
  backup: Choice;
  summary: Summary;
}

/** A plan kept while it is under way. `written`: all of it was sent, only the check is left. */
export type Kept = Plan & { written?: boolean };

export type Step =
  | { at: "idle" }
  | { at: "preparing"; text: string }
  | { at: "model" }
  | { at: "confirm"; plan: Plan; warnings: string[] }
  | { at: "waiting"; text: string }
  | { at: "writing"; done: number; total: number }
  | { at: "restart"; text: string }
  | { at: "done"; text: string }
  | { at: "failed"; text: string; again: boolean };

export interface Api {
  invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T>;
  sleep(ms: number): Promise<void>;
  /** Kept across a restart of the app. */
  store: { get(): string | null; set(v: string | null): void };
  /** The battery as the pedal last said it, or null. */
  battery(): number | null;
}

export const MODELS = { dual: 0x60040000, tiny: 0x60080000 };
const TRIES = 3;
const BACK_WAIT = 180; // seconds for the pedal to come back after writing
const POLL = 500;

/** What to do with a pedal whose update was cut. */
/** How update mode is entered (the loader's boot program looks at the switches and the USB power only at power-on). */
export const ENTER =
  "With the USB cable plugged into this Mac, switch the pedal off. Hold BOTH footswitches down, then switch it on, and keep holding them for two seconds more.";

/** Whether this puts original firmware back, over what Open Stomp keeps on the pedal. */
const goesBack = (source: Source, summary: Summary) => source.type === "restore" || summary.kind === "official" || summary.kind === "restore";

export const RECOVER =
  "Don't switch the pedal on normally. Keep the cable in, switch it off, hold BOTH footswitches and switch it on: the update then carries on by itself.";

interface InstallState {
  device: { state: string; text?: string };
  flash: { stage: string; done: number; total: number; text: string } | null;
  backup: { stage: string; text: string; backup: { id: string } | null } | null;
}
interface Snapshot {
  state: { connected: boolean; version: string | null; busy?: string | null; message?: { text: string; error: boolean } | null };
}

export class Updater {
  step: Step = { at: "idle" };
  private stopped = false;
  private listeners = new Set<() => void>();

  constructor(private api: Api) {}

  subscribe = (l: () => void) => {
    this.listeners.add(l);
    return () => void this.listeners.delete(l);
  };

  snapshot = () => this.step;

  private go(step: Step) {
    this.step = step;
    this.listeners.forEach((l) => l());
  }

  /** An update the app (or the Mac) left unfinished. */
  pending(): Kept | null {
    try {
      return JSON.parse(this.api.store.get() ?? "null") as Kept | null;
    } catch {
      return null;
    }
  }

  private keep(plan: Plan, written: boolean) {
    this.api.store.set(JSON.stringify({ ...plan, written }));
  }

  forget() {
    this.api.store.set(null);
    this.go({ at: "idle" });
  }

  cancel() {
    if (this.step.at === "writing") return;
    // (written already: not checking it leaves nothing unfinished)
    if (this.step.at === "restart") this.api.store.set(null);
    this.stopped = true;
    void this.api.invoke("install_watch", { on: false });
    this.go({ at: "idle" });
  }

  private pedal = () => this.api.invoke<Snapshot>("fw_snapshot").then((s) => s.state);
  private state = () => this.api.invoke<InstallState>("install_state");

  /** Everything up to the one question. `file`: null for the newest release. `boot`: the model, if it was asked. */
  async prepare(what: { file: string | null } | "restore", boot?: number): Promise<void> {
    this.stopped = false;
    try {
      // (after "Disconnect" the pedal would not be seen, now or after the restart)
      await this.api.invoke("fw_hold", { on: false });
      let source: Source;
      if (what === "restore") source = { type: "restore" };
      else if (what.file) source = { type: "file", path: what.file };
      else {
        this.go({ at: "preparing", text: "Looking for the newest firmware…" });
        const found = await this.api.invoke<{ stable: { version: string; usable?: boolean } | null }>("fw_release_check");
        if (!found.stable) throw "No firmware release was found.";
        this.go({ at: "preparing", text: `Downloading ${found.stable.version}…` });
        source = { type: "file", path: await this.api.invoke<string>("fw_release_download", { beta: false }) };
      }
      const backup = await this.choose(source, boot);
      if (!backup || this.stopped) return;
      this.go({ at: "preparing", text: "Checking the file…" });
      const summary = await this.api.invoke<Summary>("install_check", { source, backup });
      if (this.stopped) return;
      if (!summary.ok) return this.go({ at: "failed", again: false, text: `This file can't be installed: ${summary.failures.join("; ")}. Nothing was changed.` });
      const warnings: string[] = [];
      const battery = this.api.battery();
      if (battery != null && battery < 30) warnings.push(`The pedal's battery is at ${battery}%. Charge it first, or keep it plugged in.`);
      // (SORAN's own file overwrites the same places as a restore does)
      const original = goesBack(source, summary);
      const pedal = await this.pedal();
      if (summary.kind === "unknown") warnings.push("This file is neither Open Stomp nor SORAN's official firmware.");
      if (backup.type === "none" && !/model=/.test(pedal.version ?? ""))
        warnings.push("There is no backup of this pedal: its own firmware and data can't be put back.");
      if (original && !pedal.connected)
        warnings.push("The pedal isn't connected, so your presets and models can't be saved first: they will be lost.");
      if (original)
        warnings.push(
          "Putting the original firmware back has a moment where a power cut or a pulled cable, followed by a normal power-on, can leave the pedal unusable. If anything stops it, power on with BOTH footswitches only.",
        );
      this.go({ at: "confirm", plan: { source, backup, summary }, warnings });
    } catch (e) {
      this.go({ at: "failed", again: false, text: `${e} Nothing was changed.` });
    }
  }

  /** The backup to check against: this pedal's own, a new one of an original pedal, or only its model. */
  private async choose(source: Source, boot?: number): Promise<Choice | null> {
    const pedal = await this.pedal();
    const backups = await this.api.invoke<{ id: string; valid: boolean }[]>("install_backups");
    const model = /model=(\d+)/.exec(pedal.connected ? (pedal.version ?? "") : "")?.[1];
    if (pedal.connected) {
      const mine = await this.api.invoke<string[]>("install_match").catch(() => [] as string[]);
      if (mine[0]) return { type: "backup", id: mine[0] };
    }
    if (source.type === "restore") {
      const good = backups.filter((b) => b.valid);
      if (!pedal.connected && good.length === 1) return { type: "backup", id: good[0].id };
      throw "Connect the pedal whose original firmware you want back: its backup is needed.";
    }
    if (model && model !== "0") return { type: "none", boot: model === "3" ? MODELS.tiny : MODELS.dual };
    if (boot) return { type: "none", boot };
    // (a pedal still with its original firmware: back it up first, by itself)
    const started = await this.api.invoke("install_backup_start").then(
      () => true,
      () => false,
    );
    if (!started) {
      this.go({ at: "model" });
      return null;
    }
    for (;;) {
      const job = (await this.state()).backup;
      if (this.stopped) {
        void this.api.invoke("install_backup_cancel");
        return null;
      }
      if (job?.stage === "done" && job.backup) return { type: "backup", id: job.backup.id };
      if (job?.stage === "failed" || job?.stage === "cancelled") throw job.text;
      this.go({ at: "preparing", text: job?.text ?? "Backing up the pedal…" });
      await this.api.sleep(POLL);
    }
  }

  /** Before the original firmware goes back: the presets and models it would overwrite are saved. */
  private async saveData(): Promise<void> {
    if (!(await this.pedal()).connected) return;
    this.go({ at: "preparing", text: "Backing up your presets and models…" });
    // (an earlier message must not pass for this backup's)
    await this.api.invoke("fw_job", { job: { type: "clearMessage" } });
    await this.api.invoke("fw_job", { job: { type: "dataBackup" } });
    for (let i = 0; i < 1200 && !this.stopped; i++) {
      await this.api.sleep(POLL);
      const s = (await this.api.invoke<Snapshot>("fw_snapshot")).state;
      if (s.busy || !s.message) continue;
      if (s.message.error) throw s.message.text;
      return;
    }
    if (!this.stopped) throw "Backing up your data took too long.";
  }

  /** The one "yes": the rest happens by itself. */
  async install(plan: Kept): Promise<void> {
    this.stopped = false;
    // (at once: the question closing behind the "yes" must not count as a "no")
    this.go({ at: "preparing", text: "Starting…" });
    try {
      await this.api.invoke("fw_hold", { on: false });
      if (plan.written) return await this.after(plan);
      if (goesBack(plan.source, plan.summary) && !this.pending()) await this.saveData();
    } catch (e) {
      return this.go({ at: "failed", again: false, text: `${e} Nothing was changed.` });
    }
    if (!this.stopped) await this.write(plan);
  }

  private async write(plan: Plan): Promise<void> {
    // (something kept from before: the pedal may be half written already)
    const before = this.api.store.get();
    await this.api.invoke("install_dismiss");
    let tries = 0;
    let why = "";
    // whether the pedal was seen to go off, and then to come back as itself (not in update mode)
    let off = false;
    let normal = false;
    while (!this.stopped) {
      // (asked again each time: the other window's Install page turns the watch off when left)
      await this.api.invoke("install_watch", { on: true });
      const { device } = await this.state();
      if (device.state !== "one") {
        const problem = device.state === "several" ? "More than one pedal is in update mode: leave just one connected. " : device.text ? `${device.text} ` : "";
        if (!(await this.pedal()).connected) {
          off = true;
          normal = false;
        } else if (off) normal = true;
        this.go({
          at: "waiting",
          text: `${why}${problem}${normal ? "The pedal started normally, not in update mode: try again. " : ""}${tries || before ? RECOVER : ENTER}`,
        });
        await this.api.sleep(POLL);
        continue;
      }
      // (kept from here on: if the app or the Mac stops now, it is offered again)
      this.keep(plan, false);
      this.go({ at: "writing", done: 0, total: 0 });
      let error: string;
      try {
        await this.api.invoke("install_flash", { source: plan.source, backup: plan.backup, token: plan.summary.token });
        error = await this.follow();
      } catch (e) {
        // the engine refused: nothing was sent this time
        if (String(e).includes("No pedal in update mode")) {
          if (!tries) this.api.store.set(before);
          await this.api.sleep(POLL);
          continue;
        }
        if (!tries) {
          this.api.store.set(before);
          await this.api.invoke("install_watch", { on: false });
          return this.go({ at: "failed", again: !!before, text: `${e} ${before ? RECOVER : "Nothing was written."}` });
        }
        error = String(e);
      }
      if (!error) return this.after(plan);
      tries += 1;
      if (tries >= TRIES) {
        await this.api.invoke("install_watch", { on: false });
        return this.go({ at: "failed", again: true, text: `${error} ${RECOVER}` });
      }
      why = error.startsWith("The update") ? `${error}. ` : `The update stopped (${error}). `;
      this.go({ at: "waiting", text: `${why}${RECOVER}` });
      await this.api.sleep(3000);
    }
  }

  /** The write to its end: "" or why it stopped. */
  private async follow(): Promise<string> {
    for (let gone = 0; ; ) {
      const job = (await this.state()).flash;
      // (the other window can clear a finished job before it was seen here)
      if (!job && ++gone > 10) return "How the write ended isn't known";
      if (job?.stage === "done") return "";
      if (job?.stage === "failed") return job.text;
      if (job) this.go({ at: "writing", done: job.done, total: job.total });
      await this.api.sleep(POLL);
    }
  }

  private async after(plan: Plan): Promise<void> {
    await this.api.invoke("install_watch", { on: false });
    if (plan.summary.kind !== "openStomp" || plan.source.type !== "file") {
      this.api.store.set(null);
      return this.go({ at: "done", text: "Written. Switch the pedal off and on, without holding anything." });
    }
    this.keep(plan, true);
    const bad = (text: string, again: boolean) => {
      // ("Try again" then sends it again)
      this.keep(plan, !again);
      this.go({ at: "failed", again: true, text });
    };
    let failed = 0;
    for (let i = 0; i < (BACK_WAIT * 1000) / POLL; i++) {
      this.go({ at: "restart", text: "Written. Switch the pedal off and on, without holding anything, to check it." });
      await this.api.sleep(POLL);
      if (this.stopped) return;
      const pedal = await this.pedal();
      if (!pedal.connected || !pedal.version) continue;
      this.go({ at: "restart", text: "Checking what was written…" });
      let right: boolean;
      try {
        right = await this.api.invoke<boolean>("install_verify", { path: plan.source.path });
      } catch (e) {
        // (still reading the pedal after connecting, over Bluetooth above all: asked again)
        if (++failed < 6) {
          await this.api.sleep(5000);
          continue;
        }
        return bad(`It couldn't be checked: ${e}.`, false);
      }
      if (this.stopped) return;
      if (!right) return bad(`The pedal doesn't hold what was sent. Install again. ${RECOVER}`, true);
      this.api.store.set(null);
      return this.go({ at: "done", text: `Updated and checked: the pedal runs ${pedal.version.split(" model=")[0]}.` });
    }
    bad(`The pedal didn't come back. If it shows "Update incomplete" or stays dark: ${RECOVER}`, true);
  }
}
