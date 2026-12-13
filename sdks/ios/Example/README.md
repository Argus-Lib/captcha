# ArgusCaptcha iOS example

```swift
import ArgusCaptcha

ArgusCaptcha.present(from: self, config: ArgusConfig(
    sitekey: "ark_live_demo",
    endpoint: URL(string: "https://captcha.example.com")!
)) { result in
    switch result {
    case .success(let token): submitForm(token.token)
    case .failure(let err): print("failed:", err.code)
    }
}
```
