#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../.."
out="$(mktemp -d)"
trap 'rm -rf "$out"' EXIT
sdk="$(xcrun --sdk macosx --show-sdk-path)"
planner=Packages/macOS/CmuxFoundation/Sources/CmuxFoundation/SidebarDrop
# Load the same rendering, dispatch, shortcut and drop code as the app. The
# fixture only supplies window-owned models and a recorder for mutations.
{
    sed '/^import CmuxWorkspaces$/d' Sources/SidebarWorkspaceRenderItem.swift
    sed -n '/^enum WorkspaceShortcutMapper {/,/^}/p' Sources/App/TerminalDirectoryOpenSupport.swift
    echo "extension TabManager {"
    coordinator=Packages/macOS/CmuxWorkspaces/Sources/CmuxWorkspaces/Coordinators/WorkspaceReorderCoordinator.swift
    sed -n '/^    public func sidebarReorderUsesTopLevelRows(/,/^    }/p; /^    public func sidebarReorderWorkspaceIds(/,/^    }/p; /^    public func reorderSidebarWorkspace(/,/^    }/p' "$coordinator"
    echo '    func drop(_ action: WhispererAction) { switch action {'
    sed -n '/^        case .moveWorkspace(/,/^        case .rename(/{ /^        case .rename(/!p; }' Sources/Whisperer/WhispererWorkspace.swift
    echo '        default: preconditionFailure("Expected workspace move") } }'
    sed -n '/^    private func whispererDropIndex(/,/^    }/p; /^    func whispererDropAllowed(/,/^    }/p' Sources/Whisperer/WhispererWorkspace.swift
    echo "}"
} > "$out/Navigation.swift"
python3 tests/whisperer/restore.py > "$out/Restore.swift"
swiftc -swift-version 6 "$out/Restore.swift" -sdk "$sdk" "$out/Navigation.swift" \
  "$planner"/{SidebarDropPlanner,SidebarDropIndicator,OrderedWorkspaceDropTargets}.swift \
  Sources/WorkspaceActionDispatcher.swift Sources/TabManager+NumberedWorkspaceSelection.swift \
  Sources/Whisperer/Whisperer{Session,Route,Usage,Assignments}.swift tests/whisperer/NavigationCheck.swift -o "$out/check"
"$out/check"
