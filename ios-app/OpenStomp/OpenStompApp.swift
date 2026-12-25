import SwiftUI

@main
struct OpenStompApp: App {
    @StateObject private var page = PageModel()

    init() {
        _ = Hub.shared // (also when iOS starts the app in the background, with no window: the bridge goes on)
    }

    var body: some Scene {
        WindowGroup {
            WebPage(model: page)
                .ignoresSafeArea()
                .background(Color(red: 0x0C / 255, green: 0x0E / 255, blue: 0x12 / 255).ignoresSafeArea())
                .sheet(item: $page.panel, onDismiss: page.panelClosed) { panel in
                    DevicesView(choosePedal: panel == .choosePedal)
                }
                #if DEBUG
                .onAppear { // (for the screenshots of .github/workflows/ios-app.yml: -panel devices)
                    if UserDefaults.standard.string(forKey: "panel") == "devices" { page.panel = .devices }
                }
                #endif
        }
    }
}
