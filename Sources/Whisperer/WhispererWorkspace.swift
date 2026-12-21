import AppKit
import CmuxTerminal
import SwiftUI

struct WhispererWindowSidebar: View {
    @ObservedObject var manager: TabManager
    let onClose: () -> Void
    @State private var refreshedTabs: [WhispererTab] = []

    var body: some View {
        WhispererSidebar(
            tabs: refreshedTabs,
            onAction: { action in
                manager.performWhispererAction(action)
                refresh()
            },
            onClose: onClose,
            onRefresh: { machines in
                manager.resolveLaunchedShells(machines)
                refresh()
            }
        )
        .onAppear {
            WhispererBridge.shared.startIfNeeded()
            refresh()
        }
        .onChange(of: manager.selectedTabId) { refresh() }
        .onChange(of: manager.tabs.map(\.id)) { refresh() }
        .onChange(of: manager.selectedWorkspace?.focusedPanelId) { refresh() }
    }

    private func refresh() {
        let tabs = manager.whispererTabs()
        if refreshedTabs != tabs { refreshedTabs = tabs }
    }
}

extension TabManager {
    func whispererTabs() -> [WhispererTab] {
        tabs.flatMap { workspace -> [WhispererTab] in
            let directory = (workspace.currentDirectory as NSString).lastPathComponent
            let label = workspace.customTitle ?? (directory.isEmpty ? workspace.title : directory)
            let name = label.isEmpty ? String(localized: "commandPalette.kind.terminal", defaultValue: "Terminal") : label
            return workspace.orderedPanelIds.compactMap { id in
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
                    localTTY: tty
                )
            }
        }
    }

    func resolveLaunchedShells(_ machines: [WhispererSnapshot.Machine]) {
        for workspace in tabs {
            for case let panel as TerminalPanel in workspace.panels.values {
                guard let link = panel.whispererLink, let name = link.launchName,
                      let host = machines.first(where: { $0.node == link.node }),
                      let row = host.sessions.first(where: { $0.session == name }) else { continue }
                panel.whispererLink = WhispererLink(node: row.node, sessionID: row.stableID,
                                                    launchName: nil, projectGroup: nil)
                WhispererBridge.remember(row.stableID, for: panel.stableSurfaceId)
            }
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
        case .rename(let id):
            guard let workspace = tabs.first(where: { $0.id == id }) else { return }
            selectWorkspace(workspace)
            AppDelegate.shared?.requestCommandPaletteRenameWorkspace()
        case .closeWorkspace(let id):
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
            guard let panel = existing.newTerminalSurface(
                inPane: pane, focus: true, initialCommand: command,
                suppressWorkspaceRemoteStartupCommand: true, inheritStartupWork: false
            ) else { return nil }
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
        if let id = link.sessionID { WhispererBridge.remember(id, for: terminal.stableSurfaceId) }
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
