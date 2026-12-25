import SwiftUI

/// The pedal, the MIDI controller and the bridge between them.
struct DevicesView: View {
    /// Opened by the page's Connect: only the list of pedals.
    let choosePedal: Bool

    @ObservedObject private var hub = Hub.shared
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            Group {
                if choosePedal { ChooseView(role: .pedal, done: { dismiss() }) } else { devices }
            }
            .toolbar {
                ToolbarItem(placement: choosePedal ? .cancellationAction : .confirmationAction) {
                    Button(choosePedal ? "Cancel" : "Done") { dismiss() }
                }
            }
        }
        .preferredColorScheme(.dark)
    }

    private var devices: some View {
        List {
            if let problem = hub.bluetoothProblem { Text(problem).foregroundStyle(.orange) }
            ForEach(Role.allCases) { role in
                Section(role == .pedal ? "Pedal" : "MIDI controller") { row(role) }
            }
            Section {
                Toggle("Send the controller to the pedal", isOn: $hub.bridgeOn)
                if let message = hub.lastMessage {
                    LabeledContent("Last message", value: message)
                    LabeledContent("Sent to the pedal", value: "\(hub.passed)")
                }
            } header: {
                Text("MIDI bridge")
            } footer: {
                Text("It goes on with the screen locked or another app in front. Closing the app from the app switcher stops it.")
            }
        }
        .navigationTitle("MIDI bridge")
        .navigationBarTitleDisplayMode(.inline)
    }

    @ViewBuilder private func row(_ role: Role) -> some View {
        if let device = hub.known[role] {
            VStack(alignment: .leading, spacing: 4) {
                LabeledContent(device.name, value: state(role))
                if let problem = hub.problems[role] { Text(problem).font(.footnote).foregroundStyle(.orange) }
            }
            Button("Forget", role: .destructive) { hub.forget(role) }
        }
        NavigationLink(hub.known[role] == nil ? "Choose" : "Choose another") { ChooseView(role: role) }
    }

    private func state(_ role: Role) -> String {
        switch hub.states[role] ?? .off {
        case .ready: return "Connected"
        case .connecting: return "Looking for it…"
        case .off: return "Not connected"
        }
    }
}

struct ChooseView: View {
    let role: Role
    var done: (() -> Void)?

    @ObservedObject private var hub = Hub.shared
    @Environment(\.dismiss) private var dismiss
    @State private var all = false

    private var list: [Hub.Found] {
        let first = hub.found.filter { isPedal($0) == (role == .pedal) }
        return first + hub.found.filter { isPedal($0) != (role == .pedal) }
    }

    private func isPedal(_ d: Hub.Found) -> Bool { d.name.lowercased().hasPrefix("open stomp") }

    var body: some View {
        List {
            if let problem = hub.bluetoothProblem { Text(problem).foregroundStyle(.orange) }
            Section {
                ForEach(list) { device in
                    Button(device.name) {
                        hub.choose(device, as: role)
                        if let done { done() } else { dismiss() }
                    }
                }
                HStack(spacing: 10) {
                    ProgressView()
                    Text("Looking for devices").foregroundStyle(.secondary)
                }
            } footer: {
                Text(role == .pedal
                    ? "Turn the pedal on, with Bluetooth on in its settings. Close other apps that use it."
                    : "Turn the controller on. If it doesn't show, disconnect it from other phones and computers.")
            }
            Section { Toggle("Show every Bluetooth device", isOn: $all) }
        }
        .navigationTitle(role == .pedal ? "Choose your pedal" : "Choose your controller")
        .navigationBarTitleDisplayMode(.inline)
        .onAppear { hub.scan(all: all) }
        .onChange(of: all) { hub.scan(all: $0) }
        .onDisappear { hub.stopScan() }
    }
}
