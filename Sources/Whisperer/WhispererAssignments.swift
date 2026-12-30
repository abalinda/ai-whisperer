import Foundation

/// A user-chosen destination belongs to one host and one opaque tmux pane.
/// Reordering or temporarily losing a probe never transfers the choice.
enum WhispererAssignments {
    static let key = "whisperer.destinations"

    static func decode(_ data: Data) -> [String: UUID] {
        (try? JSONDecoder().decode([String: UUID].self, from: data)) ?? [:]
    }

    static func save(_ identity: String, in workspace: UUID, defaults: UserDefaults = .standard) {
        var saved = decode(defaults.data(forKey: key) ?? Data())
        saved[identity] = workspace
        if let data = try? JSONEncoder().encode(saved) { defaults.set(data, forKey: key) }
    }
}
