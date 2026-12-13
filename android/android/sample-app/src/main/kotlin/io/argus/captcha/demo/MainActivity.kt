package io.argus.captcha.demo

import android.app.Activity
import android.net.Uri
import android.os.Bundle
import android.widget.Button
import android.widget.LinearLayout
import android.widget.TextView
import io.argus.captcha.ArgusCaptcha
import io.argus.captcha.ArgusConfig

class MainActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val layout = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        val result = TextView(this).apply { text = "Tap Verify to start" }
        val button = Button(this).apply { text = "Verify" }
        layout.addView(result)
        layout.addView(button)
        setContentView(layout)

        // Point this at your Argus service.
        val config = ArgusConfig(
            sitekey = "ark_live_demo",
            endpoint = Uri.parse("http://10.0.2.2:8788"), // emulator -> host
        )
        button.setOnClickListener {
            result.text = "Waiting for verification…"
            ArgusCaptcha.present(this, config) { res ->
                runOnUiThread {
                    result.text = res.fold(
                        onSuccess = { "Token: ${it.token.take(32)}… (risk ${it.risk})" },
                        onFailure = { "Error: ${it.message}" },
                    )
                }
            }
        }
    }
}
