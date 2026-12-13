package io.argus.captcha

import android.app.Activity
import android.view.ViewGroup
import android.widget.FrameLayout

/**
 * Convenience facade: present the widget over an Activity's content and receive
 * the token on completion.
 *
 * ```kotlin
 * ArgusCaptcha.present(activity, config) { result ->
 *     result.onSuccess { token -> submitForm(token.token) }
 *           .onFailure { err -> showError(err) }
 * }
 * ```
 */
object ArgusCaptcha {
    data class Token(val token: String, val expiresAt: Long, val challenge: String, val risk: Int)

    fun present(
        activity: Activity,
        config: ArgusConfig,
        onComplete: (Result<Token>) -> Unit,
    ): ArgusCaptchaView {
        val root = FrameLayout(activity)
        val view = ArgusCaptchaView(activity)
        root.addView(
            view,
            FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT,
            ),
        )
        activity.addContentView(
            root,
            ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT,
            ),
        )
        view.onToken = { t, e, c, r ->
            (root.parent as? ViewGroup)?.removeView(root)
            view.destroy()
            onComplete(Result.success(Token(t, e, c, r)))
        }
        view.onError = { err ->
            (root.parent as? ViewGroup)?.removeView(root)
            view.destroy()
            onComplete(Result.failure(Exception("${err.code}: ${err.message}")))
        }
        view.load(config)
        return view
    }
}
