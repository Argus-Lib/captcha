import Foundation
import WebKit

/// Receives `webkit.messageHandlers.argusBridge.postMessage(...)` from the widget.
final class ArgusWebBridge: NSObject, WKScriptMessageHandler {
    var onToken: ((ArgusToken) -> Void)?
    var onError: ((ArgusError) -> Void)?

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let body = message.body as? [String: Any],
              let type = body["type"] as? String else { return }
        switch type {
        case "argus:result":
            let t = ArgusToken(
                token: body["token"] as? String ?? "",
                expiresAt: body["expiresAt"] as? Int ?? 0,
                challenge: body["challenge"] as? String ?? "",
                risk: body["risk"] as? Int ?? 0
            )
            onToken?(t)
        case "argus:error":
            onError?(ArgusError(code: body["code"] as? String ?? "ARGUS_INTERNAL",
                                message: body["message"] as? String ?? ""))
        default:
            break
        }
    }
}
