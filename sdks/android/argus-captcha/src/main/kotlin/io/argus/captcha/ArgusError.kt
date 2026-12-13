package io.argus.captcha

/** Error surfaced from the widget (network, challenge failure, etc.). */
data class ArgusError(val code: String, val message: String)
