import SwiftUI

struct WhispererSidebar: View {
    let tabs: [WhispererTab]
    let onAction: (WhispererAction) -> Void
    let onClose: () -> Void
    var onRefresh: ([WhispererSnapshot.Machine]) -> Void = { _ in }
    var previewMachines: [WhispererSnapshot.Machine]? = nil
    @State private var liveMachines: [WhispererSnapshot.Machine] = []
    @State private var query = ""
    @State private var needsInputOnly = false
    @AppStorage("whisperer.closedMachines") private var closedMachines = ""
    @AppStorage("whisperer.openWorkspaces") private var openWorkspaces = ""
    @State private var searchCollapsed = Set<String>()

    private var filtering: Bool { needsInputOnly || !query.trimmingCharacters(in: .whitespaces).isEmpty }
    private var tree: WhispererTree { WhispererTree(snapshot: previewMachines ?? liveMachines, tabs: tabs) }
    private var selected: WhispererTab? { tabs.first(where: \.selected) }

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
                .onChange(of: selected?.panelID, initial: true) { _, panel in
                    guard let panel, !filtering, previewMachines == nil else { return }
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
                    workspace(group)
                }
                if machine.groups.isEmpty && machine.online {
                    Text(String(localized: "cli.vault.sessions.empty", defaultValue: "No sessions."))
                        .font(.callout).foregroundStyle(.secondary).padding(.leading, 24)
                }
            }
            Divider().padding(.vertical, 5)
        }
    }

    private func workspace(_ group: WhispererTree.Group) -> some View {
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
                    Divider()
                    Button(String(localized: "contextMenu.closeWorkspace", defaultValue: "Close Workspace")) {
                        onAction(.closeWorkspace(id))
                    }
                }
            }
            if open {
                ForEach(group.rows) { leaf in
                    WhispererSessionRow(row: leaf, workspaceID: group.workspaceID, onAction: onAction)
                        .id(leaf.id)
                }
            }
        }
    }
}

private struct WhispererSessionRow: View {
    let row: WhispererTree.Leaf
    let workspaceID: UUID?
    let onAction: (WhispererAction) -> Void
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
                Text(verbatim: row.title).lineLimit(1).truncationMode(.middle)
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
        .help([row.title, row.title == row.session?.session ? "" : row.session?.session ?? "", state.2]
            .filter { !$0.isEmpty }.joined(separator: " · "))
        .contextMenu {
            if let tab = row.tab {
                Button(String(localized: "command.closeTab.title", defaultValue: "Close Tab")) { onAction(.closeTab(tab)) }
            }
        }
    }
}
