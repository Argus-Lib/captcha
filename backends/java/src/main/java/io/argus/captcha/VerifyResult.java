package io.argus.captcha;

import java.util.Map;

/** Result of token verification. */
public record VerifyResult(boolean valid, String code, Map<String, Object> claims) {
    public static VerifyResult ok(Map<String, Object> claims) {
        return new VerifyResult(true, null, claims);
    }
    public static VerifyResult fail(String code) {
        return new VerifyResult(false, code, null);
    }
}
