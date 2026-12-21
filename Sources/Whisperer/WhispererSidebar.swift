import SwiftUI

struct WhispererSidebar: View {
    let tabs: [WhispererTab]
    let onAction: (WhispererAction) -> Void
    let onClose: () -> Void
    var droppedWorkspaceID: UUID? = nil
    var onRefresh: ([WhispererSnapshot.Machine]) -> Void = { _ in }
    var previewMachines: [WhispererSnapshot.Machine]? = nil
    @State private var liveMachines: [WhispererSnapshot.Machine] = []
    @State private var query = ""
    @State private var needsInputOnly = false
    @AppStorage("whisperer.closedMachines") private var closedMachines = ""
    @AppStorage("whisperer.openWorkspaces") private var openWorkspaces = ""
    @AppStorage("whisperer.detachedOrder") private var detachedOrder = ""
    @State private var dropTarget: String?
    @State private var searchCollapsed = Set<String>()

    private var filtering: Bool { needsInputOnly || !query.trimmingCharacters(in: .whitespaces).isEmpty }
    private var tree: WhispererTree {
        WhispererTree(snapshot: previewMachines ?? liveMachines, tabs: tabs,
                      detachedOrder: detachedOrder.split(separator: "\n").map(String.init))
    }
    private var selected: WhispererTab? { tabs.first(where: \.selected) }

    // Detaching a focused tab changes its workspace but keeps its panel ID.
    private var selectionPath: [UUID]? {
        filtering ? nil : selected.map { [$0.workspaceID, $0.panelID] }
    }

    var body: some View {
        let source = tree
        let machines = source.filtered(query, needsInputOnly: needsInputOnly)
        let count = source.machines.reduce(0) { $0 + $1.attention }
        VStack(alignment: .leading, spacing: 10) {
            HStack {
                Text(verbatim: "whisperer_").font(.system(.headline, design: .monospaced))
                Spacer()
                Button(action: onClose) {
                    Image(systemName: "sidebar.left").frame(width: 22, height: 22)
                }
                .buttonStyle(.plain)
                .foregroundStyle(.secondary)
                .help(String(localized: "cloudTree.group.workspaces", defaultValue: "Workspaces"))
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
            if count > 0 || needsInputOnly {
                Button { needsInputOnly.toggle() } label: {
                    HStack {
                        Image(systemName: needsInputOnly ? "checkmark.circle.fill" : "exclamationmark.circle.fill")
                            .foregroundStyle(.orange)
                        Text(String(localized: "feed.status.needsInput", defaultValue: "Needs input"))
                        Spacer()
                        Text(verbatim: String(count)).monospacedDigit()
                    }
                    .padding(.horizontal, 9).padding(.vertical, 5)
                    .background(Color.orange.opacity(needsInputOnly ? 0.20 : 0.08), in: RoundedRectangle(cornerRadius: 6))
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .padding(.horizontal, 9)
            }
            ScrollViewReader { proxy in
                ScrollView {
                    LazyVStack(alignment: .leading, spacing: 2) {
                        ForEach(machines) { machine in
                            machineSection(machine)
                        }
                        if machines.isEmpty {
                            Text(String(localized: "sessionIndex.search.noResults", defaultValue: "No matching sessions"))
                                .foregroundStyle(.secondary).padding(10)
                        }
                    }
                    .padding(.horizontal, 7)
                }
                .onChange(of: selectionPath, initial: true) { _, _ in
                    guard let panel = selected?.panelID, !filtering, previewMachines == nil else { return }
                    for machine in source.machines {
                        if let group = machine.groups.first(where: \.selected) {
                            setExpanded(machine.id, machine: true, value: true)
                            setExpanded(group.id, machine: false, value: true)
                            proxy.scrollTo(panel.uuidString)
                        }
                    }
                }
            }
        }
        .padding(.top, 7)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .onChange(of: droppedWorkspaceID) { _, destination in
            guard destination != nil else { return }
            query = ""
            needsInputOnly = false
        }
        .onChange(of: query) { searchCollapsed.removeAll() }
        .onChange(of: needsInputOnly) { searchCollapsed.removeAll() }
        .task {
            guard previewMachines == nil else { return }
            while !Task.isCancelled {
                let fresh = await Task.detached(priority: .utility) {
                    WhispererSnapshot.read()?.availableMachines(at: Int64(Date().timeIntervalSince1970 * 1000)) ?? []
                }.value
                guard !Task.isCancelled else { return }
                if fresh != liveMachines {
                    liveMachines = fresh
                    onRefresh(fresh)
                }
                try? await Task.sleep(for: .seconds(2))
            }
        }
    }

    private func expanded(_ id: String, machine: Bool) -> Bool {
        if filtering { return !searchCollapsed.contains(id) }
        if machine { return previewMachines != nil || !closedMachines.split(separator: "\n").contains(Substring(id)) }
        return previewMachines != nil || openWorkspaces.split(separator: "\n").contains(Substring(id))
    }

    private func setExpanded(_ id: String, machine: Bool, value: Bool) {
        if filtering {
            if value { searchCollapsed.remove(id) } else { searchCollapsed.insert(id) }
            return
        }
        var keys = Set((machine ? closedMachines : openWorkspaces).split(separator: "\n").map(String.init))
        if value != machine { keys.insert(id) } else { keys.remove(id) }
        let updated = keys.sorted().joined(separator: "\n")
        if machine { closedMachines = updated } else { openWorkspaces = updated }
    }

    private func chevron(_ isOpen: Bool) -> some View {
        Image(systemName: "chevron.right")
            .font(.system(size: 9, weight: .semibold))
            .rotationEffect(.degrees(isOpen ? 90 : 0))
            .foregroundStyle(.secondary)
            .frame(width: 10)
    }

    private func machineSection(_ machine: WhispererTree.Machine) -> some View {
        let open = expanded(machine.id, machine: true)
        let local = machine.id == "mac"
        return VStack(alignment: .leading, spacing: 2) {
            HStack(spacing: 3) {
                Button { setExpanded(machine.id, machine: true, value: !open) } label: {
                    HStack(spacing: 7) {
                        chevron(open)
                        Image(systemName: local ? "laptopcomputer" : "server.rack")
                            .frame(width: 16)
                        Text(verbatim: machine.label).fontWeight(.semibold).lineLimit(1)
                        Circle().fill(machine.online || local ? Color.green : .secondary).frame(width: 6, height: 6)
                        Spacer(minLength: 0)
                        if !machine.online && !local {
                            Text(String(localized: "settings.computers.offline", defaultValue: "Offline"))
                                .font(.caption).foregroundStyle(.secondary)
                        } else {
                            Text(verbatim: String(machine.groups.count)).font(.caption).foregroundStyle(.secondary)
                        }
                    }
                    .frame(height: 30)
                    .contentShape(Rectangle())
                }
                .accessibilityIdentifier("whisperer.machine." + machine.id)
                Button { onAction(.newWorkspace(machine.id)) } label: {
                    Image(systemName: "plus").frame(width: 23, height: 26).contentShape(Rectangle())
                }
                .help(String(localized: "command.newWorkspace.title", defaultValue: "New Workspace") + " · " + machine.label)
                .foregroundStyle(.secondary)
            }
            .buttonStyle(.plain)
            .padding(.leading, 5)
            .padding(.trailing, 2)
            if open {
                ForEach(machine.groups) { group in
                    workspace(group, in: machine)
                }
                if machine.groups.isEmpty && machine.online {
                    Text(String(localized: "cli.vault.sessions.empty", defaultValue: "No sessions."))
                        .font(.callout).foregroundStyle(.secondary).padding(.leading, 24)
                }
            }
            Divider().padding(.vertical, 5)
        }
    }

    private func workspace(_ group: WhispererTree.Group, in machine: WhispererTree.Machine) -> some View {
        let open = expanded(group.id, machine: false)
        return VStack(alignment: .leading, spacing: 1) {
            HStack(spacing: 0) {
                Button { setExpanded(group.id, machine: false, value: !open) } label: {
                    HStack(spacing: 6) {
                        chevron(open)
                        Image(systemName: open ? "folder.fill" : "folder")
                            .foregroundStyle(group.selected ? Color.accentColor : .secondary)
                        Text(verbatim: group.title).fontWeight(.medium).lineLimit(1).truncationMode(.middle)
                        Spacer(minLength: 2)
                        if group.attention > 0 {
                            Circle().fill(.orange).frame(width: 6, height: 6)
                        }
                        Text(verbatim: String(group.rows.count)).font(.caption).foregroundStyle(.secondary)
                    }
                    .frame(height: 27)
                    .contentShape(Rectangle())
                }
                if group.workspaceID != nil {
                    Button { onAction(.newTab(group)) } label: {
                        Image(systemName: "plus").font(.caption).frame(width: 23, height: 24)
                            .contentShape(Rectangle())
                    }
                    .foregroundStyle(.secondary)
                    .help(String(localized: "forkConversation.destination.newTab", defaultValue: "New Tab"))
                }
            }
            .buttonStyle(.plain)
            .padding(.leading, 21)
            .padding(.trailing, group.workspaceID == nil ? 9 : 2)
            .background(group.selected && !open ? Color.accentColor.opacity(0.14) : .clear,
                        in: RoundedRectangle(cornerRadius: 6))
            .contextMenu {
                if let id = group.workspaceID {
                    Button(String(localized: "forkConversation.destination.newTab", defaultValue: "New Tab")) {
                        onAction(.newTab(group))
                    }
                    Button(String(localized: "commandPalette.rename.workspaceTitle", defaultValue: "Rename Workspace")) {
                        onAction(.rename(id))
                    }
                    if group.canClose {
                        Divider()
                        Button(String(localized: "contextMenu.closeWorkspace", defaultValue: "Close Workspace")) {
                            onAction(.closeWorkspace(id))
                        }
                    }
                }
            }
            .modifier(WhispererDrag(id: group.canClose ? group.workspaceID.map { "workspace-" + $0.uuidString } : nil, target: $dropTarget) { key in
                guard let destination = group.workspaceID, group.canClose,
                      let from = machine.groups.firstIndex(where: { $0.canClose && $0.workspaceID.map { "workspace-" + $0.uuidString } == key }),
                      let to = machine.groups.firstIndex(where: { $0.id == group.id }),
                      let source = machine.groups[from].workspaceID, from != to else { return false }
                onAction(.moveWorkspace(source, destination, from > to))
                return true
            })
            if open {
                ForEach(group.rows) { leaf in
                    let peers = group.peers(of: leaf)
                    WhispererSessionRow(row: leaf, label: group.label(for: leaf), workspaceID: group.workspaceID, onAction: onAction,
                                         peers: peers, move: { source, target in
                        move(source, onto: target, in: group)
                    })
                    .modifier(WhispererDrag(id: peers.count > 1 ? leaf.id : nil, target: $dropTarget) { id in
                        move(id, onto: leaf, in: group)
                    })
                    .id(leaf.id)
                }
            }
        }
    }

    private func move(_ id: String, onto target: WhispererTree.Leaf, in group: WhispererTree.Group) -> Bool {
        guard let order = group.moved(id, onto: target) else { return false }
        if let tab = target.tab {
            guard let source = group.rows.first(where: { $0.id == id })?.tab else { return false }
            onAction(.reorder(source, tab))
        } else {
            let existing = detachedOrder.split(separator: "\n").map(String.init)
            let live = Set(liveMachines.flatMap(\.sessions).map(\.stableID))
            let online = Set(liveMachines.filter(\.online).map(\.node))
            let retained = existing.filter { key in
                !order.contains(key) && (live.contains(key) || !online.contains(String(key.prefix { $0 != ":" })))
            }
            detachedOrder = (retained + order).joined(separator: "\n")
        }
        return true
    }
}

private struct WhispererDrag: ViewModifier {
    let id: String?
    @Binding var target: String?
    let drop: (String) -> Bool

    @ViewBuilder func body(content: Content) -> some View {
        if let id {
            content
                .overlay(RoundedRectangle(cornerRadius: 6).stroke(Color.accentColor, lineWidth: target == id ? 1.5 : 0)
                    .allowsHitTesting(false))
                .draggable("whisperer:" + id)
                .dropDestination(for: String.self) { values, _ in
                    guard let value = values.first, value.hasPrefix("whisperer:") else { return false }
                    return drop(String(value.dropFirst("whisperer:".count)))
                } isTargeted: { over in
                    if over { target = id } else if target == id { target = nil }
                }
        } else { content }
    }
}

private struct WhispererSessionRow: View {
    let row: WhispererTree.Leaf
    let label: String
    let workspaceID: UUID?
    let onAction: (WhispererAction) -> Void
    let peers: [WhispererTree.Leaf]
    let move: (String, WhispererTree.Leaf) -> Bool
    @State private var hovered = false

    private var status: (String, Color, String) {
        switch row.session?.status {
        case "needs-you": ("exclamationmark.circle.fill", .orange, String(localized: "feed.status.needsInput", defaultValue: "Needs input"))
        case "working": ("circle.dotted", .blue, String(localized: "sidebar.status.working", defaultValue: "Working"))
        case "done": ("checkmark.circle", .secondary, String(localized: "sidebar.status.done", defaultValue: "Done"))
        case "running": ("circle", .secondary, String(localized: "agent.generic.status.running", defaultValue: "Running"))
        default: ("terminal", .secondary, "")
        }
    }

    var body: some View {
        let state = status
        Button {
            if let tab = row.tab { onAction(.focus(tab)) }
            else if let session = row.session { onAction(.attach(session, workspaceID)) }
        } label: {
            HStack(spacing: 6) {
                Image(systemName: state.0).foregroundStyle(state.1).frame(width: 14)
                    .accessibilityLabel(Text(verbatim: state.2))
                Text(verbatim: label).lineLimit(1).truncationMode(.middle)
                    .fontWeight(row.selected ? .semibold : .regular)
                Spacer(minLength: 0)
                if let session = row.session, session.harness != "shell" {
                    Text(verbatim: session.agentName).font(.caption2).foregroundStyle(.secondary)
                        .fixedSize()
                }
            }
            .font(.callout)
            .padding(.horizontal, 7)
            .frame(height: 26)
            .background(row.selected ? Color.accentColor.opacity(0.20) :
                        hovered ? Color.primary.opacity(0.08) : Color.clear,
                        in: RoundedRectangle(cornerRadius: 6))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .padding(.leading, 32)
        .onHover { hovered = $0 }
        .help([label, row.title == row.session?.session ? "" : row.session?.session ?? "", state.2]
            .filter { !$0.isEmpty }.joined(separator: " · "))
        .contextMenu {
            if peers.count > 1, let index = peers.firstIndex(where: { $0.id == row.id }) {
                Button(String(localized: "contextMenu.moveUp", defaultValue: "Move Up")) {
                    if index > 0 { _ = move(row.id, peers[index - 1]) }
                }.disabled(index == 0)
                Button(String(localized: "contextMenu.moveDown", defaultValue: "Move Down")) {
                    if index + 1 < peers.count { _ = move(row.id, peers[index + 1]) }
                }.disabled(index + 1 == peers.count)
            }
            if let tab = row.tab {
                Button(String(localized: "command.closeTab.title", defaultValue: "Close Tab")) { onAction(.closeTab(tab)) }
            }
        }
    }
}
