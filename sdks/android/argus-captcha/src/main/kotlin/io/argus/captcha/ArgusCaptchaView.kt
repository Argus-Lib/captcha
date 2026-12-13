package io.argus.captcha

import android.annotation.SuppressLint
import android.content.Context
import android.net.Uri
import android.util.AttributeSet
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout

/**
 * A self-contained WebView that hosts the Argus widget. Drop it into any layout,
 * call [load], and receive the token via [onToken] / [onError].
 *
 * The WebView is locked to the Argus service origin; navigation elsewhere is
 * blocked. It cannot read app data (file access disabled, no JS bridges other
 * than the minimal result/error bridge).
 */
class ArgusCaptchaView @JvmOverloads constructor(
    context: Context,
    attrs: AttributeSet? = null,
) : FrameLayout(context, attrs) {

    var onToken: ((token: String, expiresAt: Long, challenge: String, risk: Int) -> Unit)? = null
    var onError: ((ArgusError) -> Unit)? = null

    private val webView = WebView(context).apply {
        settings.javaScriptEnabled = true
        settings.domStorageEnabled = false
        settings.allowFileAccess = false
        settings.allowContentAccess = false
        settings.javaScriptCanOpenWindowsAutomatically = false
        settings.mediaPlaybackRequiresUserGesture = true
        addJavascriptInterface(
            ArgusWebBridge(
                onToken = { t, e, c, r -> post { onToken?.invoke(t, e, c, r) } },
                onError = { err -> post { onError?.invoke(err) } },
            ),
            "ArgusBridge",
        )
        webViewClient = OriginLockedClient(null)
    }

    private lateinit var config: ArgusConfig

    init {
        addView(webView)
    }

    @SuppressLint("SetJavaScriptEnabled")
    fun load(config: ArgusConfig) {
        this.config = config
        (webView.webViewClient as OriginLockedClient).origin = config.origin()
        webView.loadUrl(config.widgetUrl())
    }

    fun destroy() {
        webView.removeJavascriptInterface("ArgusBridge")
        webView.destroy()
    }

    /** Only allow navigation within the Argus service origin. */
    private class OriginLockedClient(var origin: String?) : WebViewClient() {
        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
            val target = request.url
            return origin == null || "${target.scheme}://${target.authority}" != origin
        }

        override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest) = null
    }
}
