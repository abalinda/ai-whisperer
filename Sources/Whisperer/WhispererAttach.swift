import Foundation

enum WhispererAttach {
    static func command(for row: WhispererSession, configURL: URL = WhispererSnapshot.fileURL
        .deletingLastPathComponent().appendingPathComponent("machines.json")) -> String? {
        guard row.pid > 0, row.created > 0, row.created.isMultiple(of: 1000),
              row.id.range(of: #"\A%[0-9]{1,10}\z"#, options: .regularExpression) != nil else { return nil }

        // A pane can disappear or be reused between a snapshot and a click.
        // Never put a human-readable name, path or title into a command.
        let expected = "\(row.pid):\(row.created / 1000):\(row.id)"
        let check = """
        unset TMUX TMUX_PANE
        live=$(tmux display-message -p -t \(row.id) '#{pid}:#{session_created}:#{pane_id}') || exit 1
        [ "$live" = '\(expected)' ] || { echo 'tmux: stale pane \(row.id)' >&2; exit 1; }
        exec tmux attach-session -t \(row.id)
        """
        return route(node: row.node, check: check, configURL: configURL)
    }

    static func shell(node: String, name: String, configURL: URL = WhispererSnapshot.fileURL
        .deletingLastPathComponent().appendingPathComponent("machines.json")) -> String? {
        guard node == "boat" || node == "hetzner",
              name.range(of: #"\Ashell-[0-9a-f]{8}\z"#, options: .regularExpression) != nil else { return nil }
        return route(node: node, check: "unset TMUX TMUX_PANE\nexec tmux new-session -s \(name)", configURL: configURL)
    }

    private static func route(node: String, check: String, configURL: URL) -> String? {
        let path = #"export PATH="$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:$PATH""#
        guard node != "mac" else { return "/bin/sh -c " + quoted(path + "\n" + check) }

        guard let data = try? Data(contentsOf: configURL),
              let config = try? JSONDecoder().decode([String: String].self, from: data),
              let target = config[node] else { return nil }
        let remote = quoted("/bin/sh -c " + quoted(check))
        let client: String
        switch node {
        case "boat" where target.range(of: #"\Abx_[A-Za-z0-9_-]{1,64}\z"#, options: .regularExpression) != nil:
            client = "boat ssh --no-update -t \(target) --"
        case "hetzner" where target.range(of: #"\A[A-Za-z0-9][A-Za-z0-9._-]{0,126}\z"#, options: .regularExpression) != nil:
            client = "/usr/bin/ssh -tt -o BatchMode=yes -o ForwardAgent=no -o ConnectTimeout=8 \(target)"
        default:
            return nil
        }
        return "/bin/sh -c " + quoted(path + "\nexec " + client + " " + remote)
    }

    private static func quoted(_ value: String) -> String {
        "'" + value.replacingOccurrences(of: "'", with: "'\\''") + "'"
    }
}
