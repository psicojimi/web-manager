import SwiftUI

/// Test app for the single app (phase 2): the Manager's Rust engine (ios-engine/) over this app's own Bluetooth
/// (Hub.swift and BleMidi.swift, the current app's files, unchanged: the MIDI bridge is the same).
@main
struct MotorApp: App {
    @StateObject private var engine = Engine.shared

    init() {
        _ = Hub.shared // (also when iOS starts the app in the background: the bridge goes on)
    }

    var body: some Scene {
        WindowGroup {
            WebPage(web: engine.web)
                .ignoresSafeArea()
                .sheet(item: $engine.panel, onDismiss: engine.panelClosed) { panel in
                    DevicesView(choosePedal: panel == .choosePedal)
                }
                .onAppear { engine.start() }
        }
    }
}
