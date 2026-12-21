import Foundation

// TUIs often paint a URL a row at a time. Ghostty sees hard line breaks
// even when the text visually fills the grid. Never join arbitrary commands.
enum WhispererTerminal {
    static func copiedText(_ text: String, columns: Int) -> String {
        guard text.contains("\n"), text.utf8.count <= 8192 else { return text }
        let lines = text.components(separatedBy: "\n")
        guard let first = lines.first, first.hasPrefix("https://") || first.hasPrefix("http://"),
              let url = link(row: 0, column: 0, columns: columns, rows: lines.count, read: { lines[$0] }),
              url == lines.joined() else { return text }
        return url
    }

    // Only inspect visible cells around an explicit click. The first row must
    // already contain the complete host. A continuation cannot change it.
    static func link(row: Int, column: Int, columns: Int, rows: Int, read: (Int) -> String) -> String? {
        guard (0..<rows).contains(row), (0..<columns).contains(column) else { return nil }
        var start = row
        var line = read(row)
        guard line.utf8.allSatisfy({ $0 < 128 }), column < line.utf8.count,
              line.utf8[line.utf8.index(line.startIndex, offsetBy: column)] > 32 else { return nil }

        while !line.contains("https://") && !line.contains("http://") {
            guard start > 0, row - start < 32, !line.hasPrefix(" ") else { return nil }
            let previous = read(start - 1)
            guard previous.utf8.count == columns, !previous.hasSuffix(" ") else { return nil }
            start -= 1
            line = previous
        }
        guard line.utf8.allSatisfy({ $0 < 128 }) else { return nil }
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
            guard !token.isEmpty, !token.contains("://"), token.utf8.allSatisfy({ $0 > 32 && $0 < 127 }),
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
