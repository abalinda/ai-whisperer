import AppKit
import Bonsplit
import CmuxFoundation
import CmuxTerminal
import SwiftUI

struct WhispererWindowBar: View {
    @ObservedObject var manager: TabManager
    @Binding var machines: Bool
    private let bridge = WhispererBridge.shared

    var body: some View {
        Group {
            if let selected = manager.selectedWorkspace {
                WhispererSelectedBar(workspace: selected, machines: $machines) {
                    manager.performWhispererAction(.pin(selected.id))
                }
            } else {
                WhispererModeBar(machines: $machines, pinned: nil, pin: {})
            }
        }
        .onAppear { bridge.startIfNeeded() }
        .onChange(of: bridge.machines, initial: true) { _, hosts in manager.resolveLaunchedShells(hosts) }
        .onReceive(NSWorkspace.shared.notificationCenter.publisher(for: NSWorkspace.didWakeNotification)) { _ in
            bridge.checkAfterWake()
        }
    }
}

private struct WhispererSelectedBar: View {
    @ObservedObject var workspace: Workspace
    @Binding var machines: Bool
    let pin: () -> Void

    var body: some View {
        WhispererModeBar(machines: $machines, pinned: workspace.isPinned, pin: pin)
    }
}

struct WhispererWindowSidebar: View {
    @ObservedObject var manager: TabManager
    @Binding var selectedTabIds: Set<UUID>
    @Binding var lastSidebarSelectionIndex: Int?
    let numberedWorkspaceIndexById: [UUID: Int]
    private let bridge = WhispererBridge.shared
    @State private var dropIndicator: SidebarDropIndicator?
    @State private var droppedWorkspaceID: UUID?
    @State private var refreshedTabs: [WhispererTab] = []

    var body: some View {
        WhispererSidebar(
            tabs: refreshedTabs,
            onAction: { action in
                manager.performWhispererAction(action)
                refresh()
            },
            machines: bridge.machines,
            workspacePrefix: KeyboardShortcutSettings.shortcut(for: .selectWorkspaceByNumber).numberedDigitHintPrefix,
            surfacePrefix: KeyboardShortcutSettings.shortcut(for: .selectSurfaceByNumber).numberedDigitHintPrefix,
            workspaceDropAllowed: manager.whispererDropAllowed,
            droppedWorkspaceID: droppedWorkspaceID
        )
        .overlay {
            SidebarBonsplitTabNewWorkspaceDropOverlay(
                tabManager: manager,
                selectedTabIds: $selectedTabIds,
                lastSidebarSelectionIndex: $lastSidebarSelectionIndex,
                dropIndicator: $dropIndicator,
                onMove: { destination in
                    droppedWorkspaceID = destination
                    refresh()
                }
            )
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        }
        .overlay {
            if dropIndicator != nil {
                ZStack {
                    RoundedRectangle(cornerRadius: 10)
                        .fill(Color.accentColor.opacity(0.08))
                    RoundedRectangle(cornerRadius: 10)
                        .strokeBorder(Color.accentColor, lineWidth: 2)
                    Label(String(localized: "terminalContextMenu.moveTabToNewWorkspace", defaultValue: "Move Tab to New Workspace"),
                          systemImage: "folder.badge.plus")
                        .font(.headline)
                        .padding(10)
                        .background(.regularMaterial, in: RoundedRectangle(cornerRadius: 8))
                        .padding(8)
                }
                .padding(4)
                .allowsHitTesting(false)
            }
        }
        .onAppear {
            WhispererBridge.shared.startIfNeeded()
            refresh()
        }
        .onReceive(NotificationCenter.default.publisher(for: .whispererTabOrderChanged)) { _ in refresh() }
        .onChange(of: manager.selectedTabId) { refresh() }
        .onChange(of: manager.tabs.map(\.id)) { refresh() }
        .onChange(of: manager.tabs.map(\.isPinned)) { refresh() }
        .onChange(of: numberedWorkspaceIndexById) { refresh() }
        .onChange(of: bridge.machines) { refresh() }
        .onChange(of: manager.selectedWorkspace?.focusedPanelId) { refresh() }
    }

    private func refresh() {
        let tabs = manager.whispererTabs(numbered: numberedWorkspaceIndexById)
        if refreshedTabs != tabs { refreshedTabs = tabs }
    }
}

extension Notification.Name {
    static let whispererTabOrderChanged = Notification.Name("whisperer.tabOrderChanged")
}

extension TerminalPanel {
    func bindWhispererSession(_ link: WhispererLink) {
        whispererLink = link
        WhispererBridge.trackClient(id) { [weak self] in
            guard let self, self.surface.renderHealth != .shellExited else { return nil }
            return self.whispererLink
        }
    }
}

extension Workspace {
    var whispererPanelIDs: [UUID] {
        guard layoutMode == .canvas else { return orderedPanelIds }
        let canvas = canvasModel.layout.allPanelIds.map(\.rawValue)
        return canvas + orderedPanelIds.filter { !canvas.contains($0) }
    }

    /// The tab bar may be in an unfocused split. Use its actual selection.
    @discardableResult
    func newWhispererTab(inPane pane: PaneID, anchor: UUID?, destination: WhispererRoute? = nil) -> TerminalPanel? {
        let link = anchor.flatMap { terminalPanel(for: $0)?.whispererLink }
        let target = destination ?? link.map { WhispererRoute(node: $0.node, route: $0.route) } ?? .local
        if target.node != "mac" {
            return owningTabManager?.newWhispererShell(destination: target, in: self, pane: pane, anchor: anchor)
        }
        let panel = newTerminalSurface(inPane: pane, focus: true, inheritWorkingDirectoryFallback: true,
                                       workingDirectoryFallbackSourcePanelId: anchor)
        if let panel, let anchor, layoutMode == .canvas { joinNewPanelIntoCanvasPane(panel.id, anchor: anchor) }
        return panel
    }

    func whispererPaneKey(_ panel: UUID) -> String? {
        if layoutMode == .canvas { return canvasModel.paneID(containing: panel).map { String(describing: $0) } }
        return paneId(forPanelId: panel).map { String(describing: $0) }
    }

    func whispererSiblings(_ panel: UUID) -> [UUID] {
        guard let key = whispererPaneKey(panel) else { return [] }
        return whispererPanelIDs.filter { whispererPaneKey($0) == key }
    }
}

extension TabManager {
    func whispererTabs(numbered: [UUID: Int] = [:]) -> [WhispererTab] {
        tabs.flatMap { workspace -> [WhispererTab] in
            let digit = numbered[workspace.id].flatMap {
                WorkspaceShortcutMapper.digitForWorkspace(at: $0, workspaceCount: numbered.count)
            }
            let ordered = workspace.whispererPanelIDs
            let paneKeys = ordered.compactMap { workspace.whispererPaneKey($0) }
            var panes: [String] = []
            for key in paneKeys where !panes.contains(key) { panes.append(key) }
            let focused = workspace.focusedPanelId.flatMap { workspace.whispererPaneKey($0) }
            let targets: [UUID]
            if workspace.layoutMode == .canvas {
                targets = workspace.selectableCanvasSurfaceIds()
            } else if let pane = workspace.bonsplitController.focusedPaneId {
                targets = workspace.bonsplitController.tabs(inPane: pane).compactMap { workspace.panelIdFromSurfaceId($0.id) }
            } else {
                targets = []
            }
            let directory = (workspace.currentDirectory as NSString).lastPathComponent
            let label = workspace.customTitle ?? (directory.isEmpty ? workspace.title : directory)
            let name = label.isEmpty ? String(localized: "commandPalette.kind.terminal", defaultValue: "Terminal") : label
            return ordered.compactMap { id in
                let key = workspace.whispererPaneKey(id)
                let number = key.flatMap { panes.firstIndex(of: $0) }.map { $0 + 1 }
                let showDigit = selectedTabId == workspace.id && focused != nil && key == focused
                let tabDigit = showDigit ? targets.firstIndex(of: id).flatMap {
                    WorkspaceShortcutMapper.digitForWorkspace(at: $0, workspaceCount: targets.count)
                } : nil
                guard let panel = workspace.panels[id] else { return nil }
                let terminal = panel as? TerminalPanel
                var tty: String?
                if let terminal, workspace.hasCurrentRuntimeReportedTTY(panelId: id, terminal: terminal),
                   let path = workspace.surfaceTTYNames[id] {
                    tty = (path as NSString).lastPathComponent
                }
                return WhispererTab(
                    workspaceID: workspace.id, stableWorkspaceID: workspace.stableId, panelID: id,
                    workspaceTitle: name, title: workspace.panelTitle(panelId: id) ?? panel.displayTitle,
                    selected: selectedTabId == workspace.id && workspace.focusedPanelId == id,
                    link: terminal?.surface.renderHealth == .shellExited ? nil : terminal?.whispererLink,
                    localTTY: tty, paneKey: key, paneNumber: panes.count > 1 ? number : nil,
                    tabDigit: tabDigit, workspaceDigit: digit, pinned: workspace.isPinned,
                    focusedInWorkspace: workspace.focusedPanelId == id
                )
            }
        }
    }

    func resolveLaunchedShells(_ machines: [WhispererSnapshot.Machine]) {
        for tab in whispererTabs() {
            guard let link = tab.link,
                  let host = machines.first(where: { $0.node == link.node && $0.online }),
                  let row = tab.currentSession(in: host.sessions),
                  link.sessionID != row.stableID,
                  let workspace = tabs.first(where: { $0.id == tab.workspaceID }),
                  let panel = workspace.terminalPanel(for: tab.panelID) else { continue }
            panel.bindWhispererSession(WhispererLink(node: row.node, sessionID: row.stableID, launchName: nil,
                                                    projectGroup: link.projectGroup == nil ? nil : row.groupKey,
                                                    route: row.route, evidence: row.evidence))
            WhispererBridge.remember(row, for: panel.stableSurfaceId)
        }
    }

    func performWhispererAction(_ action: WhispererAction) {
        switch action {
        case .newWorkspace(let destination):
            newWhispererWorkspace(destination: destination)
        case .selectWorkspace(let id):
            if let workspace = tabs.first(where: { $0.id == id }) { selectWorkspace(workspace) }
        case .pin(let id):
            WorkspaceActionDispatcher.performPinAction(in: self, target: .single(id))
        case .moveAdjacent(let id, let offset):
            _ = reorderWorkspace(tabId: id, by: offset)
        case .focus(let tab):
            guard let workspace = tabs.first(where: { $0.id == tab.workspaceID }),
                  workspace.panels[tab.panelID] != nil else { return }
            selectWorkspace(workspace)
            workspace.focusPanel(tab.panelID)
        case .attach(let session, let group):
            attachWhispererSession(session, in: group)
        case .newTab(let group):
            let open = group.allRows.compactMap(\.tab)
            guard let tab = open.first(where: \.focusedInWorkspace) ?? open.first else { return }
            let target = WhispererRoute(node: group.node, route: tab.link?.route)
            guard let id = group.workspaceID, let workspace = tabs.first(where: { $0.id == id }),
                  let pane = workspace.paneId(forPanelId: tab.panelID) else {
                showWhispererRouteError(target)
                return
            }
            let current = workspace.terminalPanel(for: tab.panelID)?.whispererLink
            guard target.node == (current?.node ?? "mac"), target.route == current?.route else {
                showWhispererRouteError(target)
                return
            }
            // The remote opener changes selection only after verifying the route.
            if target == .local { selectWorkspace(workspace) }
            _ = workspace.newWhispererTab(inPane: pane, anchor: tab.panelID, destination: target)
        case .reorder(let source, let target, let before):
            guard source.workspaceID == target.workspaceID,
                  let workspace = tabs.first(where: { $0.id == source.workspaceID }) else { return }
            let siblings = workspace.whispererSiblings(source.panelID)
            guard let from = siblings.firstIndex(of: source.panelID),
                  let to = siblings.firstIndex(of: target.panelID), from != to else { return }
            let index = to - (from < to ? 1 : 0) + (before ? 0 : 1)
            _ = workspace.reorderSurface(panelId: source.panelID, by: index - from)
        case .moveWorkspace(let id, let target, let before):
            if let drop = whispererDropIndex(id, target, before) {
                _ = reorderSidebarWorkspace(tabId: id, toIndex: drop.index, isDragOperation: true,
                                            usesTopLevelRows: drop.topLevel)
            }
        case .rename(let id):
            guard let workspace = tabs.first(where: { $0.id == id }) else { return }
            selectWorkspace(workspace)
            AppDelegate.shared?.requestCommandPaletteRenameWorkspace()
        case .closeWorkspace(let id):
            let nodes = Set(whispererTabs().filter { $0.workspaceID == id }.map { $0.link?.node ?? "mac" })
            guard nodes.count == 1 else { return }
            _ = closeWorkspaceWithConfirmation(tabId: id)
        case .closeTab(let tab):
            closePanelWithConfirmation(tabId: tab.workspaceID, surfaceId: tab.panelID)
        }
    }

    private func whispererDropIndex(_ id: UUID, _ target: UUID, _ before: Bool) -> (index: Int, topLevel: Bool)? {
        let topLevel = sidebarReorderUsesTopLevelRows(forDraggedWorkspaceId: id, targetWorkspaceId: target)
        // Leaving a group is a change even when the displayed position stays
        // the same. Anchors move their whole group and cannot be promoted.
        let promotesChild = topLevel && tabs.first(where: { $0.id == id })?.groupId != nil &&
            !workspaceGroups.contains(where: { $0.liveAnchorWorkspaceId == id })
        let ids = sidebarReorderWorkspaceIds(forDraggedWorkspaceId: id, targetWorkspaceId: target)
        let pins = sidebarReorderPinnedWorkspaceIds(forDraggedWorkspaceId: id, targetWorkspaceId: target)
        let allowed = sidebarReorderLegalInsertionRange(forDraggedWorkspaceId: id, targetWorkspaceId: target)
        let planner = SidebarDropPlanner()
        guard let indicator = planner.indicator(
            draggedTabId: id, targetTabId: target, tabIds: ids, pinnedTabIds: pins, legalInsertionRange: allowed,
            pointerY: before ? 0 : 1, targetHeight: 1, preserveTargetEdge: true, suppressesNoOp: !promotesChild
        ), indicator.tabId == target, indicator.edge == (before ? .top : .bottom) else { return nil }
        return planner.targetIndex(draggedTabId: id, targetTabId: target, indicator: indicator,
                                   tabIds: ids, pinnedTabIds: pins, legalInsertionRange: allowed)
            .map { ($0, topLevel) }
    }

    func whispererDropAllowed(_ id: UUID, _ target: UUID, _ before: Bool) -> Bool {
        whispererDropIndex(id, target, before) != nil
    }

    private func showWhispererRouteError(_ target: WhispererRoute) {
        let alert = NSAlert()
        alert.messageText = target.label
        alert.informativeText = String(localized: "whisperer.route.changed", defaultValue: "The destination changed or could not be verified. Refresh Machines and try again.")
        alert.addButton(withTitle: String(localized: "common.retry", defaultValue: "Retry"))
        alert.addButton(withTitle: String(localized: "alert.customColor.cancel", defaultValue: "Cancel"))
        if alert.runModal() == .alertFirstButtonReturn {
            let live = WhispererRoute.read().first { $0.node == target.node }
            if let live { WhispererBridge.shared.retry(live) }
        }
    }

    private func focusWhispererClient(_ session: WhispererSession) -> Bool {
        guard let host = WhispererBridge.shared.machines.first(where: {
            $0.online && $0.node == session.node && $0.route == session.route
        }) else { return false }
        let managers = AppDelegate.shared?.liveWorkspaceIdentityTabManagers(preferredTabManager: self) ?? [self]
        for manager in managers {
            // Resolve against all panes before comparing identities. A local
            // tty can move, and a launched shell may already have split.
            guard let client = manager.whispererTabs().first(where: {
                $0.currentSession(in: host.sessions)?.identity == session.identity
            }) else { continue }
            if manager !== self, let app = AppDelegate.shared, let window = app.windowId(for: manager) {
                _ = app.focusMainWindow(windowId: window)
            }
            manager.performWhispererAction(.focus(client))
            return true
        }
        return false
    }

    private func attachWhispererSession(_ session: WhispererSession, in group: WhispererTree.Group) {
        guard !focusWhispererClient(session) else { return }
        let destination = WhispererRoute(node: session.node, route: session.route)
        var workspaceID = group.workspaceID
        if let prior = WhispererBridge.previous(session), prior.match(session) != .exact {
            let alert = NSAlert()
            alert.messageText = String(localized: "whisperer.resume.review", defaultValue: "Review the changed session")
            let explanation: String
            switch prior.match(session) {
            case .changedHost:
                explanation = String(localized: "whisperer.resume.host", defaultValue: "The configured machine changed.")
            case .changedCheckout:
                explanation = String(localized: "whisperer.resume.checkout", defaultValue: "The checkout or revision changed.")
            default:
                explanation = String(localized: "whisperer.resume.identity", defaultValue: "The previous pane could not be matched.")
            }
            let versions = [prior, WhispererBinding(session)].map {
                [$0.branch, $0.revision.map { String($0.prefix(8)) }].compactMap { $0 }.joined(separator: " · ")
            }
            alert.informativeText = [explanation, destination.label + " · " + session.displayTitle,
                                     versions.allSatisfy(\.isEmpty) ? "" : versions.joined(separator: " → ")]
                .filter { !$0.isEmpty }.joined(separator: "\n")
            alert.addButton(withTitle: String(localized: "alert.customColor.cancel", defaultValue: "Cancel"))
            alert.addButton(withTitle: String(localized: "whisperer.resume.openCurrent", defaultValue: "Open Current Session"))
            guard alert.runModal() == .alertSecondButtonReturn else { return }
        }
        if workspaceID == nil {
            // The visible group already resolved live directories and saved
            // choices. A link's original directory may be hours out of date.
            let unique = group.candidates
            if !unique.isEmpty {
                let alert = NSAlert()
                alert.messageText = String(localized: "whisperer.attach.choose", defaultValue: "Choose a workspace")
                alert.informativeText = destination.label + " · " + session.displayTitle
                let picker = NSPopUpButton(frame: NSRect(x: 0, y: 0, width: 250, height: 26))
                let names = WhispererTree.distinctLabels(unique.map(\.workspaceTitle) + [
                    String(localized: "command.newWorkspace.title", defaultValue: "New Workspace")
                ])
                picker.addItems(withTitles: names)
                alert.accessoryView = picker
                alert.addButton(withTitle: String(localized: "sessionIndex.row.openSession", defaultValue: "Open Session"))
                alert.addButton(withTitle: String(localized: "alert.customColor.cancel", defaultValue: "Cancel"))
                guard alert.runModal() == .alertFirstButtonReturn else { return }
                if unique.indices.contains(picker.indexOfSelectedItem) {
                    workspaceID = unique[picker.indexOfSelectedItem].workspaceID
                }
            }
        }
        // Modal choices can outlive their snapshot or another window's attach.
        guard !focusWhispererClient(session) else { return }
        guard workspaceID.map({ id in tabs.contains { $0.id == id } }) ?? true,
              let command = WhispererAttach.command(for: session) else {
            showWhispererRouteError(destination)
            return
        }
        let link = WhispererLink(node: session.node, sessionID: session.stableID, launchName: nil,
                                 projectGroup: session.groupKey, route: session.route, evidence: session.evidence)
        guard let panel = openWhispererTerminal(command: command, link: link, workspaceID: workspaceID,
                                                title: session.groupTitle, tabTitle: session.displayTitle),
              let owner = tabs.first(where: { $0.panels[panel.id] != nil }) else { return }
        WhispererBridge.remember(session, for: panel.stableSurfaceId)
        WhispererAssignments.save(session.identity, in: owner.stableId)
    }

    func newWhispererWorkspace(destination: WhispererRoute) {
        if destination == .local {
            _ = addWorkspaceIfActive(inheritWorkingDirectory: false, autoWelcomeIfNeeded: false)
        } else {
            _ = newWhispererShell(destination: destination, in: nil, pane: nil, anchor: nil)
        }
    }

    @discardableResult
    func newWhispererShell(destination: WhispererRoute, in workspace: Workspace?, pane: PaneID?, anchor: UUID?) -> TerminalPanel? {
        let name = "shell-" + UUID().uuidString.lowercased().prefix(8)
        guard let command = WhispererAttach.shell(destination: destination, name: name) else {
            showWhispererRouteError(destination)
            return nil
        }
        let link = WhispererLink(node: destination.node, sessionID: nil, launchName: name,
                                 projectGroup: nil, route: destination.route)
        return openWhispererTerminal(command: command, link: link, workspaceID: workspace?.id,
                                     title: name, tabTitle: name, pane: pane, anchor: anchor)
    }

    @discardableResult
    private func openWhispererTerminal(command: String, link: WhispererLink, workspaceID: UUID?,
                                      title: String, tabTitle: String, pane requestedPane: PaneID? = nil,
                                      anchor requestedAnchor: UUID? = nil) -> TerminalPanel? {
        let workspace: Workspace
        let terminal: TerminalPanel
        if let workspaceID {
            guard let existing = tabs.first(where: { $0.id == workspaceID }),
                  let pane = requestedPane ?? existing.bonsplitController.focusedPaneId else { return nil }
            selectWorkspace(existing)
            let anchor = requestedAnchor ?? existing.focusedPanelId
            guard let panel = existing.newTerminalSurface(
                inPane: pane, focus: true, initialCommand: command,
                suppressWorkspaceRemoteStartupCommand: true, inheritStartupWork: false
            ) else { return nil }
            if let anchor { existing.joinNewPanelIntoCanvasPane(panel.id, anchor: anchor) }
            workspace = existing
            terminal = panel
            if link.node != "mac" { existing.trackRemoteTerminalSurface(panel.id) }
        } else {
            guard let created = addWorkspaceIfActive(
                title: title, initialTerminalCommand: command, initialTerminalIsRemote: link.node != "mac",
                inheritWorkingDirectory: false, select: true, eagerLoadTerminal: true, autoWelcomeIfNeeded: false
            ), let panel = created.focusedTerminalPanel else { return nil }
            workspace = created
            terminal = panel
        }
        terminal.bindWhispererSession(link)
        WhispererBridge.shared.startIfNeeded()
        workspace.setPanelCustomTitle(panelId: terminal.id, title: tabTitle, source: .auto)
        workspace.focusPanel(terminal.id)
        return terminal
    }
}

struct WhispererMachineMenu: View {
    let manager: TabManager

    var body: some View {
        Menu {
            Section(String(localized: "command.newWorkspace.title", defaultValue: "New Workspace")) {
                ForEach(WhispererBridge.shared.destinations) { target in
                    Button { manager.newWhispererWorkspace(destination: target) } label: {
                        Label(target.label, systemImage: target.symbol)
                    }
                }
            }
        } label: {
            Image(systemName: "cloud").frame(width: 24, height: 24)
        }
        .menuStyle(.borderlessButton)
        .menuIndicator(.hidden)
        .fixedSize()
        .help(String(localized: "command.newWorkspace.title", defaultValue: "New Workspace"))
    }
}
