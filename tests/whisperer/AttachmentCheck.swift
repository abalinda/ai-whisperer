import Foundation

@main
struct AttachmentCheck {
    static func main() throws {
        let config = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: config) }
        func command(_ node: String, _ id: String = "%3", _ pid: Int = 8, _ created: Int64 = 9000) -> String? {
            let row = WhispererSession(node: node, id: id, session: "bad; echo injection", title: "$(echo injection)",
                                       status: "done", harness: "codex", project: "injection", created: created, pid: pid)
            return WhispererAttach.command(for: row, configURL: config)
        }
        precondition(command("mac")?.contains("injection") == false)
        precondition(command("mac", "%2;echo injection") == nil)
        precondition(command("mac", "%3\n") == nil)
        precondition(command("mac", "%3", -1) == nil)
        precondition(command("mac", "%3", 8, 1100) == nil)
        precondition(command("hetzner") == nil)
        try Data(#"{"hetzner":"-oProxyCommand=test","boat":"bx_test;bad"}"#.utf8).write(to: config)
        precondition(command("hetzner") == nil && command("boat") == nil)
        try Data(#"{"hetzner":"test-box","boat":"bx_demo"}"#.utf8).write(to: config)
        precondition(command("unknown") == nil)
        precondition(command("hetzner")?.contains("test-box") == true)
        precondition(command("boat")?.contains("bx_demo") == true)
        precondition(WhispererAttach.shell(node: "boat", name: "shell-aaaaaaaa;id", configURL: config) == nil)
        precondition(WhispererAttach.shell(node: "unknown", name: "shell-aaaaaaaa", configURL: config) == nil)
        for (node, target) in [("boat", "bx_demo"), ("hetzner", "test-box")] {
            let cmd = WhispererAttach.shell(node: node, name: "shell-aaaaaaaa", configURL: config)!
            precondition(cmd.contains(target) && cmd.contains("tmux new-session -s shell-aaaaaaaa"))
            precondition(!cmd.contains(node == "boat" ? "test-box" : "bx_demo"))
        }
        let offline = WhispererSnapshot.Machine(node: "boat", label: "Boat", online: false, updatedAt: 0, sessions: [])
        let online = WhispererSnapshot.Machine(node: "boat", label: "Boat", online: true, updatedAt: 1, sessions: [])
        let identity = "boat:8:%3:9000"
        let recovered = WhispererBridge.restoreRow(identity, machines: [offline])!
        precondition(WhispererAttach.command(for: recovered, configURL: config) == command("boat"))
        precondition(WhispererBridge.restoreRow(identity, machines: [online]) == nil)
        precondition(WhispererBridge.restoreRow("boat:8:%3;id:9000", machines: [offline]) == nil)
        precondition(WhispererBridge.restoreRow("mac:8:%3:9000", machines: [offline]) == nil)
        for node in ["mac", "boat", "hetzner"] {
            let task = Process()
            task.executableURL = URL(fileURLWithPath: "/bin/sh")
            task.arguments = ["-nc", command(node)!]
            try task.run()
            task.waitUntilExit()
            precondition(task.terminationStatus == 0)
        }
        if CommandLine.arguments.count == 4 {
            let args = CommandLine.arguments
            print(command("mac", args[1], Int(args[2])!, Int64(args[3])! * 1000)!)
        }
    }
}
