import Foundation

@main
struct HelperCheck {
    static func main() async throws {
        let currentRoot = CommandLine.arguments[1]
        let worker = WhispererWorker()
        var results: [String] = []
        for await event in await worker.events(review: true) {
            if let result = event.sample?.node { results.append(result) }
        }
        guard results == ["current"] else {
            print("FAIL the review helper came from an inherited checkout")
            exit(1)
        }
        let target = URL(fileURLWithPath: currentRoot)
        let config = target.appendingPathComponent("machines.json")
        let row = WhispererSession(node: "mac", id: "%7", session: "demo", title: "demo",
                                   status: "running", harness: "shell", project: "test", created: 9000, pid: 8)
        guard let command = WhispererAttach.command(for: row, configURL: config, now: 123456),
              command.contains(currentRoot + "/whisperer/bridge/launch.mjs") && command.contains("--review") else {
            print("FAIL the launcher came from an inherited checkout")
            exit(1)
        }
        print("PASS the bundled checkout controls probe, provider working directory and attachment")
    }
}
