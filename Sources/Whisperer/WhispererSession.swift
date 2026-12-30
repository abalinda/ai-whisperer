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
    var route: String? = nil
    var repositoryID: String? = nil
    var branch: String? = nil
    var revision: String? = nil
    var evidence: String? = nil

    /// A configured alias may be reassigned to a different server.
    var identity: String { stableID + (route.map { ":" + $0 } ?? "") }
    var isValid: Bool {
        pid > 0 && created > 0 && created.isMultiple(of: 1000) &&
        id.range(of: #"\A%[0-9]{1,10}\z"#, options: .regularExpression) != nil
    }

    var groupKey: String { node + (route.map { ":" + $0 } ?? "") + ":project:" + (projectID ?? (project.isEmpty ? session : project)) }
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
        var online: Bool
        let updatedAt: Int64
        var sessions: [WhispererSession]
        var route: String? = nil
        var lastSuccess: Int64? = nil
        var lastAttempt: Int64? = nil
        var failure: String? = nil
        var canLaunch: Bool { node == "mac" || online }
        var waiting: Int { Set(sessions.filter(\.needsInput).map(\.identity)).count }
        var working: Int { Set(sessions.filter { $0.status == "working" }.map(\.identity)).count }
    }

    let version: Int
    let updatedAt: Int64
    let machines: [Machine]
    var configurationInvalid: Bool? = nil

    static let review = Bundle.main.bundleIdentifier == "com.cmuxterm.app.debug.whisp.review"

    /// Finder can inherit another cmux window's checkout. The app bundle owns
    /// the helper version. Standalone harnesses have no bundle configuration.
    static var checkoutRoot: String? {
        let root: String?
        if Bundle.main.bundleIdentifier != nil {
            let settings = Bundle.main.object(forInfoDictionaryKey: "LSEnvironment") as? [String: Any]
            root = settings?["CMUXTERM_REPO_ROOT"] as? String
        } else {
            root = ProcessInfo.processInfo.environment["CMUXTERM_REPO_ROOT"]
        }
        guard let root, root.hasPrefix("/") else { return nil }
        return root
    }
    static let fileURL = FileManager.default.homeDirectoryForCurrentUser
        .appendingPathComponent(review
            ? ".config/whisperer-review/sessions.json" : ".config/whisperer-cmux/sessions.json")

    static func read(from file: URL = fileURL) -> WhispererSnapshot? {
        guard let size = try? file.resourceValues(forKeys: [.fileSizeKey]).fileSize, size < 4_194_304,
              let data = try? Data(contentsOf: file),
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
            var result = machine
            result.online = online
            if !online && (!fresh(updatedAt) || (machine.updatedAt > 0 && !fresh(machine.updatedAt))) {
                result.failure = "stale"
            }
            result.sessions = online ? machine.sessions.filter { row in
                row.node == machine.node && row.isValid && seen.insert(row.id).inserted
            }.map { row in
                var live = row
                live.route = machine.route
                return live
            }.sorted { left, right in
                if left.created != right.created { return left.created < right.created }
                return left.id.compare(right.id, options: .numeric) == .orderedAscending
            } : []
            return result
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
    var route: String? = nil
    var evidence: String? = nil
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
    var paneNumber: Int? = nil
    var tabDigit: Int? = nil
    var workspaceDigit: Int? = nil
    var pinned = false
    var focusedInWorkspace = false
    var nativeIndex = 0

    func currentSession(in sessions: [WhispererSession]) -> WhispererSession? {
        if (link?.node ?? "mac") == "mac", let localTTY,
           let live = sessions.first(where: { $0.node == "mac" && $0.clients?.contains(localTTY) == true }) {
            return live
        }
        guard let link else { return nil }
        let matches = sessions.filter {
            $0.node == link.node && link.route == $0.route &&
            (link.sessionID == $0.stableID || link.launchName == $0.session)
        }
        return matches.count == 1 ? matches.first : nil
    }
}

struct WhispererTree {
    struct Leaf: Identifiable {
        let tab: WhispererTab?
        let session: WhispererSession?
        var id: String { tab?.panelID.uuidString ?? session?.identity ?? "" }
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
        var candidates: [WhispererTab] = []
        var unfilteredRows: [Leaf]? = nil
        var allRows: [Leaf] { unfilteredRows ?? rows }
        var pinned: Bool { allRows.first?.tab?.pinned == true }
        var workspaceDigit: Int? { allRows.first?.tab?.workspaceDigit }
        var stableWorkspaceID: UUID? { allRows.first?.tab?.stableWorkspaceID }
        var nativeIndex: Int? { allRows.first?.tab?.nativeIndex }

        func label(for leaf: Leaf) -> String {
            let matches = allRows.filter { $0.title == leaf.title }
            guard matches.count > 1 else { return leaf.title }
            if let session = leaf.session, matches.filter({ $0.session?.id == session.id }).count == 1 {
                return "\(leaf.title) · \(session.id)"
            }
            guard let index = matches.firstIndex(where: { $0.id == leaf.id }) else { return leaf.title }
            return "\(leaf.title) · \(index + 1)"
        }

        func peers(of leaf: Leaf) -> [Leaf] {
            allRows.filter { ($0.tab == nil) == (leaf.tab == nil) && $0.tab?.paneKey == leaf.tab?.paneKey &&
                ($0.tab != nil || $0.session?.groupKey == leaf.session?.groupKey) }
        }

        func moved(_ id: String, onto target: Leaf, before: Bool? = nil) -> [String]? {
            var ids = peers(of: target).map(\.id)
            guard let from = ids.firstIndex(of: id), let to = ids.firstIndex(of: target.id), from != to else { return nil }
            ids.remove(at: from)
            let insertion = to - (from < to ? 1 : 0) + ((before ?? (from > to)) ? 0 : 1)
            ids.insert(id, at: insertion)
            return ids
        }
        var selected: Bool { rows.contains(where: \.selected) }
        var waiting: Set<String> { Set(rows.filter(\.needsInput).compactMap { $0.session?.identity }) }
        var attention: Int { waiting.count }
    }

    struct Machine: Identifiable {
        let id: String
        let label: String
        let online: Bool
        var groups: [Group]
        var host: WhispererSnapshot.Machine
        var attention: Int { groups.reduce(into: Set<String>()) { $0.formUnion($1.waiting) }.count }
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

    init(snapshot: [WhispererSnapshot.Machine], tabs: [WhispererTab], detachedOrder: [String] = [],
         assignments: [String: UUID] = [:]) {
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
            var projects: [String: [Int]] = [:]
            var detached: [String: Int] = [:]
            var native: [UUID: Int] = [:]
            let localTabs = tabs.filter { ($0.link?.node ?? "mac") == node }
            for tab in localTabs {
                let row = tab.currentSession(in: sessions)
                if let row { used.insert(row.stableID) }
                let index = native[tab.workspaceID] ?? groups.count
                if index == groups.count {
                    let id = node + ":native:" + tab.stableWorkspaceID.uuidString
                    native[tab.workspaceID] = index
                    let shared = tabs.contains { $0.workspaceID == tab.workspaceID && ($0.link?.node ?? "mac") != node }
                    groups.append(Group(id: id, node: node, title: tab.workspaceTitle,
                                        workspaceID: tab.workspaceID, rows: [], canClose: !shared))
                }
                groups[index].rows.append(Leaf(tab: tab, session: row))
                if let link = tab.link, link.projectGroup != nil, link.route == host?.route,
                   let project = row?.groupKey ?? link.projectGroup, projects[project]?.contains(index) != true {
                    projects[project, default: []].append(index)
                }
            }
            for row in sessions where !used.contains(row.stableID) {
                let options = projects[row.groupKey] ?? []
                let choice = assignments[row.identity]
                let saved = choice.flatMap { id in groups.firstIndex { $0.stableWorkspaceID == id } }
                let suggested = options.count == 1 && choice == nil ? options.first : nil
                let index = saved ?? suggested ?? detached[row.groupKey] ?? groups.count
                if index == groups.count {
                    detached[row.groupKey] = index
                    let candidates = options.compactMap { groups[$0].rows.first?.tab }
                    groups.append(Group(id: row.groupKey, node: node, title: row.groupTitle,
                                        workspaceID: nil, rows: [], candidates: candidates))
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
            let details = host ?? .init(node: node, label: label, online: false, updatedAt: 0, sessions: [])
            return Machine(id: node, label: label, online: details.online, groups: groups, host: details)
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
                match.unfilteredRows = group.allRows
                match.rows = group.rows.filter { row in
                    (!needsInputOnly || row.needsInput) && (whole || row.title.localizedCaseInsensitiveContains(query)
                        || row.session?.matches(query) == true)
                }
                return match.rows.isEmpty ? nil : match
            }
            return result.groups.isEmpty && (needsInputOnly || !all) ? nil : result
        }
    }
}

enum WhispererAction {
    case newWorkspace(WhispererRoute)
    case newTab(WhispererTree.Group)
    case focus(WhispererTab)
    case attach(WhispererSession, UUID?)
    case reorder(WhispererTab, WhispererTab, Bool)
    case moveWorkspace(UUID, UUID, Bool)
    case moveAdjacent(UUID, Int)
    case selectWorkspace(UUID)
    case pin(UUID)
    case rename(UUID)
    case closeWorkspace(UUID)
    case closeTab(WhispererTab)
}
