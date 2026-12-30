import CryptoKit
import Foundation

/// The display target and its opaque configuration revision. A retained menu
/// item cannot silently follow a reassigned SSH alias or a changed box ID.
struct WhispererRoute: Equatable, Sendable, Identifiable {
    let node: String
    let route: String?
    var id: String { node + ":" + (route ?? "local") }
    var label: String { node == "mac" ? "Mac" : (node == "boat" ? "boat.dev" : "Hetzner") }
    var symbol: String { node == "mac" ? "laptopcomputer" : "server.rack" }
    var transport: String {
        switch node {
        case "mac": String(localized: "commandPalette.currentWork.local", defaultValue: "Local")
        case "boat": "boat ssh"
        default: "SSH"
        }
    }

    static let local = WhispererRoute(node: "mac", route: nil)
    static let configURL = WhispererSnapshot.fileURL.deletingLastPathComponent().appendingPathComponent("machines.json")

    /// Mirror the bridge grammar, including whole-file rejection. Local shells
    /// never depend on valid remote configuration or on a running tmux server.
    static func read(from file: URL = configURL) -> [Self] {
        guard let size = try? file.resourceValues(forKeys: [.fileSizeKey]).fileSize, size <= 4096,
              let data = try? Data(contentsOf: file),
              let config = try? JSONDecoder().decode([String: String].self, from: data),
              Set(config.keys).isSubset(of: ["boat", "hetzner"]) else { return [.local] }
        var result: [Self] = [.local]
        for node in ["boat", "hetzner"] {
            guard let alias = config[node] else { continue }
            let pattern = node == "boat" ? #"\Abx_[A-Za-z0-9_-]{1,64}\z"# : #"\A[A-Za-z0-9][A-Za-z0-9._-]{0,126}\z"#
            guard alias.range(of: pattern, options: .regularExpression) != nil else { return [.local] }
            let digest = SHA256.hash(data: Data((node + ":" + alias).utf8))
            result.append(Self(node: node, route: digest.prefix(16).map { String(format: "%02x", $0) }.joined()))
        }
        return result
    }

    static func roster(routes: [Self], snapshot: WhispererSnapshot?, now: Int64) -> [WhispererSnapshot.Machine] {
        let current = snapshot?.availableMachines(at: now) ?? []
        return routes.map { destination in
            if let machine = current.first(where: { $0.node == destination.node && $0.route == destination.route }) {
                return machine
            }
            return .init(node: destination.node, label: destination.label, online: false, updatedAt: 0,
                         sessions: [], route: destination.route, failure: "connecting")
        }
    }

    func verified(configURL: URL, now: Int64) -> WhispererSnapshot.Machine? {
        let routes = Self.read(from: configURL)
        guard routes.contains(self) else { return nil }
        let file = configURL.deletingLastPathComponent().appendingPathComponent("sessions.json")
        return Self.roster(routes: routes, snapshot: WhispererSnapshot.read(from: file), now: now).first {
            $0.node == node && $0.route == route && $0.online
        }
    }
}

extension WhispererSnapshot.Machine {
    var destination: WhispererRoute { WhispererRoute(node: node, route: route) }
}
