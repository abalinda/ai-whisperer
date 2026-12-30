import SwiftUI

/// A session observation and an on-demand resource sample have separate ages.
struct WhispererMachineDetails: View {
    let node: String
    var preview: WhispererSnapshot.Machine? = nil
    var sample: WhispererResources? = nil
    private let bridge = WhispererBridge.shared
    @State private var inspectorID = UUID()

    static var title: String { String(localized: "whisperer.machine.details", defaultValue: "Machine details") }

    private var host: WhispererSnapshot.Machine {
        if let preview { return preview }
        if let live = bridge.machines.first(where: { $0.node == node }) { return live }
        let destination = WhispererRoute(node: node, route: nil)
        return .init(node: node, label: destination.label, online: false, updatedAt: 0, sessions: [], failure: "removed")
    }

    static func status(_ host: WhispererSnapshot.Machine) -> String {
        if host.online { return String(localized: "settings.computers.online", defaultValue: "Online") }
        guard let reason = host.failure else { return String(localized: "settings.computers.offline", defaultValue: "Offline") }
        return failure(reason)
    }

    static func failure(_ reason: String) -> String {
        switch reason {
        case "auth": String(localized: "whisperer.failure.auth", defaultValue: "Authentication failed")
        case "timeout": String(localized: "whisperer.failure.timeout", defaultValue: "Connection timed out")
        case "tool": String(localized: "whisperer.failure.tool", defaultValue: "Required tool unavailable")
        case "unreachable": String(localized: "whisperer.failure.unreachable", defaultValue: "Machine unreachable")
        case "bridge": String(localized: "whisperer.failure.bridge", defaultValue: "Session helper stopped")
        case "connecting": String(localized: "cloud.ports.connecting", defaultValue: "Connecting…")
        case "removed": String(localized: "whisperer.failure.removed", defaultValue: "Machine not configured")
        case "stale": String(localized: "whisperer.failure.stale", defaultValue: "Session data is stale")
        default: String(localized: "whisperer.failure.probe", defaultValue: "Could not read sessions")
        }
    }

    var body: some View {
        let machine = host
        let destination = machine.destination
        let stats = sample ?? bridge.samples[node]
        VStack(alignment: .leading, spacing: 13) {
            HStack(spacing: 10) {
                Image(systemName: destination.symbol).font(.title2).foregroundStyle(.secondary)
                VStack(alignment: .leading, spacing: 2) {
                    HStack(alignment: .firstTextBaseline, spacing: 7) {
                        Text(verbatim: machine.label).font(.headline)
                        Text(verbatim: destination.transport).font(.caption).foregroundStyle(.secondary)
                    }
                    HStack(spacing: 5) {
                        Circle().fill(machine.online ? Color.green : .secondary).frame(width: 6, height: 6)
                        Text(Self.status(machine)).font(.callout).foregroundStyle(.secondary)
                    }
                }
                Spacer(minLength: 4)
                Button(machine.online ? String(localized: "cloudTree.menu.refresh", defaultValue: "Refresh")
                       : String(localized: "common.retry", defaultValue: "Retry")) { bridge.retry(destination) }
                    .disabled(machine.failure == "removed")
                    .accessibilityIdentifier("whisperer.retry." + machine.node)
            }
            if node == "mac" && !machine.online {
                Text(String(localized: "whisperer.machine.local", defaultValue: "You can still open a local shell."))
                    .font(.callout).foregroundStyle(.secondary)
            }
            if machine.online {
                HStack(spacing: 0) {
                    count(String(localized: "whisperer.machine.panes", defaultValue: "tmux panes"), machine.sessions.count)
                    Divider()
                    count(String(localized: "sidebar.status.working", defaultValue: "Working"), machine.working)
                    Divider()
                    count(String(localized: "feed.status.needsInput", defaultValue: "Needs input"), machine.waiting)
                }
                .fixedSize(horizontal: false, vertical: true)
                .padding(.vertical, 10)
                .background(.quaternary, in: RoundedRectangle(cornerRadius: 9))
                if machine.sessions.isEmpty {
                    Text(String(localized: "cli.vault.sessions.empty", defaultValue: "No sessions.")).foregroundStyle(.secondary)
                }
            }
            VStack(alignment: .leading, spacing: 5) {
                age(String(localized: "whisperer.machine.attempt", defaultValue: "Last attempt"),
                    machine.lastAttempt ?? machine.updatedAt)
                age(String(localized: "whisperer.machine.success", defaultValue: "Last success"),
                    machine.lastSuccess ?? (machine.online ? machine.updatedAt : 0))
            }
            Divider()
            if let stats, stats.route == destination.route {
                if let reason = stats.failure {
                    if reason != machine.failure {
                        Text(Self.failure(reason)).font(.callout).foregroundStyle(.secondary)
                    }
                } else {
                    resources(stats)
                }
                age(String(localized: "whisperer.machine.sample", defaultValue: "Resource sample"), stats.sampledAt)
            } else if bridge.stopped || machine.failure == "removed" {
                Text(String(localized: "cloudTree.resources.unavailable", defaultValue: "Unavailable")).foregroundStyle(.secondary)
            } else {
                ProgressView().controlSize(.small).frame(maxWidth: .infinity)
            }
        }
        .padding(16)
        .frame(width: 322, alignment: .leading)
        .fixedSize(horizontal: false, vertical: true)
        .onChange(of: destination, initial: true) { old, new in
            guard preview == nil else { return }
            if old != new { bridge.dismiss(old, id: inspectorID) }
            bridge.inspect(new, id: inspectorID)
        }
        .onDisappear { if preview == nil { bridge.dismiss(destination, id: inspectorID) } }
    }

    private func count(_ title: String, _ value: Int) -> some View {
        VStack(spacing: 2) {
            Text(verbatim: String(value)).font(.title3.weight(.semibold)).monospacedDigit()
            Text(title).font(.caption).foregroundStyle(.secondary).multilineTextAlignment(.center)
        }
        .frame(maxWidth: .infinity)
    }

    private func age(_ title: String, _ milliseconds: Int64) -> some View {
        HStack(alignment: .firstTextBaseline) {
            Text(title).foregroundStyle(.secondary)
            Spacer(minLength: 6)
            if milliseconds > 0 {
                let date = Date(timeIntervalSince1970: Double(milliseconds) / 1000)
                Text(date, style: .relative).help(date.formatted())
            } else {
                Text(verbatim: "—")
            }
        }
        .font(.callout)
    }

    @ViewBuilder private func resources(_ stats: WhispererResources) -> some View {
        if let load = stats.load {
            HStack(alignment: .firstTextBaseline) {
                Text(String(localized: "whisperer.machine.load", defaultValue: "Load average (1 min)")).foregroundStyle(.secondary)
                Spacer()
                Text(load, format: .number.precision(.fractionLength(2))).monospacedDigit()
            }
        }
        if let uptime = stats.uptime {
            HStack(alignment: .firstTextBaseline) {
                Text(String(localized: "whisperer.machine.uptime", defaultValue: "Uptime")).foregroundStyle(.secondary)
                Spacer()
                Text(Duration.seconds(uptime).formatted(.units(allowed: [.days, .hours, .minutes], width: .abbreviated,
                                                               maximumUnitCount: 2)))
            }
        }
        capacity(String(localized: "taskManager.column.memory", defaultValue: "Memory"),
                 total: stats.memoryTotal, free: stats.memoryFree)
        capacity(String(localized: "whisperer.machine.disk", defaultValue: "Home volume"),
                 total: stats.diskTotal, free: stats.diskFree)
    }

    @ViewBuilder private func capacity(_ title: String, total: Double?, free: Double?) -> some View {
        if let total, let free, total > 0, (0...total).contains(free) {
            let usedText = ByteCountFormatter.string(fromByteCount: Int64(total - free), countStyle: .file)
            let totalText = ByteCountFormatter.string(fromByteCount: Int64(total), countStyle: .file)
            VStack(spacing: 4) {
                HStack(alignment: .firstTextBaseline) {
                    Text(title).foregroundStyle(.secondary)
                    Spacer(minLength: 5)
                    Text(verbatim: usedText + " / " + totalText).monospacedDigit()
                }
                ProgressView(value: 1 - free / total).tint(.accentColor)
            }
            .accessibilityElement(children: .combine)
        }
    }
}
