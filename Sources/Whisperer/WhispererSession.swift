import Foundation

struct WhispererSession: Decodable, Equatable, Sendable {
    let node: String
    let id: String
    let session: String
    let title: String
    let status: String
    let harness: String
    let project: String
    let created: Int64
    let pid: Int
    var projectID: String? = nil
    var clients: [String]? = nil

    var groupKey: String { node + ":project:" + (projectID ?? (project.isEmpty ? session : project)) }
    var groupTitle: String { project.isEmpty ? session : project }

    // Pane numbers repeat on other machines and can be reused after a tmux restart.
    var stableID: String { "\(node):\(pid):\(id):\(created)" }
    var needsInput: Bool { status == "needs-you" }
    var displayTitle: String { title.isEmpty ? session : title }

    var agentName: String {
        switch harness {
        case "claude": String(localized: "globalSearch.agent.claude", defaultValue: "Claude")
        case "codex": String(localized: "agentSession.provider.codex", defaultValue: "Codex")
        case "agy": "agy"
        case "shell": String(localized: "agentSession.web.shellLabel", defaultValue: "Shell")
        default: harness
        }
    }

    func matches(_ search: String) -> Bool {
        search.isEmpty || [session, title, project, agentName, harness].contains {
            $0.localizedCaseInsensitiveContains(search)
        }
    }
}

struct WhispererSnapshot: Decodable, Sendable {
    struct Machine: Decodable, Equatable, Sendable {
        let node: String
        let label: String
        let online: Bool
        let updatedAt: Int64
        let sessions: [WhispererSession]
    }

    let version: Int
    let updatedAt: Int64
    let machines: [Machine]

    static let fileURL = FileManager.default.homeDirectoryForCurrentUser
        .appendingPathComponent(".config/whisperer-cmux/sessions.json")

    static func read(from file: URL = fileURL) -> WhispererSnapshot? {
        guard let data = try? Data(contentsOf: file),
              let value = try? JSONDecoder().decode(Self.self, from: data),
              value.version == 1,
              Set(value.machines.map(\.node)).count == value.machines.count else { return nil }
        return value
    }

    // Expire both a stopped bridge and a single stalled machine. Never open an old
    // route just because another machine has since published a fresh snapshot.
    func availableMachines(at now: Int64) -> [Machine] {
        func fresh(_ time: Int64) -> Bool { time <= now && time > now - 30_000 }
        return machines.map { machine in
            let online = machine.online && fresh(updatedAt) && fresh(machine.updatedAt)
            var seen = Set<String>()
            let sessions = online ? machine.sessions.filter { row in
                row.node == machine.node && row.created > 0 && row.pid > 0 &&
                row.id.first == "%" && row.id.count > 1 && row.id.dropFirst().allSatisfy { $0.isASCII && $0.isNumber } && seen.insert(row.id).inserted
            }.sorted { left, right in
                if left.created != right.created { return left.created < right.created }
                return left.id.compare(right.id, options: .numeric) == .orderedAscending
            } : []
            return Machine(node: machine.node, label: machine.label, online: online,
                           updatedAt: machine.updatedAt, sessions: sessions)
        }
    }
}

// A native tab can exist without tmux. A detached tmux pane can exist without
// a tab. Keep both identities so selecting a row never opens a second client.
struct WhispererLink: Equatable {
    let node: String
    let sessionID: String?
    let launchName: String?
    let projectGroup: String?
}

struct WhispererTab: Equatable {
    let workspaceID: UUID
    let stableWorkspaceID: UUID
    let panelID: UUID
    let workspaceTitle: String
    let title: String
    let selected: Bool
    var link: WhispererLink? = nil
    var localTTY: String? = nil
    var paneKey: String? = nil

    func currentSession(in sessions: [WhispererSession]) -> WhispererSession? {
        if (link?.node ?? "mac") == "mac", let localTTY,
           let live = sessions.first(where: { $0.node == "mac" && $0.clients?.contains(localTTY) == true }) {
            return live
        }
        guard let link else { return nil }
        return sessions.first { $0.node == link.node && (link.sessionID == $0.stableID || link.launchName == $0.session) }
    }
}

struct WhispererTree {
    struct Leaf: Identifiable {
        let tab: WhispererTab?
        let session: WhispererSession?
        var id: String { tab?.panelID.uuidString ?? session?.stableID ?? "" }
        var title: String { tab?.title ?? session?.displayTitle ?? "" }
        var selected: Bool { tab?.selected == true }
        var needsInput: Bool { session?.needsInput == true }
    }

    struct Group: Identifiable {
        let id: String
        let node: String
        var title: String
        let workspaceID: UUID?
        var rows: [Leaf]
        var canClose = true

        func label(for leaf: Leaf) -> String {
            guard let session = leaf.session, rows.contains(where: { $0.id != leaf.id && $0.title == leaf.title })
            else { return leaf.title }
            return "\(leaf.title) · \(session.id)"
        }

        func peers(of leaf: Leaf) -> [Leaf] {
            rows.filter { ($0.tab == nil) == (leaf.tab == nil) && $0.tab?.paneKey == leaf.tab?.paneKey }
        }

        func moved(_ id: String, onto target: Leaf) -> [String]? {
            var ids = peers(of: target).map(\.id)
            guard let from = ids.firstIndex(of: id), let to = ids.firstIndex(of: target.id), from != to else { return nil }
            ids.insert(ids.remove(at: from), at: to)
            return ids
        }
        var selected: Bool { rows.contains(where: \.selected) }
        var attention: Int { rows.filter(\.needsInput).count }
    }

    struct Machine: Identifiable {
        let id: String
        let label: String
        let online: Bool
        var groups: [Group]
        var attention: Int { groups.reduce(0) { $0 + $1.attention } }
    }

    let machines: [Machine]

    static func distinctLabels(_ names: [String]) -> [String] {
        let reserved = Set(names)
        var used = Set<String>()
        var counts: [String: Int] = [:]
        return names.map { name in
            if used.insert(name).inserted { return name }
            var number = counts[name] ?? 1
            var label: String
            repeat {
                number += 1
                label = "\(name) · \(number)"
            } while reserved.contains(label) || used.contains(label)
            counts[name] = number
            used.insert(label)
            return label
        }
    }

    init(snapshot: [WhispererSnapshot.Machine], tabs: [WhispererTab], detachedOrder: [String] = []) {
        var rank: [String: Int] = [:]
        for (index, id) in detachedOrder.enumerated() { rank[id] = index }
        var nodes = ["mac"]
        for node in snapshot.map(\.node) + tabs.compactMap({ $0.link?.node }) where !nodes.contains(node) {
            nodes.append(node)
        }
        machines = nodes.map { node in
            let host = snapshot.first { $0.node == node }
            let sessions = host?.sessions ?? []
            var groups: [Group] = []
            var used = Set<String>()
            var projects: [String: Int] = [:]
            var native: [UUID: Int] = [:]
            let localTabs = tabs.filter { ($0.link?.node ?? "mac") == node }
            for tab in localTabs {
                let row = tab.currentSession(in: sessions)
                if let row { used.insert(row.stableID) }
                let index = native[tab.workspaceID] ?? groups.count
                if index == groups.count {
                    let attached = localTabs.first { $0.workspaceID == tab.workspaceID && $0.link?.projectGroup != nil }
                    let project = attached?.currentSession(in: sessions)?.groupKey ?? attached?.link?.projectGroup
                    let key = node + ":native:" + tab.stableWorkspaceID.uuidString
                    let id = project.flatMap { projects[$0] == nil ? $0 : nil } ?? key
                    if let project, id == project { projects[project] = index }
                    native[tab.workspaceID] = index
                    let shared = tabs.contains { $0.workspaceID == tab.workspaceID && ($0.link?.node ?? "mac") != node }
                    groups.append(Group(id: id, node: node, title: tab.workspaceTitle,
                                        workspaceID: tab.workspaceID, rows: [], canClose: !shared))
                }
                groups[index].rows.append(Leaf(tab: tab, session: row))
            }
            for row in sessions where !used.contains(row.stableID) {
                let index = projects[row.groupKey] ?? groups.count
                if index == groups.count {
                    projects[row.groupKey] = index
                    groups.append(Group(id: row.groupKey, node: node, title: row.groupTitle, workspaceID: nil, rows: []))
                }
                groups[index].rows.append(Leaf(tab: nil, session: row))
            }
            let titles = Self.distinctLabels(groups.map(\.title))
            for index in groups.indices {
                groups[index].title = titles[index]
                if !rank.isEmpty {
                    groups[index].rows.sort {
                        if $0.tab != nil || $1.tab != nil { return $0.tab != nil && $1.tab == nil }
                        return rank[$0.id, default: Int.max] < rank[$1.id, default: Int.max]
                    }
                }
            }
            let label = node == "boat" ? "boat.dev" : host?.label ?? (node == "mac" ? "Mac" : "Hetzner")
            return Machine(id: node, label: label, online: host?.online ?? false, groups: groups)
        }
    }

    func filtered(_ text: String, needsInputOnly: Bool) -> [Machine] {
        let query = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !query.isEmpty || needsInputOnly else { return machines }
        return machines.compactMap { machine in
            var result = machine
            let all = query.isEmpty || machine.label.localizedCaseInsensitiveContains(query)
            result.groups = machine.groups.compactMap { group in
                var match = group
                let whole = all || group.title.localizedCaseInsensitiveContains(query)
                match.rows = group.rows.filter { row in
                    (!needsInputOnly || row.needsInput) && (whole || row.title.localizedCaseInsensitiveContains(query)
                        || row.session?.matches(query) == true)
                }
                return match.rows.isEmpty ? nil : match
            }
            return result.groups.isEmpty ? nil : result
        }
    }
}

enum WhispererAction {
    case newWorkspace(String)
    case newTab(WhispererTree.Group)
    case focus(WhispererTab)
    case attach(WhispererSession, UUID?)
    case reorder(WhispererTab, WhispererTab)
    case moveWorkspace(UUID, UUID, Bool)
    case rename(UUID)
    case closeWorkspace(UUID)
    case closeTab(WhispererTab)
}
