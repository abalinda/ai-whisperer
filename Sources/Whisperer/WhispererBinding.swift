import Foundation

/// No terminal contents, account identity, working path or launch command.
struct WhispererBinding: Codable, Equatable, Sendable {
    let node: String
    let route: String?
    let identity: String
    let project: String?
    let branch: String?
    let revision: String?
    let evidence: String?

    init(_ row: WhispererSession) {
        node = row.node
        route = row.route
        identity = row.stableID
        project = row.repositoryID ?? row.projectID
        branch = row.branch
        revision = row.revision
        evidence = row.evidence
    }

    enum Match {
        case exact, changedHost, changedCheckout, reusedPane, unverified
    }

    func match(_ live: WhispererSession) -> Match {
        guard node == live.node, route == live.route else { return .changedHost }
        guard identity == live.stableID else { return .reusedPane }
        guard let evidence, let current = live.evidence else { return .unverified }
        guard project == live.repositoryID ?? live.projectID, evidence == current,
              branch == live.branch, revision == live.revision else { return .changedCheckout }
        return .exact
    }

    static func row(_ binding: Self, machines: [WhispererSnapshot.Machine]) -> WhispererSession? {
        guard let machine = machines.first(where: { $0.node == binding.node && $0.route == binding.route && $0.online }),
              let row = machine.sessions.first(where: { $0.stableID == binding.identity }),
              binding.match(row) == .exact else { return nil }
        return row
    }
}
