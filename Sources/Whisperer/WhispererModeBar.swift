import SwiftUI

struct WhispererModeBar: View {
    @Binding var machines: Bool
    let pinned: Bool?
    let pin: () -> Void
    @State private var showUsage = false
    private let bridge = WhispererBridge.shared
    static var machineLabel: String { String(localized: "whisperer.machines", defaultValue: "Machines") }

    var body: some View {
        let workspaces = String(localized: "cloudTree.group.workspaces", defaultValue: "Workspaces")
        let pinLabel = pinned == true
            ? String(localized: "contextMenu.unpinWorkspace", defaultValue: "Unpin Workspace")
            : String(localized: "contextMenu.pinWorkspace", defaultValue: "Pin Workspace")
        VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 4) {
                ViewThatFits(in: .horizontal) {
                    HStack(spacing: 2) {
                        segment(workspaces, icon: nil, selection: false)
                        segment(Self.machineLabel, icon: nil, selection: true)
                    }
                    .fixedSize()
                    HStack(spacing: 2) {
                        segment(workspaces, icon: "rectangle.stack", selection: false)
                        segment(Self.machineLabel, icon: "server.rack", selection: true)
                    }
                }
                .padding(2)
                .background(.quaternary, in: RoundedRectangle(cornerRadius: 7))
                Spacer(minLength: 0)
                if let pinned, !machines {
                    Button(action: pin) {
                        Image(systemName: pinned ? "pin.fill" : "pin")
                            .foregroundStyle(pinned ? Color.accentColor : .secondary)
                            .frame(width: 21, height: 24).contentShape(Rectangle())
                    }
                    .accessibilityLabel(pinLabel).help(pinLabel)
                    .accessibilityIdentifier("whisperer.pinSelected")
                }
                Button { showUsage.toggle() } label: {
                    Image(systemName: "gauge.with.dots.needle.50percent")
                        .frame(width: 21, height: 24).contentShape(Rectangle())
                }
                .accessibilityLabel(WhispererUsageView.title).help(WhispererUsageView.title)
                .accessibilityIdentifier("whisperer.usage")
                .popover(isPresented: $showUsage) { WhispererUsageView() }
            }
            .buttonStyle(.plain)
            if bridge.resumePaused || bridge.configurationInvalid || bridge.stopped {
                Button {
                    machines = true
                    bridge.resumePaused = false
                    bridge.startIfNeeded()
                } label: {
                    Label(statusText, systemImage: "exclamationmark.triangle")
                        .font(.caption).foregroundStyle(.secondary).multilineTextAlignment(.leading)
                }
                .buttonStyle(.plain)
            }
        }
        .padding(.horizontal, 9)
        .padding(.vertical, 4)
    }

    private func segment(_ label: String, icon: String?, selection: Bool) -> some View {
        Button { machines = selection } label: {
            Group {
                if let icon { Image(systemName: icon).frame(minWidth: 28) }
                else { Text(label).lineLimit(1) }
            }
            .font(.system(size: 11, weight: machines == selection ? .semibold : .medium))
            .foregroundStyle(machines == selection ? Color.primary : .secondary)
            .frame(height: 21).padding(.horizontal, 6)
            .background {
                if machines == selection {
                    RoundedRectangle(cornerRadius: 5)
                        .fill(Color(nsColor: .controlBackgroundColor))
                        .shadow(color: .black.opacity(0.10), radius: 1, y: 1)
                }
            }
            .contentShape(Rectangle())
        }
        .help(label)
        .accessibilityLabel(label)
        .accessibilityAddTraits(machines == selection ? .isSelected : [])
        .accessibilityIdentifier(selection ? "whisperer.machines" : "whisperer.workspaces")
    }

    private var statusText: String {
        if bridge.stopped { return WhispererMachineDetails.failure("bridge") }
        if bridge.configurationInvalid {
            return String(localized: "whisperer.configuration.invalid", defaultValue: "Check machines.json")
        }
        return String(localized: "whisperer.resume.paused", defaultValue: "Reconnect paused. Review in Machines.")
    }
}
