import SwiftUI
import UniformTypeIdentifiers
import WebKit

/// The web Manager, from the app's own files, so it needs no internet.
struct WebPage: UIViewRepresentable {
    let model: PageModel

    func makeUIView(context: Context) -> WKWebView { model.web }
    func updateUIView(_ web: WKWebView, context: Context) {}
}

@MainActor
final class PageModel: NSObject, ObservableObject {
    enum Panel: Identifiable {
        case devices, choosePedal
        var id: Self { self }
    }

    @Published var panel: Panel?

    private static let scheme = "openstomp"
    private(set) var web: WKWebView!
    private let hub = Hub.shared
    private var requests: [@MainActor (Any?, String?) -> Void] = []
    private var downloads: [ObjectIdentifier: URL] = [:]

    override init() {
        super.init()
        let config = WKWebViewConfiguration()
        config.setURLSchemeHandler(self, forURLScheme: Self.scheme)
        config.userContentController.addScriptMessageHandler(self, contentWorld: .page, name: "openStomp")
        if let url = Bundle.main.url(forResource: "bluetooth", withExtension: "js"), let js = try? String(contentsOf: url, encoding: .utf8) {
            config.userContentController.addUserScript(WKUserScript(source: js, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        }
        web = WKWebView(frame: .zero, configuration: config)
        web.navigationDelegate = self
        web.isOpaque = false
        web.backgroundColor = UIColor(red: 0x0C / 255, green: 0x0E / 255, blue: 0x12 / 255, alpha: 1)
        web.scrollView.contentInsetAdjustmentBehavior = .never
        web.scrollView.bounces = false
        #if DEBUG
        web.isInspectable = true
        #endif
        hub.onPacket = { [weak self] data in
            // (behind another app the page sleeps: it asks the pedal again when it is back)
            guard UIApplication.shared.applicationState != .background else { return }
            self?.run("openStompApp.packet('\(data.base64EncodedString())')")
        }
        hub.onGone = { [weak self] in self?.run("openStompApp.gone()") }
        load()
    }

    private func load() {
        web.load(URLRequest(url: URL(string: "\(Self.scheme)://app/index.html")!))
    }

    private func run(_ js: String) {
        web.evaluateJavaScript(js, completionHandler: nil)
    }

    /// The panel closed: the page asked for a pedal and has one now, or not.
    func panelClosed() {
        let waiting = requests
        requests = []
        for reply in waiting {
            if let pedal = hub.known[.pedal] { reply(["id": pedal.id.uuidString, "name": pedal.name], nil) } else { reply(nil, "No pedal was chosen.") }
        }
    }
}

extension PageModel: WKScriptMessageHandlerWithReply {
    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage, replyHandler: @escaping @MainActor @Sendable (Any?, String?) -> Void) {
        let body = message.body as? [String: Any] ?? [:]
        let done = { (error: Error?) in replyHandler(error == nil ? true : nil, error?.localizedDescription) }
        switch body["op"] as? String {
        case "request":
            requests.append(replyHandler)
            if hub.known[.pedal] != nil { panelClosed() } else { panel = .choosePedal }
        case "connect":
            hub.attach(id: body["id"] as? String ?? "", done: done)
        case "write":
            guard let text = body["data"] as? String, let data = Data(base64Encoded: text) else { return done(AppError("Nothing to send")) }
            hub.write(data, done: done)
        case "detach":
            hub.detach()
            done(nil)
        case "devices":
            panel = .devices
            done(nil)
        default:
            done(AppError("Unknown request"))
        }
    }
}

extension PageModel: WKURLSchemeHandler {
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

extension PageModel: WKNavigationDelegate, WKDownloadDelegate {
    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping @MainActor @Sendable (WKNavigationActionPolicy) -> Void) {
        if action.shouldPerformDownload { return decisionHandler(.download) }
        guard let url = action.request.url, ["http", "https", "mailto"].contains(url.scheme) else { return decisionHandler(.allow) }
        UIApplication.shared.open(url)
        decisionHandler(.cancel)
    }

    func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) {
        hub.detach() // (a page loaded again starts without a pedal)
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
