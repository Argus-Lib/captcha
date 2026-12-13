# iOS integration

Swift Package that wraps the shared widget in an origin-locked `WKWebView`.

## Add the package

```swift
// Package.swift dependency
.package(url: "https://your.host/argus-ios.git", from: "0.1.0")
```

## Present the widget

```swift
import ArgusCaptcha

ArgusCaptcha.present(
    from: self,
    config: ArgusConfig(
        sitekey: "ark_live_acme",
        endpoint: URL(string: "https://captcha.example.com")!,
        cdata: "login:session-42"
    )
) { result in
    switch result {
    case .success(let tok):
        submitToBackend(tok.token)          // tok.expiresAt / tok.challenge / tok.risk
    case .failure(let err):
        print(err.code, err.message)
    }
}
```

## Or embed the view

```swift
let view = ArgusCaptchaView()
view.onToken = { tok in print(tok.token) }
view.onError = { err in print(err.code) }
container.addSubview(view)
view.load(ArgusConfig(sitekey: "ark_live_acme", endpoint: endpoint))
```

## Security

- `WKNavigationDelegate` cancels any navigation outside the Argus `origin`.
- The bridge is a single `WKScriptMessageHandler` named `argusBridge` (result/error only).
- Widget runs `?embed=webview&bridge=ios`.

## Requirements

- iOS 15+, Swift 5.9+. Build with Xcode (iOS SDK / simulator).
