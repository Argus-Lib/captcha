# Android integration

The Android SDK is a thin **WebView shell** around the same widget the web SDK
uses — one implementation, native bridge delivery.

## Add the dependency

```kotlin
// settings.gradle.kts
include(":argus-captcha")   // from sdks/android, or publish to your Maven repo
```

## Present the widget

```kotlin
import io.argus.captcha.ArgusCaptcha
import io.argus.captcha.ArgusConfig

val config = ArgusConfig(
    sitekey = "ark_live_acme",
    endpoint = android.net.Uri.parse("https://captcha.example.com"),
    cdata = "login:session-42",
)
ArgusCaptcha.present(activity, config) { result ->
    result.onSuccess { tok ->
        // tok.token, tok.expiresAt, tok.challenge, tok.risk — send tok.token to your backend
    }.onFailure { err ->
        // err.code / err.message
    }
}
```

## Or embed the view in a layout

```kotlin
val view = ArgusCaptchaView(context)
view.onToken = { token, exp, ch, risk -> /* ... */ }
view.onError = { err -> /* ... */ }
view.load(config)
container.addView(view)
```

## Security

- The WebView is **origin-locked** to `endpoint` — navigation elsewhere is blocked.
- `allowFileAccess = false`, no content access, no popups.
- Only the minimal `ArgusBridge` (result/error) is exposed to JS; it carries no secrets.
- The widget runs `?embed=webview&bridge=android` and posts results to `ArgusBridge.onResult`.

## Requirements

- `minSdk 24`, `targetSdk 34`, Kotlin 1.9, AGP 8.5, JDK 17.
- Build with Android SDK + Gradle (not exercised in this repo's CI by default).
