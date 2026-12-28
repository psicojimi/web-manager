import SwiftUI
import UniformTypeIdentifiers
import WebKit

/// The engine's entry (app/src-tauri/src/main.rs): runs until the app ends.
@_silgen_name("stomp_engine_run") private func stompEngineRun()

struct WebPage: UIViewRepresentable {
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
    /// Diagnosis (Xcode's console): what goes between the engine and the pedal.
    private var written = 0, received = 0, taken = 0

    @Published var panel: Panel?
    private(set) var web: WKWebView!

    private let lock = NSLock()
    private var streams: [Int32: Frames] = [0: Frames()] // (0: the page's commands)
    private var nextStream: Int32 = 0
    private var downloads: [ObjectIdentifier: URL] = [:]
    private var notify: Int32?
    private var attached = false
    /// The person disconnected: the engine doesn't see the pedal until asked for again.
    private var held = false
    private var started = false

    override private init() {
        super.init()
        let config = WKWebViewConfiguration()
        config.setURLSchemeHandler(self, forURLScheme: "openstomp")
        config.userContentController.add(self, name: "engine")
        // (nativeApp.ts: the page's buttons for the list of devices)
        let js = "window.openStompApp = { showDevices: () => window.webkit.messageHandlers.engine.postMessage('bridge') };"
        config.userContentController.addUserScript(WKUserScript(source: js, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        web = WKWebView(frame: .zero, configuration: config)
        web.navigationDelegate = self
        web.isOpaque = false
        web.backgroundColor = UIColor(red: 0x0C / 255, green: 0x0E / 255, blue: 0x12 / 255, alpha: 1)
        web.scrollView.contentInsetAdjustmentBehavior = .never
        web.scrollView.bounces = false
        #if DEBUG
        web.isInspectable = true
        #endif
        load()
        Hub.shared.onPacket = { [weak self] data in
            guard let self else { return }
            let to = self.stream(self.notify)
            to?.push(data)
            self.count(\.received, data, "from the pedal\(to == nil ? " (NOBODY LISTENING)" : "")")
        }
        Hub.shared.onGone = { [weak self] in self?.note("the Bluetooth link went"); self?.gone() }
        Timer.scheduledTimer(withTimeInterval: 5, repeats: true) { [weak self] _ in
            guard let self else { return }
            self.note("written \(self.written), from the pedal \(self.received), taken by the engine \(self.taken), stream \(self.notify ?? -1)")
        }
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

    private func load() {
        web.load(URLRequest(url: URL(string: "openstomp://app/index.html")!))
    }

    /// The list closed: with a pedal chosen the engine finds it; without one the page stops waiting.
    func panelClosed() {
        if Hub.shared.known[.pedal] == nil { toPage("window.engine?.cancelled()") }
    }

    private func setHeld(_ value: Bool) {
        lock.lock(); held = value; lock.unlock()
    }

    private func note(_ text: String) {
        print("[diag] \(String(format: "%.2f", ProcessInfo.processInfo.systemUptime)) \(text)")
    }

    /// Counts a packet, and shows the first ones.
    private func count(_ counter: ReferenceWritableKeyPath<Engine, Int>, _ data: Data, _ what: String) {
        lock.lock()
        self[keyPath: counter] += 1
        let n = self[keyPath: counter]
        lock.unlock()
        if n <= 8 { note("\(what) #\(n), \(data.count) bytes: \(data.prefix(16).map { String(format: "%02x", $0) }.joined(separator: " "))") }
    }

    private func stream(_ id: Int32?) -> Frames? {
        lock.lock(); defer { lock.unlock() }
        return id.flatMap { streams[$0] }
    }

    private func gone() {
        note("stream closed")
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
        if text.first != "{" { note("page: \(text)") }
        switch text {
        case "connect":
            setHeld(false)
            if Hub.shared.known[.pedal] == nil { panel = .choosePedal }
        case "disconnect":
            setHeld(true)
            Hub.shared.detach()
            gone()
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
        lock.lock(); let on = attached, off = held; lock.unlock()
        if off { return [] }
        let known = DispatchQueue.main.sync { Hub.shared.known[.pedal] }
        return known.map { [["id": $0.id.uuidString, "name": $0.name, "connected": on]] } ?? []
    }

    private func json(_ value: Any) throws -> Data {
        try JSONSerialization.data(withJSONObject: value, options: .fragmentsAllowed)
    }

    func call(_ op: String, _ args: Any, _ data: Data) throws -> Data {
        if op == "ble_write" { count(\.written, data, "to the pedal") }
        else if op.hasPrefix("ble_") && op != "ble_list" && op != "ble_available" { note("engine: \(op)") }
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
        case "ble_write":
            do { try onHub { Hub.shared.write(data, done: $0) } } catch { note("write failed: \(error.localizedDescription)"); throw error }
        case "midi_list", "serial_list", "hid_list": return try json([Any]())
        default: throw AppError("Not available on iPhone and iPad: \(op)")
        }
        return Data()
    }

    func post(_ op: String, _ args: Any, _ data: Data) {
        let body = data.base64EncodedString()
        switch op {
        case "event":
            // (behind another app the page sleeps: it asks for everything when it is back)
            DispatchQueue.main.async {
                guard UIApplication.shared.applicationState != .background else { return }
                self.toPage("window.engine?.event('\(args as? String ?? "")','\(body)')")
            }
        case "reply":
            let a = args as? [String: Any] ?? [:]
            toPage("window.engine?.reply(\(a["id"] as? Int ?? -1),\(a["ok"] as? Bool ?? false),'\(body)')")
        default: break
        }
    }

    func read(_ stream: Int32, _ timeoutMs: Int32, _ into: UnsafeMutablePointer<UInt8>, _ cap: Int) -> Int32 {
        let n = self.stream(stream)?.read(timeoutMs, into: into, cap: cap) ?? -2
        if stream != 0 && n > 0 { lock.lock(); taken += 1; lock.unlock() }
        return n
    }
}

// MARK: the web Manager, from the app's own files (as WebPage.swift in the current app)

extension Engine: WKURLSchemeHandler {
    func webView(_ webView: WKWebView, start task: WKURLSchemeTask) {
        guard let url = task.request.url, let root = Bundle.main.url(forResource: "Web", withExtension: nil)?.standardizedFileURL else {
            return task.didFailWithError(URLError(.fileDoesNotExist))
        }
        let path = url.path.isEmpty || url.path == "/" ? "/index.html" : url.path
        let file = root.appendingPathComponent(path).standardizedFileURL
        guard file.path.hasPrefix(root.path + "/"), let data = try? Data(contentsOf: file) else {
            return task.didFailWithError(URLError(.fileDoesNotExist))
        }
        let ext = file.pathExtension
        let type = ext == "js" ? "text/javascript" : UTType(filenameExtension: ext)?.preferredMIMEType ?? "application/octet-stream"
        let headers = ["Content-Type": type.hasPrefix("text/") ? "\(type); charset=utf-8" : type, "Content-Length": "\(data.count)", "Cache-Control": "no-cache"]
        task.didReceive(HTTPURLResponse(url: url, statusCode: 200, httpVersion: "HTTP/1.1", headerFields: headers)!)
        task.didReceive(data)
        task.didFinish()
    }

    func webView(_ webView: WKWebView, stop task: WKURLSchemeTask) {}
}

extension Engine: WKNavigationDelegate, WKDownloadDelegate {
    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping @MainActor @Sendable (WKNavigationActionPolicy) -> Void) {
        // (a file the page saves, as the log: the share sheet)
        if action.shouldPerformDownload { return decisionHandler(.download) }
        guard let url = action.request.url, ["http", "https", "mailto"].contains(url.scheme) else { return decisionHandler(.allow) }
        UIApplication.shared.open(url)
        decisionHandler(.cancel)
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        load()
    }

    func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) {
        download.delegate = self
    }

    func download(_ download: WKDownload, decideDestinationUsing response: URLResponse, suggestedFilename: String, completionHandler: @escaping @MainActor @Sendable (URL?) -> Void) {
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        let file = folder.appendingPathComponent(suggestedFilename)
        downloads[ObjectIdentifier(download)] = file
        completionHandler(file)
    }

    func downloadDidFinish(_ download: WKDownload) {
        guard let file = downloads.removeValue(forKey: ObjectIdentifier(download)), var top = web.window?.rootViewController else { return }
        while let next = top.presentedViewController { top = next }
        let sheet = UIActivityViewController(activityItems: [file], applicationActivities: nil)
        sheet.popoverPresentationController?.sourceView = web
        sheet.popoverPresentationController?.sourceRect = CGRect(x: web.bounds.midX, y: web.bounds.midY, width: 1, height: 1)
        top.present(sheet, animated: true)
    }

    func download(_ download: WKDownload, didFailWithError error: Error, resumeData: Data?) {
        downloads.removeValue(forKey: ObjectIdentifier(download))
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
