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

    fileprivate func matches(_ search: String) -> Bool {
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

extension WhispererSnapshot.Machine {
    func filtered(_ query: String, needsInputOnly: Bool) -> [WhispererSession] {
        let search = query.trimmingCharacters(in: .whitespacesAndNewlines)
        let wholeMachine = label.localizedCaseInsensitiveContains(search) || node.localizedCaseInsensitiveContains(search)
        return sessions.filter { row in
            (!needsInputOnly || row.needsInput) && (wholeMachine || row.matches(search))
        }
    }
}
