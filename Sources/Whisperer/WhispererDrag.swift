import SwiftUI
import UniformTypeIdentifiers

/// Keep internal row moves separate from the native Bonsplit tab drag that
/// creates a new workspace. The data provider contains no terminal metadata.
struct WhispererDrag: ViewModifier {
    struct Marker: Equatable {
        let id: String
        let before: Bool
    }

    private static let type = UTType(exportedAs: "com.cmuxterm.whisperer-row", conformingTo: .data)
    let id: String?
    let height: CGFloat
    @Binding var source: String?
    @Binding var marker: Marker?
    let permits: (String, Bool) -> Bool
    let drop: (String, Bool) -> Void

    @ViewBuilder func body(content: Content) -> some View {
        if let id {
            content
                .overlay(alignment: marker?.before == true ? .top : .bottom) {
                    if marker?.id == id {
                        Capsule().fill(Color.accentColor).frame(height: 2).allowsHitTesting(false)
                    }
                }
                .onDrag {
                    source = id
                    marker = nil
                    return NSItemProvider(item: NSData(), typeIdentifier: Self.type.identifier)
                }
                .onDrop(of: [Self.type], delegate: Destination(id: id, height: height, source: $source,
                                                               marker: $marker, permits: permits, drop: drop))
        } else {
            content
        }
    }

    private struct Destination: DropDelegate {
        let id: String
        let height: CGFloat
        @Binding var source: String?
        @Binding var marker: Marker?
        let permits: (String, Bool) -> Bool
        let drop: (String, Bool) -> Void

        func dropUpdated(info: DropInfo) -> DropProposal? {
            let before = info.location.y < height / 2
            guard let source, source != id, permits(source, before) else {
                marker = nil
                return DropProposal(operation: .forbidden)
            }
            let next = Marker(id: id, before: before)
            if marker != next { marker = next }
            return DropProposal(operation: .move)
        }

        func dropExited(info: DropInfo) {
            if marker?.id == id { marker = nil }
        }

        func performDrop(info: DropInfo) -> Bool {
            defer { source = nil; marker = nil }
            let before = info.location.y < height / 2
            guard let source, source != id, permits(source, before) else { return false }
            drop(source, before)
            return true
        }
    }
}
