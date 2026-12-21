import Foundation

@main
struct TerminalCheck {
    static func main() {
        let link = "https://example.org/authorize?client=test&redirect=http%3A%2F%2Flocalhost%3A5050%2Fcallback&scope=read+write"
        let columns = 34
        let rows = stride(from: 0, to: link.count, by: columns).map {
            String(link.dropFirst($0).prefix(columns))
        }
        let text = rows.joined(separator: "\n")
        let copy = TerminalSoftWrapCopy(terminalColumns: columns)
        let selected = copy.joiningSoftWraps(in: text, wrapFlags: rows.map { _ in false })
        guard selected == link else {
            print("FAIL: copying a hard-wrapped terminal URL inserts line breaks")
            exit(1)
        }
        print("Terminal URL check passed")
    }
}
