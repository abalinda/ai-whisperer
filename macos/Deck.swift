// SPDX-License-Identifier: MIT
import AppKit
import AVFoundation
import WebKit

/// This app is dedicated to the Mac board. Other hosts are peers, never web views.
struct Board {
    let url: URL
    static let local = Board(url: URL(string: "http://127.0.0.1:7777/")!)

    func permits(_ candidate: URL?) -> Bool {
        guard let candidate, candidate.user == nil, candidate.password == nil,
              candidate.scheme == url.scheme, candidate.host == url.host, candidate.port == url.port else { return false }
        return ["", "/", "/index.html"].contains(candidate.path)
    }

    @MainActor func permits(_ origin: WKSecurityOrigin) -> Bool {
        origin.protocol == url.scheme && origin.host == url.host && origin.port == url.port
    }
}

/// Reveal a local path in Finder, never open or execute a file from terminal output.
@MainActor
final class FinderLink: NSObject, WKScriptMessageHandlerWithReply {
    private let board: Board

    init(board: Board) { self.board = board }

    static func localFile(_ path: String) -> URL? {
        guard path.utf8.count <= 4096, !path.unicodeScalars.contains(where: CharacterSet.controlCharacters.contains),
              path.hasPrefix("/") || path.hasPrefix("~/") else { return nil }
        let home = FileManager.default.homeDirectoryForCurrentUser.resolvingSymlinksInPath()
        let file = URL(fileURLWithPath: (path as NSString).expandingTildeInPath).standardizedFileURL
        guard file.path.hasPrefix(home.path + "/") else { return nil }
        let local = file.resolvingSymlinksInPath()
        guard local.path.hasPrefix(home.path + "/"), FileManager.default.fileExists(atPath: local.path) else { return nil }
        return local
    }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage,
                               replyHandler: @escaping @MainActor (Any?, String?) -> Void) {
        guard message.frameInfo.isMainFrame, board.permits(message.frameInfo.securityOrigin),
              board.permits(message.webView?.url), message.webView?.window?.isKeyWindow == true,
              let path = message.body as? String, let file = Self.localFile(path) else {
            return replyHandler(false, nil)
        }
        NSWorkspace.shared.activateFileViewerSelecting([file])
        replyHandler(true, nil)
    }
}

@MainActor
final class Deck: NSObject, WKNavigationDelegate, WKUIDelegate {
    let board: Board
    let view: WKWebView
    var onFailure: (() -> Void)?
    var onLoad: (() -> Void)?
    private(set) var ready = false

    init(board: Board, store: WKWebsiteDataStore) {
        self.board = board
        let config = WKWebViewConfiguration()
        config.websiteDataStore = store
        config.userContentController.addScriptMessageHandler(FinderLink(board: board), contentWorld: .page, name: "deckReveal")
        config.userContentController.addUserScript(WKUserScript(
            source: "window.__DECK_MAC__ = true;", injectionTime: .atDocumentStart, forMainFrameOnly: true))
        view = WKWebView(frame: .zero, configuration: config)
        super.init()
        view.navigationDelegate = self
        view.uiDelegate = self
    }

    func load() {
        ready = false
        view.load(URLRequest(url: board.url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 12))
    }

    func send(_ command: String) {
        guard ready && board.permits(view.url) else { return }
        view.callAsyncJavaScript(
            "window.dispatchEvent(new CustomEvent('deck-command', {detail: command}))",
            arguments: ["command": command], in: nil, in: .page, completionHandler: nil)
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping @MainActor (WKNavigationActionPolicy) -> Void) {
        let url = action.request.url
        if action.targetFrame?.isMainFrame == true && board.permits(url) {
            return decisionHandler(.allow)
        }
        // PR links and URLs in transcripts open in the default browser, never inside Deck.
        if action.navigationType == .linkActivated, action.sourceFrame.isMainFrame,
           board.permits(action.sourceFrame.securityOrigin),
           let url, ["https", "http"].contains(url.scheme), url.host != nil,
           url.user == nil, url.password == nil {
            NSWorkspace.shared.open(url)
        }
        decisionHandler(.cancel)
    }

    func webView(_ webView: WKWebView, decidePolicyFor response: WKNavigationResponse,
                 decisionHandler: @escaping @MainActor (WKNavigationResponsePolicy) -> Void) {
        guard response.isForMainFrame, board.permits(response.response.url),
              (response.response as? HTTPURLResponse)?.statusCode == 200,
              response.response.mimeType == "text/html" else {
            decisionHandler(.cancel)
            fail()
            return
        }
        decisionHandler(.allow)
    }

    func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) {
        ready = false
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        guard board.permits(webView.url) else { return fail() }
        ready = true
        onLoad?()
    }

    private func fail() {
        ready = false
        onFailure?()
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        if (error as NSError).code != NSURLErrorCancelled { fail() }
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        if (error as NSError).code != NSURLErrorCancelled { fail() }
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { fail() }

    func webView(_ webView: WKWebView, decideMediaCapturePermissionsFor origin: WKSecurityOrigin,
                 initiatedBy frame: WKFrameInfo, type: WKMediaCaptureType) async -> WKPermissionDecision {
        guard type == .microphone, frame.isMainFrame, board.permits(origin),
              board.permits(frame.securityOrigin), board.permits(webView.url) else { return .deny }
        // The OS mediates the grant; don't ask for microphone access until first use.
        let allowed = await AVCaptureDevice.requestAccess(for: .audio)
        return allowed && board.permits(webView.url) ? .grant : .deny
    }

    func webView(_ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping @MainActor ([URL]?) -> Void) {
        guard frame.isMainFrame, board.permits(frame.securityOrigin),
              board.permits(webView.url), let window = webView.window else {
            return completionHandler(nil)
        }
        let panel = NSOpenPanel()
        panel.allowedContentTypes = [.image]
        panel.allowsMultipleSelection = parameters.allowsMultipleSelection
        panel.beginSheetModal(for: window) { answer in completionHandler(answer == .OK ? panel.urls : nil) }
    }
}
