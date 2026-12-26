import CoreBluetooth
import UIKit

enum Role: String, CaseIterable, Identifiable {
    case pedal, controller
    var id: String { rawValue }
}

struct AppError: LocalizedError {
    let errorDescription: String?
    init(_ text: String) { errorDescription = text }
}

/// The app's Bluetooth: the pedal, shared by the page and the bridge, and the MIDI controller, whose messages go to the
/// pedal. All in CoreBluetooth, not CoreMIDI: iOS then wakes the app for each packet with the screen locked, and a
/// connection asked for stays asked for until the device is back. Everything runs on the main queue.
final class Hub: NSObject, ObservableObject {
    static let shared = Hub()

    static let service = CBUUID(string: "03B80E5A-EDE8-4B33-A751-6CE34EC4C700")
    private static let characteristic = CBUUID(string: "7772E5DB-3868-4112-A1A9-F2669D106BF3")

    struct Known: Codable, Equatable {
        let id: UUID
        let name: String
    }

    struct Found: Identifiable {
        let peripheral: CBPeripheral
        let name: String
        var id: UUID { peripheral.identifier }
    }

    enum LinkState: Equatable {
        case off, connecting, ready
    }

    private final class Link {
        var peripheral: CBPeripheral?
        var characteristic: CBCharacteristic?
        var wrote = false
        var awaitingWrite = false
    }

    @Published private(set) var known: [Role: Known] = [:]
    @Published private(set) var states: [Role: LinkState] = [.pedal: .off, .controller: .off]
    @Published private(set) var problems: [Role: String] = [:]
    @Published private(set) var found: [Found] = []
    @Published private(set) var bluetooth: CBManagerState = .unknown
    @Published private(set) var lastMessage: String?
    @Published private(set) var passed = 0
    @Published var bridgeOn = UserDefaults.standard.object(forKey: "bridge") as? Bool ?? true {
        didSet {
            UserDefaults.standard.set(bridgeOn, forKey: "bridge")
            sync()
        }
    }

    /// The page's: what the pedal sends, and that it is gone.
    var onPacket: ((Data) -> Void)?
    var onGone: (() -> Void)?

    private var central: CBCentralManager!
    private var links: [Role: Link] = [.pedal: Link(), .controller: Link()]
    private var restored: [CBPeripheral] = []
    private var decoder = BleMidiDecoder()
    private var scanning: Bool?

    private var pageAttached = false {
        didSet { UIApplication.shared.isIdleTimerDisabled = pageAttached }
    }
    private var pageWaits: ((Error?) -> Void)?
    private var pageWaitNumber = 0

    /// To the pedal: the page's packets in order, and the controller's messages, which go in between its SysEx.
    private var pageOut: [(data: Data, done: (Error?) -> Void)] = []
    private var bridgeOut: [Data] = []
    private var sysexOpen = false
    private var lastPageWrite = Date.distantPast
    private static let sysexWait = 0.3

    private override init() {
        super.init()
        for role in Role.allCases {
            if let data = UserDefaults.standard.data(forKey: role.rawValue) {
                known[role] = try? JSONDecoder().decode(Known.self, from: data)
            }
        }
        central = CBCentralManager(delegate: self, queue: .main, options: [CBCentralManagerOptionRestoreIdentifierKey: "open-stomp"])
    }

    // MARK: which devices

    var bridging: Bool { bridgeOn && known[.pedal] != nil && known[.controller] != nil }

    private func wanted(_ role: Role) -> Bool {
        guard known[role] != nil else { return false }
        return bridging || (role == .pedal && (pageAttached || pageWaits != nil))
    }

    func choose(_ device: Found, as role: Role) {
        let other: Role = role == .pedal ? .controller : .pedal
        if known[other]?.id == device.id { forget(other) }
        if known[role]?.id != device.id { drop(role) }
        restored.removeAll { $0.identifier == device.id }
        restored.append(device.peripheral)
        save(Known(id: device.id, name: device.name), as: role)
        sync()
    }

    func forget(_ role: Role) {
        drop(role)
        save(nil, as: role)
        sync()
    }

    private func save(_ device: Known?, as role: Role) {
        known[role] = device
        UserDefaults.standard.set(device.flatMap { try? JSONEncoder().encode($0) }, forKey: role.rawValue)
    }

    // MARK: looking for devices

    /// all: also those that don't say they are MIDI devices.
    func scan(all: Bool) {
        scanning = all
        found = []
        guard central.state == .poweredOn else { return }
        // (a device connected already, to this app or to iOS, doesn't announce itself)
        for p in central.retrieveConnectedPeripherals(withServices: [Self.service]) { add(p, name: p.name) }
        central.scanForPeripherals(withServices: all ? nil : [Self.service])
    }

    func stopScan() {
        scanning = nil
        if central.state == .poweredOn { central.stopScan() }
    }

    private func add(_ p: CBPeripheral, name: String?) {
        guard let name, !name.isEmpty, !found.contains(where: { $0.id == p.identifier }) else { return }
        found.append(Found(peripheral: p, name: name))
    }

    // MARK: connections

    /// Connects what is wanted and lets go of the rest.
    private func sync() {
        guard central.state == .poweredOn else { return }
        for role in Role.allCases {
            guard wanted(role), let device = known[role] else {
                drop(role)
                continue
            }
            let link = links[role]!
            if link.peripheral == nil {
                link.peripheral = restored.first { $0.identifier == device.id } ?? central.retrievePeripherals(withIdentifiers: [device.id]).first
                link.peripheral?.delegate = self
            }
            guard let p = link.peripheral else {
                problems[role] = "iOS doesn't know this device any more. Choose it again."
                continue
            }
            guard states[role] == .off else { continue }
            states[role] = .connecting
            if p.state == .connected { discover(p) } else { central.connect(p) }
        }
    }

    private func drop(_ role: Role) {
        let link = links[role]!
        guard let p = link.peripheral else { return }
        links[role] = Link()
        lost(role)
        problems[role] = nil
        if central.state == .poweredOn { central.cancelPeripheralConnection(p) }
    }

    /// What there is to clear when a connection ends, whoever ended it.
    private func lost(_ role: Role) {
        let link = links[role]!
        link.characteristic = nil
        link.wrote = false
        link.awaitingWrite = false
        let wasReady = states[role] == .ready
        states[role] = .off
        if role == .controller {
            decoder.reset()
            return
        }
        bridgeOut = []
        sysexOpen = false
        failPageWrites()
        if wasReady && pageAttached {
            pageAttached = false
            onGone?()
        }
    }

    private func role(of p: CBPeripheral) -> Role? {
        links.first { $0.value.peripheral?.identifier == p.identifier }?.key
    }

    private func discover(_ p: CBPeripheral) {
        p.discoverServices([Self.service])
    }

    private func ready(_ role: Role) {
        guard states[role] != .ready else { return }
        states[role] = .ready
        problems[role] = nil
        if role == .pedal { finishPageWait(nil) }
    }

    private func fail(_ role: Role, _ text: String) {
        problems[role] = text
        if role == .pedal { finishPageWait(AppError(text)) }
    }

    // MARK: the page

    /// Connects the pedal for the page, or finds it connected.
    func attach(id: String, done: @escaping (Error?) -> Void) {
        finishPageWait(AppError("Disconnected"))
        guard bluetooth == .poweredOn || bluetooth == .unknown || bluetooth == .resetting else {
            return done(AppError(bluetoothProblem ?? "Bluetooth isn't available."))
        }
        guard known[.pedal]?.id.uuidString == id else { return done(AppError("Another pedal was chosen. Connect again.")) }
        pageWaitNumber += 1
        let number = pageWaitNumber
        pageWaits = { [weak self] error in
            if error == nil { self?.pageAttached = true }
            done(error)
        }
        if states[.pedal] == .ready { return finishPageWait(nil) }
        sync()
        DispatchQueue.main.asyncAfter(deadline: .now() + 12) { [weak self] in
            guard let self, self.pageWaitNumber == number, self.pageWaits != nil else { return }
            self.finishPageWait(AppError(self.problems[.pedal] ?? "The pedal doesn't answer. Turn it on, with Bluetooth on in its settings, then try again."))
            self.sync()
        }
    }

    private func finishPageWait(_ error: Error?) {
        let wait = pageWaits
        pageWaits = nil
        wait?(error)
    }

    /// The page lets go of the pedal. The bridge may still hold it.
    func detach() {
        finishPageWait(AppError("Disconnected"))
        pageAttached = false
        failPageWrites()
        sync()
    }

    func write(_ data: Data, done: @escaping (Error?) -> Void) {
        guard pageAttached, states[.pedal] == .ready else { return done(AppError("The pedal isn't connected.")) }
        pageOut.append((data, done))
        pump()
    }

    private func failPageWrites() {
        let waiting = pageOut
        pageOut = []
        for w in waiting { w.done(AppError("The pedal isn't connected.")) }
    }

    // MARK: to the pedal

    private func pass(_ message: [UInt8]) {
        lastMessage = BleMidi.describe(message)
        // (with the pedal away it is lost: a press played late would be worse)
        guard bridging, states[.pedal] == .ready else { return }
        passed += 1
        bridgeOut.append(BleMidi.packet(message))
        pump()
    }

    private func pump() {
        let link = links[.pedal]!
        guard let p = link.peripheral, let c = link.characteristic, states[.pedal] == .ready else { return }
        let type: CBCharacteristicWriteType = c.properties.contains(.writeWithoutResponse) ? .withoutResponse : .withResponse
        while true {
            // A message inside the page's SysEx would break it: it waits for its end, unless the page fell silent.
            let held = sysexOpen && Date().timeIntervalSince(lastPageWrite) < Self.sysexWait
            let fromBridge = !bridgeOut.isEmpty && !held
            guard fromBridge || !pageOut.isEmpty else {
                if !bridgeOut.isEmpty {
                    DispatchQueue.main.asyncAfter(deadline: .now() + Self.sysexWait) { [weak self] in self?.pump() }
                }
                return
            }
            // (before the first write iOS may say no and never call back)
            if type == .withoutResponse ? (link.wrote && !p.canSendWriteWithoutResponse) : link.awaitingWrite { return }
            link.wrote = true
            link.awaitingWrite = type == .withResponse
            if fromBridge {
                p.writeValue(bridgeOut.removeFirst(), for: c, type: type)
            } else {
                let next = pageOut.removeFirst()
                p.writeValue(next.data, for: c, type: type)
                sysexOpen = BleMidi.sysexOpen(after: next.data, was: sysexOpen)
                lastPageWrite = Date()
                next.done(nil)
            }
        }
    }

    var bluetoothProblem: String? {
        switch bluetooth {
        case .poweredOff: return "Bluetooth is off. Turn it on in Settings or Control Center."
        case .unauthorized: return "Open Stomp may not use Bluetooth. Allow it in Settings › Apps › Open Stomp."
        case .unsupported: return "This device has no Bluetooth for MIDI."
        default: return nil
        }
    }
}

extension Hub: CBCentralManagerDelegate {
    func centralManager(_ central: CBCentralManager, willRestoreState dict: [String: Any]) {
        restored = dict[CBCentralManagerRestoredStatePeripheralsKey] as? [CBPeripheral] ?? []
    }

    func centralManagerDidUpdateState(_ central: CBCentralManager) {
        bluetooth = central.state
        if central.state == .poweredOn {
            // (what iOS kept from before the app was closed, and nobody wants now)
            let ids = Role.allCases.compactMap { wanted($0) ? known[$0]?.id : nil }
            for p in restored where !ids.contains(p.identifier) { central.cancelPeripheralConnection(p) }
            sync()
            if let scanning { scan(all: scanning) }
        } else {
            for role in Role.allCases {
                lost(role)
                links[role] = Link()
            }
            restored = []
            if let bluetoothProblem { finishPageWait(AppError(bluetoothProblem)) }
        }
    }

    func centralManager(_ central: CBCentralManager, didDiscover p: CBPeripheral, advertisementData: [String: Any], rssi: NSNumber) {
        add(p, name: advertisementData[CBAdvertisementDataLocalNameKey] as? String ?? p.name)
    }

    func centralManager(_ central: CBCentralManager, didConnect p: CBPeripheral) {
        if role(of: p) != nil { discover(p) }
    }

    func centralManager(_ central: CBCentralManager, didFailToConnect p: CBPeripheral, error: Error?) {
        guard let role = role(of: p) else { return }
        lost(role)
        fail(role, reason(error) ?? "It can't be connected.")
        DispatchQueue.main.asyncAfter(deadline: .now() + 2) { [weak self] in self?.sync() }
    }

    func centralManager(_ central: CBCentralManager, didDisconnectPeripheral p: CBPeripheral, error: Error?) {
        guard let role = role(of: p) else { return }
        let early = states[role] != .ready
        lost(role)
        if early {
            if let text = reason(error) { fail(role, text) }
            DispatchQueue.main.asyncAfter(deadline: .now() + 2) { [weak self] in self?.sync() }
        } else {
            sync() // (at once: in the background there may be no later; iOS connects it whenever it is back)
        }
    }

    private func reason(_ error: Error?) -> String? {
        guard let error else { return nil }
        if (error as? CBError)?.code == .peerRemovedPairingInformation {
            return "Its pairing is out of date. In Settings › Bluetooth, forget it, then choose it again here."
        }
        return error.localizedDescription
    }
}

extension Hub: CBPeripheralDelegate {
    func peripheral(_ p: CBPeripheral, didDiscoverServices error: Error?) {
        guard let role = role(of: p) else { return }
        guard let service = p.services?.first(where: { $0.uuid == Self.service }) else {
            return fail(role, "It doesn't offer MIDI over Bluetooth.")
        }
        p.discoverCharacteristics([Self.characteristic], for: service)
    }

    func peripheral(_ p: CBPeripheral, didDiscoverCharacteristicsFor service: CBService, error: Error?) {
        guard let role = role(of: p) else { return }
        guard let c = service.characteristics?.first(where: { $0.uuid == Self.characteristic }) else {
            return fail(role, "It doesn't offer MIDI over Bluetooth.")
        }
        links[role]!.characteristic = c
        // The BLE-MIDI standard has the host read it first (pairing starts there); its answer isn't a message.
        if role == .controller && c.properties.contains(.read) && !c.isNotifying { p.readValue(for: c) } else { p.setNotifyValue(true, for: c) }
    }

    func peripheral(_ p: CBPeripheral, didUpdateNotificationStateFor c: CBCharacteristic, error: Error?) {
        guard let role = role(of: p) else { return }
        if c.isNotifying { ready(role) } else { fail(role, reason(error) ?? "It doesn't send MIDI.") }
    }

    func peripheral(_ p: CBPeripheral, didUpdateValueFor c: CBCharacteristic, error: Error?) {
        guard let role = role(of: p) else { return }
        guard states[role] == .ready else {
            if !c.isNotifying { p.setNotifyValue(true, for: c) }
            return
        }
        guard error == nil, let value = c.value else { return }
        switch role {
        case .controller:
            for message in decoder.feed([UInt8](value)) { pass(message) }
        case .pedal:
            if pageAttached { onPacket?(value) }
        }
    }

    func peripheralIsReady(toSendWriteWithoutResponse p: CBPeripheral) {
        if role(of: p) == .pedal { pump() }
    }

    func peripheral(_ p: CBPeripheral, didWriteValueFor c: CBCharacteristic, error: Error?) {
        guard role(of: p) == .pedal else { return }
        links[.pedal]!.awaitingWrite = false
        pump()
    }

    func peripheral(_ p: CBPeripheral, didModifyServices invalidated: [CBService]) {
        guard let role = role(of: p), invalidated.contains(where: { $0.uuid == Self.service }) else { return }
        lost(role)
        states[role] = .connecting
        discover(p)
    }
}
