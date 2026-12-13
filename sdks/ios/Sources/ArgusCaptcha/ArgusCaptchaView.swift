import UIKit
import WebKit

/// A UIView hosting the Argus widget in a locked-down WKWebView.
public final class ArgusCaptchaView: UIView {
    public var onToken: ((ArgusToken) -> Void)?
    public var onError: ((ArgusError) -> Void)?

    private let bridge = ArgusWebBridge()
    private let webView: WKWebView
    private var config: ArgusConfig?

    public override init(frame: CGRect) {
        let cfg = WKWebViewConfiguration()
        cfg.userContentController.addUserScript(WKUserScript(source: "", injectionTime: .atDocumentStart, forMainFrameOnly: true))
        webView = WKWebView(frame: .zero, configuration: cfg)
        super.init(frame: frame)
        cfg.userContentController.add(bridge, name: "argusBridge")

        webView.navigationDelegate = self
        webView.translatesAutoresizingMaskIntoConstraints = false
        addSubview(webView)
        NSLayoutConstraint.activate([
            webView.leadingAnchor.constraint(equalTo: leadingAnchor),
            webView.trailingAnchor.constraint(equalTo: trailingAnchor),
            webView.topAnchor.constraint(equalTo: topAnchor),
            webView.bottomAnchor.constraint(equalTo: bottomAnchor),
        ])

        bridge.onToken = { [weak self] t in DispatchQueue.main.async { self?.onToken?(t) } }
        bridge.onError = { [weak self] e in DispatchQueue.main.async { self?.onError?(e) } }
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) not supported") }

    public func load(_ config: ArgusConfig) {
        self.config = config
        webView.load(URLRequest(url: config.widgetURL()))
    }
}

extension ArgusCaptchaView: WKNavigationDelegate {
    public func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                        decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = action.request.url, let config = config else {
            decisionHandler(.allow); return
        }
        // Lock navigation to the Argus service origin.
        let targetOrigin = "\(url.scheme ?? "https")://\(url.host ?? "")\(url.port.map { ":\($0)" } ?? "")"
        decisionHandler(targetOrigin == config.origin ? .allow : .cancel)
    }
}
