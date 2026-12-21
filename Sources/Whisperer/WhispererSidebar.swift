import SwiftUI

struct WhispererSidebar: View {
    let onOpen: (WhispererSession) -> Void
    let onClose: () -> Void

    var previewMachines: [WhispererSnapshot.Machine]? = nil
    private var machines: [WhispererSnapshot.Machine] { previewMachines ?? liveMachines }
    @State private var liveMachines: [WhispererSnapshot.Machine] = []
    @State private var loaded = false
    @State private var query = ""
    @State private var needsInputOnly = false

    private var attentionCount: Int {
        machines.reduce(0) { $0 + $1.sessions.filter(\.needsInput).count }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack {
                Text(verbatim: "whisperer_").font(.system(.headline, design: .monospaced))
                Spacer()
                Button(action: onClose) {
                    Image(systemName: "xmark").frame(width: 24, height: 24)
                }
                .buttonStyle(.borderless)
                .accessibilityLabel(String(localized: "common.close", defaultValue: "Close"))
            }
            .padding(.horizontal, 12)
            HStack(spacing: 6) {
                Image(systemName: "magnifyingglass").foregroundStyle(.secondary)
                TextField(String(localized: "search.placeholder", defaultValue: "Search"), text: $query)
                    .textFieldStyle(.plain)
                if !query.isEmpty {
                    Button { query = "" } label: { Image(systemName: "xmark.circle.fill") }
                        .buttonStyle(.plain)
                        .foregroundStyle(.secondary)
                        .accessibilityLabel(String(localized: "sessionIndex.allSessions.clearSearch", defaultValue: "Clear search"))
                }
            }
            .padding(7)
            .background(.quaternary, in: RoundedRectangle(cornerRadius: 7))
            .padding(.horizontal, 10)
            Picker(String(localized: "mobile.agentFeed.filter", defaultValue: "Filter"), selection: $needsInputOnly) {
                Text(String(localized: "feed.filter.all", defaultValue: "All")).tag(false)
                Text(verbatim: "\(String(localized: "feed.status.needsInput", defaultValue: "Needs input")) · \(attentionCount)")
                    .tag(true)
            }
            .labelsHidden()
            .pickerStyle(.segmented)
            .frame(maxWidth: .infinity)
            .padding(.horizontal, 10)
            Divider()
            sessionList
        }
        .padding(.top, 10)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .task {
            guard previewMachines == nil else { return }
            while !Task.isCancelled {
                let fresh = await Task.detached(priority: .utility) {
                    let snapshot = WhispererSnapshot.read()
                    return snapshot?.availableMachines(at: Int64(Date().timeIntervalSince1970 * 1_000)) ?? []
                }.value
                guard !Task.isCancelled else { return }
                if fresh != liveMachines { liveMachines = fresh }
                loaded = true
                try? await Task.sleep(for: .seconds(2))
            }
        }
    }

    private var sessionList: some View {
        let groups = machines.map { machine in
            (machine: machine, rows: machine.filtered(query, needsInputOnly: needsInputOnly))
        }
        let filtering = needsInputOnly || !query.isEmpty
        return ScrollView {
            LazyVStack(alignment: .leading, spacing: 4) {
                ForEach(groups, id: \.machine.node) { group in
                    if !filtering || !group.rows.isEmpty {
                        HStack(spacing: 6) {
                            Circle().fill(group.machine.online ? Color.green : Color.secondary)
                                .frame(width: 6, height: 6)
                            Text(verbatim: group.machine.label).lineLimit(1)
                            Spacer()
                            if group.machine.online {
                                Text(verbatim: String(group.rows.count)).monospacedDigit()
                            } else {
                                Text(String(localized: "settings.computers.offline", defaultValue: "Offline"))
                            }
                        }
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(.secondary)
                        .padding(.horizontal, 8)
                        .padding(.vertical, 4)
                        ForEach(group.rows, id: \.stableID) { row in
                            WhispererSessionRow(session: row, onOpen: onOpen)
                        }
                    }
                }
                if groups.allSatisfy({ $0.rows.isEmpty }) {
                    emptyState.padding(.horizontal, 8).padding(.vertical, 12)
                }
            }
            .padding(.horizontal, 6)
        }
    }

    @ViewBuilder private var emptyState: some View {
        if !loaded && previewMachines == nil {
            ProgressView().controlSize(.small)
        } else if !machines.contains(where: \.online) {
            Label(String(localized: "remote.status.disconnected", defaultValue: "Disconnected"),
                  systemImage: "bolt.horizontal.circle")
                .foregroundStyle(.secondary)
        } else if !query.isEmpty || needsInputOnly {
            Text(String(localized: "sessionIndex.search.noResults", defaultValue: "No matching sessions"))
                .foregroundStyle(.secondary)
        } else {
            Text(String(localized: "cli.vault.sessions.empty", defaultValue: "No sessions."))
                .foregroundStyle(.secondary)
        }
    }
}

private struct WhispererSessionRow: View {
    let session: WhispererSession
    let onOpen: (WhispererSession) -> Void
    @State private var hovered = false

    private var status: (symbol: String, label: String, color: Color) {
        switch session.status {
        case "needs-you":
            ("exclamationmark.circle.fill", String(localized: "feed.status.needsInput", defaultValue: "Needs input"), .orange)
        case "working":
            ("circle.dotted", String(localized: "sidebar.status.working", defaultValue: "Working"), .blue)
        case "done":
            ("checkmark.circle", String(localized: "sidebar.status.done", defaultValue: "Done"), .green)
        case "shell":
            ("terminal", String(localized: "agentSession.web.shellLabel", defaultValue: "Shell"), .secondary)
        default:
            ("circle", String(localized: "agent.generic.status.running", defaultValue: "Running"), .secondary)
        }
    }

    var body: some View {
        let state = status
        Button { onOpen(session) } label: {
            HStack(alignment: .top, spacing: 7) {
                Image(systemName: state.symbol)
                    .foregroundStyle(state.color)
                    .frame(width: 14, height: 16)
                VStack(alignment: .leading, spacing: 4) {
                    Text(verbatim: session.displayTitle)
                        .font(.system(size: 13, weight: .medium))
                        .truncationMode(.middle)
                    HStack(spacing: 6) {
                        Text(verbatim: session.agentName)
                            .fontWeight(.medium)
                            .padding(.horizontal, 5)
                            .padding(.vertical, 1)
                            .background(.quaternary, in: RoundedRectangle(cornerRadius: 4))
                            .fixedSize()
                        Text(verbatim: session.project).foregroundStyle(.secondary)
                        Spacer(minLength: 0)
                        if session.status != "shell" {
                            Text(verbatim: state.label)
                                .fontWeight(session.needsInput ? .medium : .regular)
                                .foregroundStyle(session.needsInput ? Color.primary : .secondary)
                                .layoutPriority(1)
                        }
                    }
                    .font(.caption)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            .lineLimit(1)
            .padding(8)
            .contentShape(Rectangle())
            .background(hovered ? Color.primary.opacity(0.08) :
                        session.needsInput ? Color.orange.opacity(0.09) : Color.clear,
                        in: RoundedRectangle(cornerRadius: 7))
        }
        .buttonStyle(.plain)
        .onHover { hovered = $0 }
        .help([session.session, session.project, state.label].filter { !$0.isEmpty }.joined(separator: " · "))
    }
}
