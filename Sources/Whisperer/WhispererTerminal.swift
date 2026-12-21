import Foundation

// TUIs often paint a URL a row at a time. Ghostty sees hard line breaks
// even when the text visually fills the grid. Never join arbitrary commands.
enum WhispererTerminal {
    // Ghostty may report only the first physical row of a long query.
    // An explicit hyperlink can have a different destination from its label.
    static func destination(runtime: String?, visible: String?) -> String? {
        guard let runtime, !runtime.isEmpty else { return visible }
        guard let visible, visible.hasPrefix(runtime), runtime.contains("?"),
              let original = URL(string: runtime), let extended = URL(string: visible),
              original.host == extended.host, original.port == extended.port,
              original.path == extended.path else { return runtime }
        return visible
    }

    // Only inspect visible cells around an explicit click. The first row must
    // already contain the complete host. A continuation cannot change it.
    static func link(row: Int, column: Int, columns: Int, rows: Int, read: (Int) -> String) -> String? {
        guard (0..<rows).contains(row), (0..<columns).contains(column) else { return nil }
        var start = row
        var line = read(row)
        // A wide character after the URL cannot affect the hit column.
        guard line.utf8.prefix(column + 1).allSatisfy({ $0 < 128 }),
              let cell = line.utf8.dropFirst(column).first, cell > 32 else { return nil }

        while !line.contains("https://") && !line.contains("http://") {
            guard start > 0, row - start < 32, !line.hasPrefix(" ") else { return nil }
            let previous = read(start - 1)
            guard previous.utf8.count == columns, !previous.hasSuffix(" ") else { return nil }
            start -= 1
            line = previous
        }
        guard start == row || line.utf8.allSatisfy({ $0 < 128 }) else { return nil }
        let offset = start == row ? column : columns - 1
        let delimiters = CharacterSet.whitespacesAndNewlines.union(CharacterSet(charactersIn: "<>\"‘’“”`"))
        let prefix = line.prefix(offset + 1)
        let head = String(prefix).components(separatedBy: delimiters).last ?? ""
        let tail = String(line.dropFirst(offset + 1)).components(separatedBy: delimiters).first ?? ""
        var value = head + tail
        guard value.hasPrefix("https://") || value.hasPrefix("http://"),
              let host = URL(string: value)?.host, !host.isEmpty else { return nil }
        var end = start
        var stop = offset + 1 + tail.count
        while stop == columns, end + 1 < rows, end - start < 32,
              value.utf8.count < 8192, value.dropFirst(8).contains(where: { "/?#".contains($0) }) {
            let next = read(end + 1)
            let token = next.prefix { !$0.isWhitespace }
            // A short bare word on its own line is usually unrelated output.
            // Preserve query continuations and URLs wrapped after a prompt.
            guard value.contains("?") || token.contains(where: { "/?&=%#".contains($0) })
                    || token.count == columns || offset + 1 > head.count,
                  !token.isEmpty, !token.contains("://"), token.utf8.allSatisfy({ $0 > 32 && $0 < 127 }),
                  next.dropFirst(token.count).allSatisfy({ $0.isWhitespace }) else { break }
            end += 1
            stop = token.count
            value += token
        }
        guard row <= end, row != end || column < stop,
              value.utf8.count <= 8192, let url = URL(string: value, encodingInvalidCharacters: false),
              url.host == host, url.user == nil, url.password == nil else { return nil }
        return value
    }
}
