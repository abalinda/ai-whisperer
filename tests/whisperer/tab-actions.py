"""Compile the actual dispatch handlers with recording doubles, including the pane callback."""
from pathlib import Path


def function(path, signature):
    lines = Path(path).read_text().splitlines()
    start = next(i for i, line in enumerate(lines) if line.startswith("    func " + signature))
    return "\n".join(lines[start:lines.index("    }", start) + 1])


print("import Foundation\nextension WorkspaceSpy {")
print("@discardableResult")
print(function("Sources/Whisperer/WhispererWorkspace.swift", "newWhispererTab("))
print("@discardableResult")
print(function("Sources/Workspace.swift", "newTerminalSurfaceInFocusedPane("))
print(function("Sources/Workspace.swift", "splitTabBar(_ controller: BonsplitController, didRequestNewTab"))
print("}\nextension ManagerSpy {\n    func sidebar(_ action: WhispererAction) {\n        switch action {")
handler = function("Sources/Whisperer/WhispererWorkspace.swift", "performWhispererAction(")
start = handler.index("        case .newTab(")
print(handler[start:handler.index("\n        case ", start)])
print('        default: preconditionFailure("Expected new tab")\n        }\n    }\n}')

# Run the picker decision up to the first AppKit call, recording the offered
# destinations. No alert or real attachment occurs in this fixture.
source = Path("Sources/Whisperer/WhispererWorkspace.swift").read_text()
start = source.index("        if workspaceID == nil {", source.index("    private func attachWhispererSession("))
end = source.index("                let alert = NSAlert()", start)
print("""
extension ManagerSpy {
    func offered(_ session: WhispererSession, group: WhispererTree.Group) -> [UUID] {
        let workspaceID = group.workspaceID
""")
print(source[start:end])
print(r"""
                return unique.map(\.workspaceID)
            }
        }
        return []
    }
}
""")
