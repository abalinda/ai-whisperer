import AppKit

@main
struct TerminalCheck {
    @MainActor static func main() {
        let link = "https://example.org/authorize?client=test&redirect=http%3A%2F%2Flocalhost%3A5050%2Fcallback&scope=read+write"
        let columns = 34
        let rows = stride(from: 0, to: link.count, by: columns).map {
            String(link.dropFirst($0).prefix(columns))
        }
        let text = rows.joined(separator: "\n")
        let copy = TerminalSoftWrapCopy(terminalColumns: columns)
        let selected = copy.joiningSoftWraps(in: text, wrapFlags: rows.map { _ in false })
        precondition(selected == text, "Stock cmux preserves hard line breaks")
        for (index, line) in rows.enumerated() {
            for cell in line.indices {
                let column = line.distance(from: line.startIndex, to: cell)
                let hit = WhispererTerminal.link(row: index, column: column, columns: columns,
                                                rows: rows.count, read: { rows[$0] })
                precondition(hit == link, "Missed link at row \(index), column \(column)")
            }
        }
        let exact = "https://example.org/"
        for status in ["READY", "OK", "$"] {
            let lines = [exact, status]
            precondition(WhispererTerminal.link(row: 1, column: 0, columns: exact.count,
                                               rows: 2, read: { lines[$0] }) == nil)
        }
        precondition(WhispererTerminal.link(row: 0, column: 5, columns: 80, rows: 1,
                                            read: { _ in "https://example.org/login ✓" }) == exact + "login")
        let target = "https://example.org"
        precondition(WhispererTerminal.destination(runtime: target, visible: target + ".other.test/path") == target)
        precondition(WhispererTerminal.destination(runtime: rows[0], visible: link) == link)
        let line = "See https://example.org/help for help"
        func hit(_ x: Int) -> String? {
            WhispererTerminal.link(row: 0, column: x, columns: 80, rows: 1, read: { _ in line })
        }
        precondition(hit(2) == nil && hit(3) == nil && hit(8) == "https://example.org/help" && hit(31) == nil)
        // A private pasteboard keeps the user's clipboard out of this test.
        let clipboard = NSPasteboard.withUniqueName()
        defer { clipboard.releaseGlobally() }
        precondition(clipboard.setString(link, forType: .string))
        precondition(clipboard.string(forType: .string) == link)
        let login = "https://example.org/authorize?" + String(repeating: "a%2Fb%3Fc=1&", count: 42) + "end"
        for width in [30, 48, 79, 83, 100, 124] {
            let grid = stride(from: 0, to: login.count, by: width).map {
                String(login.dropFirst($0).prefix(width)).padding(toLength: width, withPad: " ", startingAt: 0)
            } + ["", "Instructions below"]
            for row in 0..<(grid.count - 2) {
                precondition(WhispererTerminal.link(row: row, column: 0, columns: width, rows: grid.count,
                                                    read: { grid[$0] }) == login)
            }
            precondition(WhispererTerminal.link(row: grid.count - 1, column: 0, columns: width, rows: grid.count,
                                                read: { grid[$0] }) == nil)
        }
        print("Terminal link and isolated macOS clipboard checks passed")
    }
}
