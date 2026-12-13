package io.argus.captcha;

import java.util.Map;

/** Options for {@link ArgusVerifier#verify}. */
public record VerifyOptions(
        Long nowEpochSec,
        Long skewSec,
        String sitekey,
        String cdata,
        String clientId,
        byte[] clientBindKey,
        Map<String, String> keys
) {
    public static final VerifyOptions DEFAULTS = new VerifyOptions(null, null, null, null, null, null, null);
}
