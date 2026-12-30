import Foundation

@main
struct AttachmentCheck {
    static func main() throws {
        if CommandLine.arguments.count == 5 {
            let args = CommandLine.arguments
            let dir = URL(fileURLWithPath: args[4]).appendingPathComponent(".config/whisperer-cmux")
            let file = dir.appendingPathComponent("sessions.json")
            let config = dir.appendingPathComponent("machines.json")
            let now = Int64(Date().timeIntervalSince1970 * 1000)
            guard let machine = WhispererSnapshot.read(from: file)?.availableMachines(at: now).first,
                  let row = machine.sessions.first(where: { $0.stableID == "mac:\(args[2]):\(args[1]):\(args[3])000" }),
                  row.evidence != nil, row.revision != nil,
                  let command = WhispererAttach.command(for: row, configURL: config) else { exit(1) }
            print(command)
            return
        }
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: false)
        defer { try? FileManager.default.removeItem(at: dir) }
        let config = dir.appendingPathComponent("machines.json")
        let file = dir.appendingPathComponent("sessions.json")
        func routes() -> [WhispererRoute] { WhispererRoute.read(from: config) }
        precondition(routes() == [.local])
        for raw in [#"{"hetzner":"-x"}"#, #"{"unknown":"x","boat":"bx_valid"}"#,
                    #"{"boat":"bx_invalid\n"}"#, #"{"boat":"bx_valid","hetzner":"invalid;hostname"}"#] {
            try Data(raw.utf8).write(to: config)
            precondition(routes() == [.local])
        }
        try Data(#"{"hetzner":"test-box","boat":"bx_demo"}"#.utf8).write(to: config)
        let destinations = routes()
        let now: Int64 = 123_456_789
        precondition(destinations.map(\.node) == ["mac", "boat", "hetzner"])
        precondition(WhispererRoute.roster(routes: destinations, snapshot: nil, now: now).map(\.canLaunch) == [true, false, false])
        let payload = destinations.map { route -> [String: Any] in
            var machine: [String: Any] = [
                "node": route.node, "updatedAt": now, "online": true, "label": route.label,
                "sessions": [[
                    "node": route.node, "id": "%3", "session": "injection; echo unsafe", "title": "unsafe",
                    "harness": "shell", "status": "shell", "project": "unsafe", "pid": 8, "created": 9000,
                    "evidence": String(repeating: "a", count: 24), "branch": "main",
                ] as [String: Any]]
            ]
            machine["route"] = route.route
            return machine
        }
        let data = try JSONSerialization.data(withJSONObject: ["version": 1, "updatedAt": now, "machines": payload])
        try data.write(to: file)
        let available = WhispererSnapshot.read(from: file)!.availableMachines(at: now)
        for host in available {
            let row = host.sessions[0], route = host.destination, binding = WhispererBinding(row)
            let command = WhispererAttach.command(for: row, configURL: config, now: now)
            precondition(command?.contains("launch.mjs") == true)
            precondition(command?.contains("unsafe") == false && command?.contains("injection") == false)
            precondition(WhispererAttach.command(for: row, configURL: config, now: now + 30_000) == nil)
            precondition(WhispererBinding.row(binding, machines: available) == row)
            var changed = row
            changed.revision = "123"
            precondition(binding.match(changed) == .changedCheckout)
            changed.branch = "another"
            precondition(binding.match(changed) == .changedCheckout)
            changed.evidence = nil
            precondition(binding.match(changed) == .unverified)
            changed.route = "replaced"
            precondition(binding.match(changed) == .changedHost)
            precondition(WhispererAttach.command(for: changed, configURL: config, now: now) == nil)
            let usedAgain = WhispererSession(node: row.node, id: row.id, session: row.session, title: row.title, status: row.status,
                                              harness: row.harness, project: row.project, created: row.created, pid: 17, route: row.route)
            precondition(binding.match(usedAgain) == .reusedPane)
            precondition(WhispererAttach.command(for: usedAgain, configURL: config, now: now) == nil)
            var offline = host
            offline.online = false
            precondition(WhispererBinding.row(binding, machines: [offline]) == nil)
            let shell = WhispererAttach.shell(destination: route, name: "shell-1234abcd", configURL: config, now: now)
            precondition((shell == nil) == (route == .local))
            precondition(WhispererAttach.shell(destination: route, name: "shell-aaaaaa;id", configURL: config, now: now) == nil)
            precondition(WhispererAttach.shell(destination: route, name: "shell-1234abcd", configURL: config, now: now - 1) == nil)
            let task = Process()
            task.executableURL = URL(fileURLWithPath: "/bin/sh")
            task.arguments = ["-nc", command!]
            try task.run()
            task.waitUntilExit()
            precondition(task.terminationStatus == 0)
        }
        try Data(#"{"boat":"bx_two"}"#.utf8).write(to: config)
        let pending = WhispererRoute.roster(routes: routes(), snapshot: WhispererSnapshot.read(from: file), now: now)
        precondition(pending.count == 2 && pending[1].failure == "connecting")
        for route in destinations.dropFirst() + routes().dropFirst() {
            precondition(WhispererAttach.shell(destination: route, name: "shell-1234abcd", configURL: config, now: now) == nil)
        }
        precondition(WhispererAttach.command(for: available[1].sessions[0], configURL: config, now: now) == nil)
        print("Route, expiry, host rotation, checkout, pane reuse and offline restore checks passed")
    }
}
