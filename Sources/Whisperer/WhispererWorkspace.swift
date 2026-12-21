import AppKit
import CmuxTerminal

extension TabManager {
    func openWhispererSession(_ session: WhispererSession) {
        for workspace in tabs {
            for case let terminal as TerminalPanel in workspace.panels.values {
                guard terminal.whispererSessionID == session.stableID,
                      terminal.surface.renderHealth != .shellExited else { continue }
                selectWorkspace(workspace)
                workspace.focusPanel(terminal.id)
                return
            }
        }

        guard let command = WhispererAttach.command(for: session) else {
            NSSound.beep()
            return
        }
        let workspace = addWorkspaceIfActive(
            title: session.displayTitle,
            initialTerminalCommand: command,
            initialTerminalIsRemote: session.node != "mac",
            inheritWorkingDirectory: false,
            select: true,
            eagerLoadTerminal: true,
            autoWelcomeIfNeeded: false
        )
        workspace?.focusedTerminalPanel?.whispererSessionID = session.stableID
    }
}
