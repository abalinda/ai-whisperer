"""Exercise both native fallback paths when the checked connection cannot resume."""
from pathlib import Path


workspace = Path("Sources/Workspace.swift").read_text()
start = workspace.index("            let whisperer = remoteConfiguration == nil")
middle = workspace.index("            let restorableAgent = Self.restorableAgentForSessionRestore(", start)
fallback = workspace.index("            let restorableTmuxStartCommand = localTmuxStartCommand", middle)
end = workspace.index("            let restoredTmuxStartupScript =", fallback)
print("""
import Foundation

private struct RestoreSpy {
    struct Binding { let kind: String }
    struct Terminal {
        var tmuxStartCommand: String? = "old command"
        var agent: String? = nil
        var hibernation: String? = nil
        var claudeBackgroundViewer: String? = nil
        var resumeBinding: Binding? = Binding(kind: "tmux")
    }
    struct Snapshot {
        var stableSurfaceId: UUID? = UUID()
        var terminal: Terminal? = Terminal()
    }
    struct Bridge {
        var bound: Bool
        var fresh: Bool
        func hasBinding(_ id: UUID?) -> Bool { bound }
        func restore(_ id: UUID?) -> (command: String, checked: Bool)? {
            bound && fresh ? ("verified command", true) : nil
        }
    }
    struct Policy {
        func localTmuxStartCommand(_ raw: String?) -> String? { nil }
        func restorableTmuxStartCommand(_ raw: String?) -> String? { raw }
    }
    let WhispererBridge: Bridge
    let sessionRestorePolicy = Policy()
    let remoteConfiguration: String? = nil
    let restoreStartupBlocked = false
    let liveSessionOwner: UUID? = nil
    let stablePanelHasLiveProcess = false
    let suppressesResumeForBackgroundSession = false
    let restorableAgent: String? = nil
    let restoredBindingLaunch: String? = nil

    func launch(_ snapshot: Snapshot) -> (String?, String?) {
""")
print(workspace[start:middle])
print(workspace[fallback:end])
print("""
        _ = snapshotRestorableAgent
        return (restorableTmuxStartCommand, persistedResumeBinding?.kind)
    }
}

func verifyRestoreFallbacks() -> Bool {
    let native = RestoreSpy(WhispererBridge: .init(bound: false, fresh: false))
    let fresh = RestoreSpy(WhispererBridge: .init(bound: true, fresh: true))
    let paused = RestoreSpy(WhispererBridge: .init(bound: true, fresh: false))
    let results = [
        native.launch(.init()) == ("old command", "tmux"),
        fresh.launch(.init()) == ("verified command", nil),
        paused.launch(.init()) == (nil, nil),
        paused.launch(.init(terminal: .init(resumeBinding: nil))) == (nil, nil),
        paused.launch(.init(terminal: .init(tmuxStartCommand: nil, resumeBinding: .init(kind: "agent")))) == (nil, "agent")
    ]
    print(results.allSatisfy { $0 } ? "PASS" : "FAIL", "a paused connection suppresses saved tmux commands and bindings only", results)
    return results.allSatisfy { $0 }
}
""")
