import SwiftUI

struct WhispererSidebar: View {
    let tabs: [WhispererTab]
    let onAction: (WhispererAction) -> Void
    let machines: [WhispererSnapshot.Machine]
    var workspacePrefix = "⌘"
    var surfacePrefix = "⌃"
    var workspaceDropAllowed: (UUID, UUID, Bool) -> Bool = { _, _, _ in false }
    var droppedWorkspaceID: UUID? = nil
    var preview = false
    @State private var query = ""
    @State private var needsInputOnly = false
    @AppStorage("whisperer.closedMachines") private var closedMachines = ""
    @AppStorage("whisperer.openWorkspaces") private var openWorkspaces = ""
    @AppStorage("whisperer.detachedOrder") private var detachedOrder = ""
    @AppStorage(WhispererAssignments.key) private var destinations = Data()
    @State private var dropTarget: WhispererDrag.Marker?
    @State private var draggedItem: String?
    @State private var inspected: String?
    @State private var searchCollapsed = Set<String>()

    private var filtering: Bool { needsInputOnly || !query.trimmingCharacters(in: .whitespaces).isEmpty }
    private var tree: WhispererTree {
        WhispererTree(snapshot: machines, tabs: tabs,
                      detachedOrder: detachedOrder.split(separator: "\n").map(String.init),
                      assignments: WhispererAssignments.decode(destinations))
    }
    private var selected: WhispererTab? { tabs.first(where: \.selected) }

    // Detaching a focused tab changes its workspace but keeps its panel ID.
    private var selectionPath: [UUID]? {
        filtering ? nil : selected.map { [$0.workspaceID, $0.panelID] }
    }

    var body: some View {
        let source = tree
        let visible = source.filtered(query, needsInputOnly: needsInputOnly)
        let count = source.machines.reduce(0) { $0 + $1.attention }
        VStack(alignment: .leading, spacing: 10) {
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
                        ForEach(visible) { machine in
                            machineSection(machine)
                        }
                        if visible.isEmpty {
                            Text(String(localized: "sessionIndex.search.noResults", defaultValue: "No matching sessions"))
                                .foregroundStyle(.secondary).padding(10)
                        }
                    }
                    .padding(.horizontal, 7)
                }
                .onChange(of: selectionPath, initial: true) { _, _ in
                    guard let panel = selected?.panelID, !filtering, !preview else { return }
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
    }

    private func expanded(_ id: String, machine: Bool) -> Bool {
        if filtering { return !searchCollapsed.contains(id) }
        if machine { return preview || !closedMachines.split(separator: "\n").contains(Substring(id)) }
        return preview || openWorkspaces.split(separator: "\n").contains(Substring(id))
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
        let host = machine.host
        let destination = host.destination
        return VStack(alignment: .leading, spacing: 2) {
            HStack(spacing: 1) {
                Button { setExpanded(machine.id, machine: true, value: !open) } label: {
                    HStack(spacing: 6) {
                        chevron(open)
                        Image(systemName: destination.symbol).frame(width: 16)
                        Text(verbatim: machine.label).fontWeight(.semibold).lineLimit(1)
                        Circle().fill(machine.online ? Color.green : .secondary).frame(width: 6, height: 6)
                            .accessibilityLabel(Text(WhispererMachineDetails.status(host)))
                        Spacer(minLength: 0)
                        if machine.online {
                            Text(verbatim: String(host.sessions.count)).font(.caption).foregroundStyle(.secondary)
                        }
                    }
                    .frame(height: 30)
                    .contentShape(Rectangle())
                }
                .accessibilityIdentifier("whisperer.machine." + machine.id)
                .help(WhispererMachineDetails.status(host))
                Button { inspected = machine.id } label: {
                    Image(systemName: "info.circle").frame(width: 23, height: 26).contentShape(Rectangle())
                }
                .accessibilityIdentifier("whisperer.details." + machine.id)
                .accessibilityLabel(WhispererMachineDetails.title + " · " + machine.label)
                .help(WhispererMachineDetails.title)
                .popover(isPresented: Binding(get: { inspected == machine.id }, set: { if !$0 { inspected = nil } })) {
                    WhispererMachineDetails(node: machine.id)
                }
                Button { onAction(.newWorkspace(destination)) } label: {
                    Image(systemName: "plus").frame(width: 23, height: 26).contentShape(Rectangle())
                }
                .disabled(!host.canLaunch)
                .accessibilityIdentifier("whisperer.newWorkspace." + machine.id)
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
                if machine.groups.isEmpty {
                    Text(machine.online ? String(localized: "cli.vault.sessions.empty", defaultValue: "No sessions.")
                         : WhispererMachineDetails.status(host))
                        .font(.callout).foregroundStyle(.secondary).padding(.leading, 24).lineLimit(2)
                }
            }
            Divider().padding(.vertical, 5)
        }
    }

    private func workspace(_ group: WhispererTree.Group, in machine: WhispererTree.Machine) -> some View {
        let open = expanded(group.id, machine: false)
        let pin = group.pinned
            ? String(localized: "contextMenu.unpinWorkspace", defaultValue: "Unpin Workspace")
            : String(localized: "contextMenu.pinWorkspace", defaultValue: "Pin Workspace")
        return VStack(alignment: .leading, spacing: 1) {
            HStack(spacing: 0) {
                Button { setExpanded(group.id, machine: false, value: !open) } label: {
                    chevron(open).frame(width: 19, height: 27).contentShape(Rectangle())
                }
                .accessibilityLabel(Text(verbatim: group.title))
                .accessibilityValue(Text(open ? String(localized: "whisperer.expanded", defaultValue: "Expanded") :
                                                 String(localized: "whisperer.collapsed", defaultValue: "Collapsed")))
                Button {
                    if let id = group.workspaceID { onAction(.selectWorkspace(id)) }
                    else { setExpanded(group.id, machine: false, value: !open) }
                } label: {
                    HStack(spacing: 5) {
                        if group.workspaceID == nil {
                            Image(systemName: "folder").foregroundStyle(.secondary)
                        }
                        Text(verbatim: group.title).fontWeight(.medium).lineLimit(1).truncationMode(.middle)
                        Spacer(minLength: 1)
                        if group.attention > 0 { Circle().fill(.orange).frame(width: 6, height: 6) }
                        if let digit = group.workspaceDigit, !workspacePrefix.isEmpty {
                            Text(verbatim: workspacePrefix + String(digit)).font(.caption2).foregroundStyle(.secondary)
                        }
                    }
                    .frame(height: 27)
                    .contentShape(Rectangle())
                }
                if let id = group.workspaceID {
                    Button { onAction(.pin(id)) } label: {
                        Image(systemName: group.pinned ? "pin.fill" : "pin")
                            .foregroundStyle(group.pinned ? Color.accentColor : .secondary)
                            .font(.caption).frame(width: 22, height: 25).contentShape(Rectangle())
                    }
                    .help(pin)
                    .accessibilityLabel(Text(pin))
                    .accessibilityIdentifier("whisperer.pin." + id.uuidString)
                    Button { onAction(.newTab(group)) } label: {
                        Image(systemName: "plus").font(.caption).frame(width: 23, height: 25).contentShape(Rectangle())
                    }
                    .disabled(!machine.host.canLaunch)
                    .foregroundStyle(.secondary)
                    .help(String(localized: "forkConversation.destination.newTab", defaultValue: "New Tab"))
                    .accessibilityIdentifier("whisperer.newTab." + id.uuidString)
                }
            }
            .buttonStyle(.plain)
            .padding(.leading, 17)
            .padding(.trailing, group.workspaceID == nil ? 9 : 2)
            .background(group.selected && !open ? Color.accentColor.opacity(0.14) : .clear,
                        in: RoundedRectangle(cornerRadius: 6))
            .contextMenu {
                if let id = group.workspaceID {
                    Button(pin) { onAction(.pin(id)) }
                    Button(String(localized: "forkConversation.destination.newTab", defaultValue: "New Tab")) {
                        onAction(.newTab(group))
                    }.disabled(!machine.host.canLaunch)
                    Button(String(localized: "commandPalette.rename.workspaceTitle", defaultValue: "Rename Workspace")) {
                        onAction(.rename(id))
                    }
                    Button(String(localized: "contextMenu.moveUp", defaultValue: "Move Up")) { onAction(.moveAdjacent(id, -1)) }
                    Button(String(localized: "contextMenu.moveDown", defaultValue: "Move Down")) { onAction(.moveAdjacent(id, 1)) }
                    if group.canClose {
                        Divider()
                        Button(String(localized: "contextMenu.closeWorkspace", defaultValue: "Close Workspace")) {
                            onAction(.closeWorkspace(id))
                        }
                    }
                }
            }
            .modifier(WhispererDrag(id: group.workspaceID.map { "workspace-" + $0.uuidString },
                                     height: 27, source: $draggedItem, marker: $dropTarget, permits: { key, before in
                guard let id = workspaceSource(key), let target = group.workspaceID else { return false }
                return workspaceDropAllowed(id, target, before)
            }, drop: { key, before in
                if let source = workspaceSource(key), let destination = group.workspaceID {
                    onAction(.moveWorkspace(source, destination, before))
                }
            }))
            if open {
                ForEach(group.rows) { leaf in
                    if let number = leaf.tab?.paneNumber,
                       group.rows.first(where: { $0.tab?.paneKey == leaf.tab?.paneKey })?.id == leaf.id {
                        HStack(spacing: 5) {
                            Image(systemName: "rectangle.split.2x1")
                            Text(String(localized: "command.openRightSidebarToolAsPane.subtitle", defaultValue: "Pane"))
                            Text(verbatim: String(number))
                        }
                        .font(.caption2).foregroundStyle(.secondary).padding(.leading, 37).padding(.top, 3)
                    }
                    if leaf.tab == nil, group.workspaceID != nil, group.rows.contains(where: { $0.tab != nil }),
                       group.rows.first(where: { $0.tab == nil })?.id == leaf.id {
                        Text(String(localized: "whisperer.detached", defaultValue: "Detached sessions"))
                            .font(.caption2).foregroundStyle(.secondary).padding(.leading, 37).padding(.top, 3)
                    }
                    let peers = group.peers(of: leaf)
                    WhispererSessionRow(row: leaf, label: group.label(for: leaf), workspaceID: group.workspaceID,
                                         surfacePrefix: surfacePrefix, onAction: onAction, peers: peers, move: { source, target in
                        move(source, onto: target, in: group)
                    })
                    .modifier(WhispererDrag(id: peers.count > 1 ? leaf.id : nil, height: 26,
                                             source: $draggedItem, marker: $dropTarget, permits: { id, before in
                        guard let order = group.moved(id, onto: leaf, before: before) else { return false }
                        return order != peers.map(\.id)
                    }, drop: { id, before in
                        _ = move(id, onto: leaf, in: group, before: before)
                    }))
                    .id(leaf.id)
                }
            }
        }
    }

    private func workspaceSource(_ key: String) -> UUID? {
        guard key.hasPrefix("workspace-") else { return nil }
        return UUID(uuidString: String(key.dropFirst("workspace-".count)))
    }

    private func move(_ id: String, onto target: WhispererTree.Leaf, in group: WhispererTree.Group,
                      before: Bool? = nil) -> Bool {
        guard let order = group.moved(id, onto: target, before: before) else { return false }
        if let tab = target.tab {
            guard let source = group.allRows.first(where: { $0.id == id })?.tab else { return false }
            let above = order.firstIndex(of: id)! < order.firstIndex(of: target.id)!
            onAction(.reorder(source, tab, above))
        } else {
            let existing = detachedOrder.split(separator: "\n").map(String.init)
            let replaced = Set(order)
            detachedOrder = (existing.filter { !replaced.contains($0) } + order).joined(separator: "\n")
        }
        return true
    }
}

private struct WhispererSessionRow: View {
    let row: WhispererTree.Leaf
    let label: String
    let workspaceID: UUID?
    let surfacePrefix: String
    let onAction: (WhispererAction) -> Void
    let peers: [WhispererTree.Leaf]
    let move: (String, WhispererTree.Leaf) -> Bool
    @State private var hovered = false

    private var status: (String, Color, String) {
        switch row.session?.status {
        case "needs-you": ("exclamationmark.circle.fill", .orange, String(localized: "feed.status.needsInput", defaultValue: "Needs input"))
        case "check": ("questionmark.circle", .secondary, String(localized: "whisperer.attention.check", defaultValue: "Check session"))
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
                if let digit = row.tab?.tabDigit, !surfacePrefix.isEmpty {
                    Text(verbatim: surfacePrefix + String(digit)).font(.caption2).foregroundStyle(.secondary).fixedSize()
                } else if let session = row.session, session.harness != "shell" {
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
