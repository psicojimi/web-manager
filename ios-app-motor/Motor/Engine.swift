import SwiftUI
import WebKit

/// The engine's entry (app/src-tauri/src/main.rs): runs until the app ends.
@_silgen_name("stomp_engine_run") private func stompEngineRun()

struct TestPage: UIViewRepresentable {
    let web: WKWebView
    func makeUIView(context: Context) -> WKWebView { web }
    func updateUIView(_ web: WKWebView, context: Context) {}
}

/// Frames for one of the engine's streams: it waits for them on its own threads.
final class Frames {
    private let lock = NSCondition()
    private var waiting: [Data] = []
    private var ended = false

    func push(_ data: Data) {
        lock.lock(); waiting.append(data); lock.signal(); lock.unlock()
    }

    func end() {
        lock.lock(); ended = true; lock.broadcast(); lock.unlock()
    }

    /// The length, -1 when none came in time, -2 when the stream has ended.
    func read(_ timeoutMs: Int32, into: UnsafeMutablePointer<UInt8>, cap: Int) -> Int32 {
        lock.lock(); defer { lock.unlock() }
        let until = timeoutMs < 0 ? Date.distantFuture : Date(timeIntervalSinceNow: Double(timeoutMs) / 1000)
        while waiting.isEmpty && !ended {
            if !lock.wait(until: until) { return -1 }
        }
        guard !waiting.isEmpty else { return -2 }
        let data = waiting.removeFirst()
        let n = min(data.count, cap)
        data.copyBytes(to: into, count: n)
        return Int32(n)
    }
}

/// What the browser is to the browser build (web/host): answers the engine's calls, and passes the page's commands.
final class Engine: NSObject, ObservableObject, WKScriptMessageHandler {
    enum Panel: Identifiable {
        case devices, choosePedal
        var id: Self { self }
    }

    static let shared = Engine()
    @Published var panel: Panel?
    private(set) var web: WKWebView!

    private let lock = NSLock()
    private var streams: [Int32: Frames] = [0: Frames()] // (0: the page's commands)
    private var nextStream: Int32 = 0
    private var notify: Int32?
    private var attached = false
    private var started = false
    private var ready = false
    private var early: [String] = []

    override private init() {
        super.init()
        let config = WKWebViewConfiguration()
        config.userContentController.add(self, name: "engine")
        web = WKWebView(frame: .zero, configuration: config)
        if let url = Bundle.main.url(forResource: "index", withExtension: "html") {
            web.loadFileURL(url, allowingReadAccessTo: url.deletingLastPathComponent())
        }
        Hub.shared.onPacket = { [weak self] data in self?.stream(self?.notify)?.push(data) }
        Hub.shared.onGone = { [weak self] in self?.gone() }
    }

    func start() {
        guard !started else { return }
        started = true
        let root = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        try? FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
        setenv("STOMP_ROOT", root.path, 1)
        let thread = Thread { stompEngineRun() }
        thread.stackSize = 8 << 20
        thread.start()
    }

    func panelClosed() {}

    private func stream(_ id: Int32?) -> Frames? {
        lock.lock(); defer { lock.unlock() }
        return id.flatMap { streams[$0] }
    }

    private func gone() {
        lock.lock()
        attached = false
        let old = notify.flatMap { streams.removeValue(forKey: $0) }
        notify = nil
        lock.unlock()
        old?.end()
    }

    // MARK: the page

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let text = message.body as? String else { return }
        switch text {
        case "choose": panel = .choosePedal
        case "bridge": panel = .devices
        default: stream(0)?.push(Data(text.utf8))
        }
    }

    private func toPage(_ js: String) {
        DispatchQueue.main.async { self.web.evaluateJavaScript(js, completionHandler: nil) }
    }

    // MARK: the engine (any of its threads)

    /// Runs `work` on the main queue (Hub's) and waits for its `done`.
    private func onHub(_ work: @escaping (@escaping (Error?) -> Void) -> Void) throws {
        let finished = DispatchSemaphore(value: 0)
        var failure: Error?
        DispatchQueue.main.async { work { failure = $0; finished.signal() } }
        if finished.wait(timeout: .now() + 20) == .timedOut { throw AppError("Bluetooth didn't answer.") }
        if let failure { throw failure }
    }

    private func pedal() -> [[String: Any]] {
        lock.lock(); let on = attached; lock.unlock()
        let known = DispatchQueue.main.sync { Hub.shared.known[.pedal] }
        return known.map { [["id": $0.id.uuidString, "name": $0.name, "connected": on]] } ?? []
    }

    private func json(_ value: Any) throws -> Data {
        try JSONSerialization.data(withJSONObject: value, options: .fragmentsAllowed)
    }

    func call(_ op: String, _ args: Any, _ data: Data) throws -> Data {
        switch op {
        case "ble_available": return try json(true)
        case "ble_list": return try json(pedal())
        case "ble_mtu": return try json(23) // (as the browser build: 20-byte packets)
        case "ble_connect":
            try onHub { Hub.shared.attach(id: args as? String ?? "", done: $0) }
            lock.lock(); attached = true; lock.unlock()
        case "ble_disconnect":
            DispatchQueue.main.async { Hub.shared.detach() }
            gone()
        case "ble_notify":
            lock.lock(); defer { lock.unlock() }
            nextStream += 1
            streams[nextStream] = Frames()
            notify = nextStream
            return try json(nextStream)
        case "ble_write": try onHub { Hub.shared.write(data, done: $0) }
        case "midi_list", "serial_list", "hid_list": return try json([Any]())
        default: throw AppError("Not available on iPhone and iPad: \(op)")
        }
        return Data()
    }

    func post(_ op: String, _ args: Any, _ data: Data) {
        let body = data.base64EncodedString()
        switch op {
        case "event": toPage("engine.event('\(args as? String ?? "")','\(body)')")
        case "reply":
            let a = args as? [String: Any] ?? [:]
            toPage("engine.reply(\(a["id"] as? Int ?? -1),\(a["ok"] as? Bool ?? false),'\(body)')")
        case "ready": toPage("engine.ready()")
        default: break
        }
    }

    func read(_ stream: Int32, _ timeoutMs: Int32, _ into: UnsafeMutablePointer<UInt8>, _ cap: Int) -> Int32 {
        self.stream(stream)?.read(timeoutMs, into: into, cap: cap) ?? -2
    }
}

// MARK: the functions the engine calls (web/shims/webhost)

private let answerKey = "stompAnswer"

private func parts(_ op: UnsafePointer<UInt8>, _ opLen: Int, _ json: UnsafePointer<UInt8>, _ jsonLen: Int, _ data: UnsafePointer<UInt8>, _ dataLen: Int) -> (String, Any, Data) {
    let name = String(decoding: UnsafeBufferPointer(start: op, count: opLen), as: UTF8.self)
    let args = (try? JSONSerialization.jsonObject(with: Data(bytes: json, count: jsonLen), options: .fragmentsAllowed)) ?? NSNull()
    return (name, args, Data(bytes: data, count: dataLen))
}

@_cdecl("stomp_call")
func stompCall(_ op: UnsafePointer<UInt8>, _ opLen: Int, _ json: UnsafePointer<UInt8>, _ jsonLen: Int, _ data: UnsafePointer<UInt8>, _ dataLen: Int) -> Int32 {
    let (name, args, bytes) = parts(op, opLen, json, jsonLen, data, dataLen)
    do {
        let answer = try Engine.shared.call(name, args, bytes)
        Thread.current.threadDictionary[answerKey] = answer
        return Int32(answer.count)
    } catch {
        let text = Data(error.localizedDescription.utf8)
        Thread.current.threadDictionary[answerKey] = text
        return -Int32(text.count) - 1
    }
}

@_cdecl("stomp_take")
func stompTake(_ into: UnsafeMutablePointer<UInt8>, _ len: Int) {
    (Thread.current.threadDictionary[answerKey] as? Data)?.copyBytes(to: into, count: len)
}

@_cdecl("stomp_post")
func stompPost(_ op: UnsafePointer<UInt8>, _ opLen: Int, _ json: UnsafePointer<UInt8>, _ jsonLen: Int, _ data: UnsafePointer<UInt8>, _ dataLen: Int) {
    let (name, args, bytes) = parts(op, opLen, json, jsonLen, data, dataLen)
    Engine.shared.post(name, args, bytes)
}

@_cdecl("stomp_stream_read")
func stompStreamRead(_ stream: Int32, _ timeoutMs: Int32, _ into: UnsafeMutablePointer<UInt8>, _ cap: Int) -> Int32 {
    Engine.shared.read(stream, timeoutMs, into, cap)
}
