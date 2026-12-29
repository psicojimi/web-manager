//! The single app's Bluetooth MIDI bridge (the iPhone app's Hub.swift and BleMidi.swift, on the Mac): a controller's
//! messages go on to the pedal, over its USB MIDI port or in the Bluetooth link the engine already holds. One way
//! only, SysEx left out (on the pedal it carries the Manager's own data).

use serde::{Deserialize, Serialize};

const SERVICE: &str = "03b80e5a-ede8-4b33-a751-6ce34ec4c700";
const CHARACTERISTIC: &str = "7772e5db-3868-4112-a1a9-f2669d106bf3";

/// Takes the MIDI messages out of BLE-MIDI packets.
#[derive(Default)]
pub struct Decoder {
    status: u8,
    data: Vec<u8>,
    sysex: bool,
}

impl Decoder {
    pub fn feed(&mut self, packet: &[u8]) -> Vec<Vec<u8>> {
        let mut out = Vec::new();
        if packet.len() < 3 || packet[0] & 0x80 == 0 {
            return out;
        }
        // (after a timestamp a byte with its top bit set is a status; otherwise it is a timestamp)
        let mut after_time = false;
        self.data.clear();
        if !self.sysex {
            self.status = 0; // (running status holds inside one packet only)
        }
        for &b in &packet[1..] {
            if b < 0x80 {
                after_time = false;
                if self.sysex || self.status == 0 {
                    continue;
                }
                self.data.push(b);
                if self.data.len() == if matches!(self.status & 0xF0, 0xC0 | 0xD0) { 1 } else { 2 } {
                    out.push([&[self.status][..], &self.data].concat());
                    self.data.clear();
                }
            } else if !after_time {
                after_time = true;
            } else {
                after_time = false;
                match b {
                    // clock, start, stop: at any point, and nothing else changes
                    0xF8..=0xFF => {
                        if matches!(b, 0xF8 | 0xFA | 0xFB | 0xFC) {
                            out.push(vec![b]);
                        }
                    }
                    0xF0..=0xF7 => {
                        self.sysex = b == 0xF0;
                        self.status = 0;
                        self.data.clear();
                    }
                    _ => {
                        self.sysex = false;
                        self.status = b;
                        self.data.clear();
                    }
                }
            }
        }
        out
    }
}

pub fn describe(m: &[u8]) -> String {
    let Some(&s) = m.first() else { return String::new() };
    let (a, b, ch) = (m.get(1).copied().unwrap_or(0), m.get(2).copied().unwrap_or(0), (s & 15) + 1);
    match s & 0xF0 {
        0x80 => format!("Note {a} off, channel {ch}"),
        0x90 => format!("Note {a} {}, channel {ch}", if b == 0 { "off" } else { "on" }),
        0xA0 => format!("Key pressure {a}, channel {ch}"),
        0xB0 => format!("CC {a}, value {b}, channel {ch}"),
        0xC0 => format!("Program change {a}, channel {ch}"),
        0xD0 => format!("Pressure {a}, channel {ch}"),
        0xE0 => format!("Pitch bend, channel {ch}"),
        _ => match s {
            0xF8 => "Clock",
            0xFC => "Stop",
            _ => "Start",
        }
        .into(),
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Device {
    pub id: String,
    pub name: String,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Config {
    pub on: bool,
    pub controller: Option<Device>,
}

impl Default for Config {
    fn default() -> Config {
        Config { on: true, controller: None }
    }
}

#[derive(Serialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub enum Link {
    #[default]
    Off,
    Connecting,
    Ready,
}

/// What the page shows.
#[derive(Serialize, Clone, Default)]
#[serde(rename_all = "camelCase")]
pub struct State {
    pub on: bool,
    pub controller: Option<Device>,
    pub link: Link,
    pub problem: Option<String>,
    pub bluetooth: Option<String>,
    pub found: Vec<Device>,
    pub last_message: Option<String>,
    pub passed: u32,
    /// Why the last message didn't reach the pedal.
    pub send_error: Option<String>,
}

#[derive(Default)]
pub struct Core {
    pub config: Config,
    pub state: State,
    /// Looking for devices for the page: true, all of them; false, those that say they are MIDI.
    pub scan: Option<bool>,
    decoder: Decoder,
    log: std::collections::VecDeque<String>,
    since: Option<std::time::Instant>,
}

/// Lines the log keeps.
const LOG_LINES: usize = 600;

/// The pedal's USB MIDI destination among the Mac's: Open Stomp's own ("Open Stomp MIDI", or the product's name), else
/// a stock pedal's. Never one made by Bluetooth.
pub fn pedal_port(names: &[String]) -> Option<usize> {
    let usable = |n: &str| !n.ends_with(" (Bluetooth)") && !n.contains("Bluetooth");
    let find = |want: &dyn Fn(&str) -> bool| names.iter().position(|n| usable(n) && want(n));
    find(&|n| n.to_lowercase().contains("open stomp midi"))
        .or_else(|| find(&|n| n.to_lowercase().contains("open stomp")))
        .or_else(|| find(&|n| open_stomp::is_stomp_port(n) && !open_stomp::is_bluez_port(n)))
}

impl Core {
    pub fn new(config: Config) -> Core {
        Core { config, ..Default::default() }
    }
    pub fn snapshot(&self) -> State {
        State { on: self.config.on, controller: self.config.controller.clone(), ..self.state.clone() }
    }
    pub fn note(&mut self, line: impl AsRef<str>) {
        let t = self.since.get_or_insert_with(std::time::Instant::now).elapsed();
        if self.log.len() >= LOG_LINES {
            self.log.pop_front();
        }
        self.log.push_back(format!("{:>9.3} {}", t.as_secs_f64(), line.as_ref()));
    }
    pub fn log_text(&self) -> String {
        self.log.iter().map(|l| format!("{l}\n")).collect()
    }
    /// The controller to be connected to now.
    pub fn wanted(&self) -> Option<&Device> {
        self.config.controller.as_ref().filter(|_| self.config.on)
    }
    pub fn link(&mut self, link: Link) {
        if link != Link::Ready {
            self.decoder = Decoder::default();
        }
        self.state.link = link;
    }
    /// A packet from the controller. `send` says how the pedal got the message, or why not: with the pedal away it is
    /// lost, as a press played late would be worse.
    pub fn packet(&mut self, packet: &[u8], send: &mut dyn FnMut(&[u8]) -> Result<String, String>) {
        let messages = self.decoder.feed(packet);
        self.note(format!("from the controller {packet:02X?}: {} message(s)", messages.len()));
        for m in messages {
            self.state.last_message = Some(describe(&m));
            if !self.config.on {
                self.note("  not sent: the bridge is off");
                continue;
            }
            match send(&m) {
                Ok(how) => {
                    self.note(format!("  {} -> {how}", describe(&m)));
                    self.state.passed += 1;
                    self.state.send_error = None;
                }
                Err(why) => {
                    self.note(format!("  {} not sent: {why}", describe(&m)));
                    self.state.send_error = Some(why);
                }
            }
        }
    }
}

#[cfg(not(any(target_os = "wasi", target_os = "ios")))]
pub mod radio {
    //! The Bluetooth and MIDI ports: a thread of its own, which looks at [`Core`] a few times a second.
    use super::{CHARACTERISTIC, Core, Device, Link, SERVICE, pedal_port};
    use btleplug::api::{Central, CentralState, Manager as _, Peripheral as _, RetrievePeripheralsOptions, ScanFilter};
    use btleplug::platform::{Manager, Peripheral, PeripheralId};
    use futures_util::StreamExt;
    use std::sync::{Arc, Mutex};
    use std::time::{Duration, Instant};

    const NO_BLUETOOTH: &str = "Bluetooth is off, or this app isn't allowed to use it (System Settings > Privacy & Security > Bluetooth).";

    pub type Send = Box<dyn FnMut(&[u8]) -> Result<String, String> + std::marker::Send>;

    pub fn start(core: Arc<Mutex<Core>>, send: Send) {
        let _ = std::thread::Builder::new().name("midi-bridge".into()).spawn(move || {
            let Ok(rt) = tokio::runtime::Builder::new_current_thread().enable_all().build() else { return };
            rt.block_on(run(core, Arc::new(Mutex::new(send))));
        });
    }

    /// macOS tells a program about ports that come and go on the run loop of the thread that made its first MIDI
    /// client: made here (from the main thread, at start), and kept.
    pub fn keep_midi_alive() {
        if let Ok(m) = midir::MidiOutput::new("Open Stomp") {
            std::mem::forget(m);
        }
    }

    /// The pedal's own USB MIDI port, kept open while it takes what is sent.
    pub fn usb_sender() -> impl FnMut(&[u8]) -> Result<String, String> + std::marker::Send {
        let mut out: Option<(String, midir::MidiOutputConnection)> = None;
        move |m: &[u8]| {
            let mut why = String::new();
            for _ in 0..2 {
                if out.is_none() {
                    let midi = midir::MidiOutput::new("Open Stomp bridge").map_err(|e| format!("no MIDI: {e}"))?;
                    let ports = midi.ports();
                    let names: Vec<String> = ports.iter().map(|p| midi.port_name(p).unwrap_or_default()).collect();
                    let Some(i) = pedal_port(&names) else { return Err(format!("the pedal's USB MIDI port isn't there (ports: {names:?})")) };
                    match midi.connect(&ports[i], "bridge") {
                        Ok(c) => out = Some((names[i].clone(), c)),
                        Err(e) => return Err(format!("can't open {:?}: {e}", names[i])),
                    }
                }
                let Some((name, o)) = out.as_mut() else { break };
                match o.send(m) {
                    Ok(()) => return Ok(format!("USB MIDI port {name:?}")),
                    Err(e) => why = format!("sending to {name:?} failed: {e}"),
                }
                out = None;
            }
            Err(why)
        }
    }

    async fn run(core: Arc<Mutex<Core>>, send: Arc<Mutex<Send>>) {
        let mut adapter = None;
        let mut scanning: Option<bool> = None;
        let mut held: Option<(Peripheral, tokio::task::JoinHandle<()>)> = None;
        let mut seen: Option<String> = None;
        let mut not_on: Option<Instant> = None;
        loop {
            tokio::time::sleep(Duration::from_millis(400)).await;
            let (wanted, look) = {
                let c = core.lock().unwrap();
                (c.wanted().cloned(), c.scan)
            };
            // (nothing asked for: Bluetooth isn't touched, so no permission is asked either)
            if wanted.is_none() && look.is_none() && held.is_none() && scanning.is_none() {
                continue;
            }
            if adapter.is_none() {
                adapter = match Manager::new().await {
                    Ok(m) => m.adapters().await.ok().and_then(|a| a.into_iter().next()),
                    Err(e) => {
                        core.lock().unwrap().note(format!("no Bluetooth manager: {e}"));
                        None
                    }
                };
            }
            let state = match &adapter {
                Some(a) => a.adapter_state().await.ok(),
                None => None,
            };
            // Only when it says it is on: just after the app starts it doesn't know yet, and a search asked for then
            // is ignored by macOS for good.
            let on = state == Some(CentralState::PoweredOn);
            let word = format!("{state:?}");
            if seen.as_ref() != Some(&word) {
                core.lock().unwrap().note(format!("Bluetooth adapter: {word}"));
                seen = Some(word);
            }
            if on {
                not_on = None;
            }
            // (off, or not allowed, which shows as never getting ready)
            let tell = state == Some(CentralState::PoweredOff) || !on && not_on.get_or_insert_with(Instant::now).elapsed() > Duration::from_secs(5);
            core.lock().unwrap().state.bluetooth = tell.then(|| NO_BLUETOOTH.to_owned());
            // let go of what is no longer wanted, or is gone
            let keep = match &held {
                Some((p, _)) => on && wanted.as_ref().is_some_and(|w| w.id == p.id().to_string()) && p.is_connected().await.unwrap_or(false),
                None => true,
            };
            if !keep && let Some((p, task)) = held.take() {
                task.abort();
                let _ = p.disconnect().await;
                let mut c = core.lock().unwrap();
                c.note("controller disconnected");
                c.link(Link::Off);
            }
            let Some(a) = adapter.as_ref().filter(|_| on) else {
                scanning = None;
                // (kept while it gets ready: a new one would start over)
                if state.is_none() {
                    adapter = None;
                }
                continue;
            };
            let search = look.or((wanted.is_some() && held.is_none()).then_some(true));
            if search != scanning {
                let _ = a.stop_scan().await;
                if let Some(all) = search {
                    let services = if all { Vec::new() } else { SERVICE.parse().ok().into_iter().collect() };
                    let r = a.start_scan(ScanFilter { services }).await;
                    core.lock().unwrap().note(format!("searching (all devices: {all}): {r:?}"));
                }
                scanning = search;
            }
            if look.is_none() && (wanted.is_none() || held.is_some()) {
                continue;
            }
            let mut found = Vec::new();
            let mut target = None;
            // as on the iPhone: the chosen one by its identifier, and those the Mac is connected to already, neither
            // of which needs to announce itself
            let known = RetrievePeripheralsOptions {
                identifiers: wanted.as_ref().filter(|_| held.is_none()).and_then(|w| serde_json::from_value::<PeripheralId>(w.id.as_str().into()).ok()).map(|id| vec![id]),
                services: SERVICE.parse().ok().map(|s| vec![s]),
            };
            let mut all = a.retrieve_peripherals(known).await.unwrap_or_default();
            all.extend(a.peripherals().await.unwrap_or_default());
            for p in all {
                let id = p.id().to_string();
                if held.is_none() && target.is_none() && wanted.as_ref().is_some_and(|w| w.id == id) {
                    target = Some(p.clone());
                }
                if let Some(name) = p.properties().await.ok().flatten().and_then(|x| x.local_name).filter(|n| !n.is_empty() && !n.to_lowercase().starts_with("open stomp"))
                    && !found.iter().any(|d: &Device| d.id == id)
                {
                    found.push(Device { id, name });
                }
            }
            if look.is_some() {
                // (while the list is open nothing is connected: it would freeze the list)
                found.sort_by(|a, b| a.name.cmp(&b.name));
                core.lock().unwrap().state.found = found;
                continue;
            }
            let Some(p) = target else { continue };
            {
                let mut c = core.lock().unwrap();
                c.note(format!("connecting to {}", p.id()));
                c.link(Link::Connecting);
            }
            match tokio::time::timeout(Duration::from_secs(10), attach(&p, core.clone(), send.clone())).await {
                Ok(Ok(task)) => {
                    let mut c = core.lock().unwrap();
                    c.note("controller connected and listening");
                    c.state.problem = None;
                    c.link(Link::Ready);
                    held = Some((p, task));
                }
                Ok(Err(e)) => {
                    let _ = p.disconnect().await;
                    let mut c = core.lock().unwrap();
                    c.note(format!("connection failed: {e}"));
                    c.state.problem = Some(e);
                    c.link(Link::Off);
                }
                // (not there yet: it stays "Looking for it…", and is tried again)
                Err(_) => {
                    let _ = p.disconnect().await;
                    core.lock().unwrap().note("no answer yet");
                }
            }
        }
    }

    async fn attach(p: &Peripheral, core: Arc<Mutex<Core>>, send: Arc<Mutex<Send>>) -> Result<tokio::task::JoinHandle<()>, String> {
        let e = |e: btleplug::Error| e.to_string();
        p.connect().await.map_err(e)?;
        p.discover_services().await.map_err(e)?;
        let c = p.characteristics().into_iter().find(|c| c.uuid.to_string().eq_ignore_ascii_case(CHARACTERISTIC)).ok_or("It isn't a Bluetooth MIDI device.")?;
        let mut notes = p.notifications().await.map_err(e)?;
        p.subscribe(&c).await.map_err(e)?;
        Ok(tokio::spawn(async move {
            while let Some(n) = notes.next().await {
                let mut send = send.lock().unwrap();
                core.lock().unwrap().packet(&n.value, &mut **send);
            }
        }))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn core() -> Core {
        Core::new(Config { on: true, controller: Some(Device { id: "1".into(), name: "Pedalboard".into() }) })
    }
    fn run(c: &mut Core, packet: &[u8]) -> Vec<Vec<u8>> {
        let mut got = Vec::new();
        c.packet(packet, &mut |m| {
            got.push(m.to_vec());
            Ok("test".into())
        });
        got
    }

    #[test]
    fn messages_are_taken_out_and_sysex_left_out() {
        let mut c = core();
        // a CC, running status, a clock, a program change; then SysEx over two packets
        assert_eq!(run(&mut c, &[0x80, 0x81, 0xB0, 1, 2, 3, 4, 0x82, 0xF8, 0x83, 0xC1, 5]), [vec![0xB0, 1, 2], vec![0xB0, 3, 4], vec![0xF8], vec![0xC1, 5]]);
        assert!(run(&mut c, &[0x80, 0x81, 0xF0, 0x7D, 1]).is_empty());
        assert_eq!(run(&mut c, &[0x80, 2, 3, 0x82, 0xF7, 0x83, 0x90, 60, 0]), [vec![0x90, 60, 0]]);
        assert_eq!(c.state.last_message.as_deref(), Some("Note 60 off, channel 1"));
    }

    #[test]
    fn a_burst_is_all_passed_and_nothing_is_counted_with_the_pedal_away() {
        let mut c = core();
        for i in 0..500u16 {
            assert_eq!(run(&mut c, &[0x80, 0x81, 0xB0, 7, (i % 128) as u8]).len(), 1);
        }
        assert_eq!(c.state.passed, 500);
        c.packet(&[0x80, 0x81, 0xC0, 1], &mut |_| Err("away".into()));
        assert_eq!(c.state.passed, 500);
        assert_eq!(c.state.send_error.as_deref(), Some("away"));
        assert!(c.log_text().contains("not sent: away") && c.log_text().lines().count() <= LOG_LINES);
    }

    #[test]
    fn a_lost_controller_starts_clean_and_off_wants_nothing() {
        let mut c = core();
        assert!(run(&mut c, &[0x80, 0x81, 0xF0, 1]).is_empty());
        c.link(Link::Off);
        assert_eq!(run(&mut c, &[0x80, 0x81, 0xC0, 3]), [vec![0xC0, 3]]);
        assert!(c.wanted().is_some());
        c.config.on = false;
        assert!(c.wanted().is_none());
        assert!(run(&mut c, &[0x80, 0x81, 0xC0, 3]).is_empty());
    }

    #[test]
    fn the_pedals_usb_port_is_found_by_open_stomps_names_and_never_a_bluetooth_one() {
        let pick = |names: &[&str]| pedal_port(&names.iter().map(|n| n.to_string()).collect::<Vec<_>>());
        assert_eq!(pick(&["IAC", "Open Stomp custom firmware"]), Some(1));
        assert_eq!(pick(&["Open Stomp custom firmware Open Stomp status", "Open Stomp custom firmware Open Stomp MIDI"]), Some(1));
        assert_eq!(pick(&["JME STOMPBOX"]), Some(0));
        assert_eq!(pick(&["Open Stomp Bluetooth", "Open Stomp (Bluetooth)", "IAC"]), None);
    }
}
