import AppKit
import CmuxFoundation
import CmuxTerminal
import SwiftUI

struct WhispererWindowSidebar: View {
    @ObservedObject var manager: TabManager
    @Binding var selectedTabIds: Set<UUID>
    @Binding var lastSidebarSelectionIndex: Int?
    let onClose: () -> Void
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
            onClose: onClose,
            droppedWorkspaceID: droppedWorkspaceID,
            onRefresh: { machines in
                manager.resolveLaunchedShells(machines)
                refresh()
            }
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
        .onChange(of: manager.selectedWorkspace?.focusedPanelId) { refresh() }
    }

    private func refresh() {
        let tabs = manager.whispererTabs()
        if refreshedTabs != tabs { refreshedTabs = tabs }
    }
}

extension Notification.Name {
    static let whispererTabOrderChanged = Notification.Name("whisperer.tabOrderChanged")
}

extension Workspace {
    var whispererPanelIDs: [UUID] {
        guard layoutMode == .canvas else { return orderedPanelIds }
        let canvas = canvasModel.layout.allPanelIds.map(\.rawValue)
        return canvas + orderedPanelIds.filter { !canvas.contains($0) }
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
    func whispererTabs() -> [WhispererTab] {
        tabs.flatMap { workspace -> [WhispererTab] in
            let directory = (workspace.currentDirectory as NSString).lastPathComponent
            let label = workspace.customTitle ?? (directory.isEmpty ? workspace.title : directory)
            let name = label.isEmpty ? String(localized: "commandPalette.kind.terminal", defaultValue: "Terminal") : label
            return workspace.whispererPanelIDs.compactMap { id in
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
                    localTTY: tty, paneKey: workspace.whispererPaneKey(id)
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
            panel.whispererLink = WhispererLink(node: row.node, sessionID: row.stableID, launchName: nil,
                                               projectGroup: link.projectGroup == nil ? nil : row.groupKey)
            WhispererBridge.remember(row.stableID, for: panel.stableSurfaceId)
        }
    }

    func performWhispererAction(_ action: WhispererAction) {
        switch action {
        case .newWorkspace(let node):
            newWhispererWorkspace(node: node)
        case .focus(let tab):
            guard let workspace = tabs.first(where: { $0.id == tab.workspaceID }),
                  workspace.panels[tab.panelID] != nil else { return }
            selectWorkspace(workspace)
            workspace.focusPanel(tab.panelID)
        case .attach(let session, let workspaceID):
            if let tab = whispererTabs().first(where: {
                $0.link?.sessionID == session.stableID ||
                ($0.link?.node == session.node && $0.link?.launchName == session.session)
            }) {
                performWhispererAction(.focus(tab))
                return
            }
            guard let command = WhispererAttach.command(for: session) else { NSSound.beep(); return }
            let link = WhispererLink(node: session.node, sessionID: session.stableID,
                                     launchName: nil, projectGroup: session.groupKey)
            openWhispererTerminal(command: command, link: link, workspaceID: workspaceID,
                                  title: session.groupTitle, tabTitle: session.displayTitle)
        case .newTab(let group):
            guard let id = group.workspaceID, let workspace = tabs.first(where: { $0.id == id }) else { return }
            selectWorkspace(workspace)
            if group.node == "mac" {
                guard let pane = workspace.bonsplitController.focusedPaneId else { return }
                _ = workspace.newTerminalSurface(inPane: pane, focus: true, inheritWorkingDirectoryFallback: true)
            } else {
                _ = newWhispererShell(node: group.node, in: workspace)
            }
        case .reorder(let source, let target):
            guard source.workspaceID == target.workspaceID,
                  let workspace = tabs.first(where: { $0.id == source.workspaceID }) else { return }
            let siblings = workspace.whispererSiblings(source.panelID)
            guard let from = siblings.firstIndex(of: source.panelID),
                  let to = siblings.firstIndex(of: target.panelID) else { return }
            _ = workspace.reorderSurface(panelId: source.panelID, by: to - from)
        case .moveWorkspace(let id, let target, let before):
            _ = reorderWorkspace(tabId: id, before: before ? target : nil, after: before ? nil : target, isDragOperation: true)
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

    func newWhispererWorkspace(node: String) {
        if node == "mac" {
            _ = addWorkspaceIfActive(inheritWorkingDirectory: false, autoWelcomeIfNeeded: false)
        } else {
            _ = newWhispererShell(node: node, in: nil)
        }
    }

    @discardableResult
    func newWhispererShell(node: String, in workspace: Workspace?) -> TerminalPanel? {
        let name = "shell-" + UUID().uuidString.lowercased().prefix(8)
        guard let command = WhispererAttach.shell(node: node, name: name) else { NSSound.beep(); return nil }
        let link = WhispererLink(node: node, sessionID: nil, launchName: name, projectGroup: nil)
        return openWhispererTerminal(command: command, link: link, workspaceID: workspace?.id,
                                      title: name, tabTitle: name)
    }

    @discardableResult
    private func openWhispererTerminal(command: String, link: WhispererLink, workspaceID: UUID?,
                                        title: String, tabTitle: String) -> TerminalPanel? {
        let workspace: Workspace
        let terminal: TerminalPanel
        if let workspaceID {
            guard let existing = tabs.first(where: { $0.id == workspaceID }),
                  let pane = existing.bonsplitController.focusedPaneId else { return nil }
            selectWorkspace(existing)
            let anchor = existing.focusedPanelId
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
        terminal.whispererLink = link
        if let id = link.sessionID {
            WhispererBridge.remember(id, for: terminal.stableSurfaceId)
        } else if link.launchName != nil {
            // The titlebar also creates remote shells with the session tree hidden.
            WhispererBridge.shared.startIfNeeded()
            Task { @MainActor [weak self, weak terminal] in
                for _ in 0..<20 {
                    guard terminal?.whispererLink?.launchName != nil, self != nil else { return }
                    let hosts = await Task.detached(priority: .utility) {
                        WhispererSnapshot.read()?.availableMachines(at: Int64(Date().timeIntervalSince1970 * 1000)) ?? []
                    }.value
                    guard terminal?.surface.renderHealth != .shellExited else { return }
                    self?.resolveLaunchedShells(hosts)
                    try? await Task.sleep(for: .seconds(3))
                }
            }
        }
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
                ForEach(WhispererBridge.destinations, id: \.node) { target in
                    Button { manager.newWhispererWorkspace(node: target.node) } label: {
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
