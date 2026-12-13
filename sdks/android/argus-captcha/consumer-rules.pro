# Argus bridge methods are invoked from JS — keep them.
-keepclassmembers class io.argus.captcha.ArgusWebBridge {
    @android.webkit.JavascriptInterface <methods>;
}
