import Foundation

// The actual dispatcher, renderer and planner run without any app session or user defaults.
enum SidebarWorkspaceRenderItemID { case group(UUID), workspace(UUID) }
struct Workspace {
    let id = UUID()
    var groupId: UUID?
    var isPinned = false
}
struct WorkspaceGroup {
    let id = UUID()
    let anchorWorkspaceId: UUID
    var liveAnchorWorkspaceId: UUID? { anchorWorkspaceId }
    var isEmpty = false
    var isPinned = false
    var isCollapsed = true
}
@MainActor final class TabManager {
    var workspaceGroups: [WorkspaceGroup] = []
    var tabs: [Workspace] = []
    var selectedWorkspace: Workspace?
    func selectWorkspace(_ workspace: Workspace) { selectedWorkspace = workspace }
    func setPinned(workspaceIds: [UUID], pinned: Bool) -> [UUID] {
        let changed = tabs.filter { workspaceIds.contains($0.id) && $0.isPinned != pinned }.map(\.id)
        for i in tabs.indices where changed.contains(tabs[i].id) { tabs[i].isPinned = pinned }
        return changed
    }
    var model: TabManager { self }
    func isWorkspaceGroupHeader(_ id: UUID) -> Bool { workspaceGroups.contains { $0.anchorWorkspaceId == id } }
    func isWorkspaceGroupAnchor(_ id: UUID) -> Bool { isWorkspaceGroupHeader(id) }
    func sidebarTopLevelWorkspaceIdsIncludingEmptyGroups(promotingWorkspaceId id: UUID?) -> [UUID] {
        tabs.filter { $0.groupId == nil || $0.id == id || isWorkspaceGroupHeader($0.id) }.map(\.id)
    }

    // Capture which native mutation owns the planned index. Group promotion
    // has a different index space from a reorder inside an expanded group.
    var committed: (id: UUID, index: Int, top: Bool)?
    func reorderTopLevelWorkspaceItem(tabId: UUID, toIndex: Int, promotesGroupedWorkspace: Bool) -> Bool {
        committed = (tabId, toIndex, promotesGroupedWorkspace)
        return true
    }
    func reorderWorkspace(tabId: UUID, toIndex: Int, isDragOperation: Bool, explicitGroupId: UUID?) -> Bool {
        committed = (tabId, toIndex, false)
        return true
    }
    func sidebarReorderPinnedWorkspaceIds(forDraggedWorkspaceId: UUID, targetWorkspaceId: UUID) -> Set<UUID> {
        Set(tabs.filter(\.isPinned).map(\.id))
    }
    var legalRange: ClosedRange<Int>?
    func sidebarReorderLegalInsertionRange(forDraggedWorkspaceId: UUID, targetWorkspaceId: UUID) -> ClosedRange<Int>? {
        legalRange
    }
}

@main
struct NavigationCheck {
    @MainActor static func main() throws {
        guard verifyRestoreFallbacks() else { exit(1) }
        let manager = TabManager()
        manager.tabs = (0..<11).map { _ in Workspace() }
        let ids = manager.tabs.map(\.id)
        let a = ids[0], b = ids[1], c = ids[2]
        let first = WorkspaceActionDispatcher.performPinAction(in: manager, target: .single(a))
        precondition(first?.changedWorkspaceIds == [a] && first?.pinned == true)
        precondition(WorkspaceActionDispatcher.performPinAction(in: manager, target: .single(UUID())) == nil)
        precondition(!manager.whispererDropAllowed(c, a, true))
        precondition(manager.whispererDropAllowed(c, a, false))
        precondition(!manager.whispererDropAllowed(a, b, false))
        precondition(!manager.whispererDropAllowed(c, b, false))
        precondition(!manager.whispererDropAllowed(a, a, true))
        precondition(!manager.whispererDropAllowed(UUID(), a, false))
        let second = WorkspaceActionDispatcher.performPinAction(in: manager, target: .single(a))
        precondition(second?.changedWorkspaceIds == [a] && second?.pinned == false)
        precondition(manager.whispererDropAllowed(c, a, true))
        precondition(manager.whispererDropAllowed(c, a, false))
        manager.legalRange = 1...3
        precondition(!manager.whispererDropAllowed(c, a, true))
        precondition(manager.whispererDropAllowed(c, a, false))
        print("PASS native pin, unpin, drop edges, pinned and group boundaries, stale targets and no-ops")

        let grouped = TabManager()
        let anchor = Workspace(), last = Workspace()
        let expanded = WorkspaceGroup(anchorWorkspaceId: anchor.id, isCollapsed: false)
        grouped.workspaceGroups = [expanded]
        var header = anchor
        header.groupId = expanded.id
        let child = Workspace(groupId: expanded.id), sibling = Workspace(groupId: expanded.id)
        grouped.tabs = [header, child, sibling, last]
        var dropFailures = 0
        func move(_ id: UUID, below target: UUID, index: Int, top: Bool) {
            grouped.committed = nil
            grouped.drop(.moveWorkspace(id, target, false))
            let ok = grouped.committed.map { $0.id == id && $0.index == index && $0.top == top } == true
            print(ok ? "PASS" : "FAIL", "commit grouped drop", index, "top-level", top)
            if !ok { dropFailures += 1 }
        }
        // Removing membership is a real change even when the projected
        // top-level index stays at 1. Merely staying in the group is not.
        grouped.committed = nil
        grouped.drop(.moveWorkspace(child.id, last.id, true))
        if grouped.committed?.top != true || grouped.committed?.index != 1 {
            print("FAIL same-index drop out of the group")
            dropFailures += 1
        } else {
            print("PASS promoting a grouped child can keep the same index")
        }
        precondition(!grouped.whispererDropAllowed(child.id, sibling.id, true))
        precondition(!grouped.whispererDropAllowed(header.id, last.id, true))
        move(sibling.id, below: last.id, index: 2, top: true)
        move(child.id, below: sibling.id, index: 2, top: false)
        let extra = Workspace()
        grouped.tabs.append(extra)
        move(extra.id, below: header.id, index: 1, top: true)
        if dropFailures != 0 { exit(1) }

        func checkDigits(_ expected: [UUID]) {
            let groups = Dictionary(uniqueKeysWithValues: manager.workspaceGroups.map { ($0.id, $0) })
            let items = SidebarWorkspaceRenderItem.renderItems(tabs: manager.tabs, groupsById: groups)
            let index = SidebarWorkspaceRenderItem.numberedWorkspaceIndexById(from: items)
            precondition(SidebarWorkspaceRenderItem.numberedWorkspaceIds(from: items) == expected)
            for digit in 1...9 {
                let target = digit == 9 ? expected.count - 1 : digit - 1
                precondition(manager.selectWorkspaceByNumber(digit) == target)
                precondition(manager.selectedWorkspace?.id == expected[target])
                precondition(index[expected[target]] == target)
                precondition(WorkspaceShortcutMapper.digitForWorkspace(at: target, workspaceCount: index.count) == digit)
            }
            if expected.count > 9 {
                precondition(WorkspaceShortcutMapper.digitForWorkspace(at: 8, workspaceCount: index.count) == nil)
            }
        }
        manager.tabs[0].isPinned = true
        checkDigits(ids)
        manager.tabs[0].isPinned = false
        let group = WorkspaceGroup(anchorWorkspaceId: a)
        manager.workspaceGroups = [group]
        manager.tabs[0].groupId = group.id
        manager.tabs[1].groupId = group.id
        checkDigits(Array(ids.dropFirst(2)))
        manager.workspaceGroups[0].isCollapsed = false
        checkDigits(Array(ids.dropFirst()))
        print("PASS rendered workspaces agree with digits 1–8 and last through pinning, collapse and expansion")

        let suite = "whisperer-fixture." + UUID().uuidString
        guard let defaults = UserDefaults(suiteName: suite) else { fatalError("Test defaults unavailable") }
        defer { defaults.removePersistentDomain(forName: suite) }
        let row = WhispererSession(node: "mac", id: "%1", session: "demo", title: "task",
                                   status: "working", harness: "shell", project: "demo", created: 1000, pid: 42)
        let host = WhispererSnapshot.Machine(node: "mac", label: "Mac", online: true, updatedAt: 1000, sessions: [row])
        let tab = WhispererTab(workspaceID: a, stableWorkspaceID: b, panelID: UUID(), workspaceTitle: "A", title: "A",
                               selected: true, workspaceDigit: 1, pinned: true)
        var remote = tab
        remote.link = .init(node: "boat", sessionID: nil, launchName: "task", projectGroup: nil, route: "fixture")
        WhispererAssignments.save(row.identity, in: b, defaults: defaults)
        let assignments = WhispererAssignments.decode(defaults.data(forKey: WhispererAssignments.key) ?? Data())
        precondition(assignments[row.identity] == b)
        for sample in [[host], [], [host]] {
            let tree = WhispererTree(snapshot: sample, tabs: [tab, remote], assignments: assignments)
            let projections = tree.machines.flatMap(\.groups)
            precondition(projections.count == 2 && projections.allSatisfy { $0.pinned && $0.workspaceDigit == 1 && !$0.canClose })
            precondition(projections[0].rows.count == (sample.isEmpty ? 1 : 2))
            precondition(projections[0].stableWorkspaceID == b)
        }
        print("PASS mixed-host projections reflect the same pin and digit and keep the chosen workspace across a disconnect")

        func value(_ json: String) throws -> WhispererUsage.Bucket.Value {
            try JSONDecoder().decode(WhispererUsage.Bucket.self, from: Data(json.utf8)).value(at: 10)
        }
        let examples: [(String, WhispererUsage.Bucket.Value)] = [
            ("{}", .unknown), (#"{"remainingFraction":-0.1}"#, .unknown),
            (#"{"remainingFraction":0}"#, .exhausted), (#"{"remainingFraction":0.002}"#, .percentage("<1%")),
            (#"{"remainingFraction":0.999}"#, .percentage(">99%")), (#"{"remainingFraction":1}"#, .percentage("100%")),
            (#"{"remainingCount":2,"limitCount":8}"#, .remaining(2, 8)), (#"{"remainingCount":0}"#, .exhausted),
            (#"{"remainingFraction":0.9,"resetAt":10}"#, .expired), (#"{"disabled":true,"remainingCount":0}"#, .disabled)
        ]
        for (input, expected) in examples {
            let actual = try value(input)
            precondition(actual == expected, "Unexpected window value for \(input)")
        }
        let input = #"{"provider":"codex","host":"mac","source":"fixture","updatedAt":100,"groups":[]}"#
        let usage = try JSONDecoder().decode(WhispererUsage.self, from: Data(input.utf8))
        precondition(usage.stale(at: 99) && !usage.stale(at: 90_099) && usage.stale(at: 90_100))
        print("PASS usage windows distinguish disabled, expired, unknown, exhausted, small fractions and stale data")
    }
}
