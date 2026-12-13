package io.argus.captcha

import android.net.Uri

/**
 * Configuration for the Argus widget.
 *
 * @property sitekey public site key (ark_live_* / ark_test_*)
 * @property endpoint Argus service base URL, e.g. https://captcha.example.com
 * @property cdata optional data bound to the token (e.g. session/form id)
 * @property challenge auto | pow | slider | image | behavior
 * @property theme light | dark | auto
 */
data class ArgusConfig(
    val sitekey: String,
    val endpoint: Uri,
    val cdata: String? = null,
    val challenge: String = "auto",
    val theme: String = "auto",
    val language: String = "en",
) {
    internal fun widgetUrl(): String {
        val builder = Uri.parse("${origin()}/v1/widget/widget.html").buildUpon()
            .appendQueryParameter("sitekey", sitekey)
            .appendQueryParameter("endpoint", origin())
            .appendQueryParameter("embed", "webview")
            .appendQueryParameter("bridge", "android")
            .appendQueryParameter("challenge", challenge)
            .appendQueryParameter("theme", theme)
            .appendQueryParameter("lang", language)
        if (cdata != null) builder.appendQueryParameter("cdata", cdata)
        return builder.build().toString()
    }

    internal fun origin(): String = "${endpoint.scheme}://${endpoint.authority}"
}
