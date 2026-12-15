package io.argus.captcha

import android.webkit.JavascriptInterface
import org.json.JSONObject

/**
 * JS bridge. The widget page posts JSON to `ArgusBridge.onResult(json)` /
 * `ArgusBridge.onError(json)` when running in `?embed=webview&bridge=android`.
 */
internal class ArgusWebBridge(
    private val onToken: (String, Long, String, Int) -> Unit,
    private val onError: (ArgusError) -> Unit,
) {
    @JavascriptInterface
    fun onResult(json: String) {
        val obj = JSONObject(json)
        onToken(
            obj.getString("token"),
            obj.optLong("expiresAt"),
            obj.optString("challenge"),
            obj.optInt("risk"),
        )
    }

    @JavascriptInterface
    fun onError(json: String) {
        val obj = JSONObject(json)
        onError(ArgusError(obj.optString("code"), obj.optString("message")))
    }
}
