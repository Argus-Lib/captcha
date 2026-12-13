package io.argus.captcha;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Base64;
import java.util.HashMap;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import java.util.Map;

/**
 * Argus CAPTCHA offline token verifier. Mirrors spec/token.md.
 * Only dependency beyond the JDK is Jackson (JSON).
 */
public final class ArgusVerifier {
    private static final ObjectMapper MAPPER = new ObjectMapper();
    private static final Base64.Decoder B64 = Base64.getUrlDecoder();
    private static final Base64.Encoder B64E = Base64.getUrlEncoder().withoutPadding();

    private ArgusVerifier() {}

    public static VerifyResult verify(String token, String secret, VerifyOptions opts) {
        if (opts == null) opts = VerifyOptions.DEFAULTS;

        String[] parts = token.split("\\.");
        if (parts.length != 4 || !"argus".equals(parts[0]) || !"v1".equals(parts[1])) {
            return VerifyResult.fail("TOKEN_MALFORMED");
        }
        String payloadB64 = parts[2];
        String sigB64 = parts[3];

        String chosen = secret;
        if (opts.keys() != null && !opts.keys().isEmpty()) {
            try {
                Map<?, ?> peek = MAPPER.readValue(B64.decode(payloadB64), Map.class);
                Object kid = peek.get("kid");
                if (!(kid instanceof String) || !opts.keys().containsKey(kid)) {
                    return VerifyResult.fail("TOKEN_UNKNOWN_KID");
                }
                chosen = opts.keys().get(kid);
            } catch (Exception e) {
                return VerifyResult.fail("TOKEN_MALFORMED");
            }
        }
        if (chosen == null || chosen.isEmpty()) return VerifyResult.fail("TOKEN_MALFORMED");

        byte[] expected = hmacSha256(chosen, "argus.v1." + payloadB64);
        byte[] sig;
        try {
            sig = B64.decode(padBase64(sigB64));
        } catch (IllegalArgumentException e) {
            return VerifyResult.fail("TOKEN_MALFORMED");
        }
        if (!MessageDigest.isEqual(sig, expected)) {
            return VerifyResult.fail("TOKEN_BAD_SIGNATURE");
        }

        Map<String, Object> claims;
        try {
            claims = MAPPER.readValue(B64.decode(padBase64(payloadB64)), HashMap.class);
        } catch (Exception e) {
            return VerifyResult.fail("TOKEN_MALFORMED");
        }

        if (!Integer.valueOf(1).equals(claims.get("v"))
                || !"argus".equals(claims.get("iss"))
                || !(claims.get("sk") instanceof String)
                || !(claims.get("iat") instanceof Integer)
                || !(claims.get("exp") instanceof Integer)
                || !(claims.get("rs") instanceof Integer)) {
            return VerifyResult.fail("TOKEN_MALFORMED");
        }

        long skew = opts.skewSec() != null ? opts.skewSec() : 60L;
        long now = opts.nowEpochSec() != null ? opts.nowEpochSec() : System.currentTimeMillis() / 1000L;
        long exp = ((Number) claims.get("exp")).longValue();
        long iat = ((Number) claims.get("iat")).longValue();
        if (now > exp + skew) return VerifyResult.fail("TOKEN_EXPIRED");
        if (now + skew < iat) return VerifyResult.fail("TOKEN_NOT_YET_VALID");

        if (opts.sitekey() != null && !opts.sitekey().equals(claims.get("sk"))) {
            return VerifyResult.fail("TOKEN_WRONG_SITEKEY");
        }

        if (opts.cdata() != null) {
            String expectedCd = B64E.encodeToString(sha256(opts.cdata()));
            if (!expectedCd.equals(claims.get("cd"))) {
                return VerifyResult.fail("TOKEN_CDATA_MISMATCH");
            }
        }

        if (opts.clientId() != null && opts.clientBindKey() != null) {
            String full = B64E.encodeToString(hmacSha256(opts.clientBindKey(), opts.clientId()));
            String want = full.length() > 16 ? full.substring(0, 16) : full;
            if (!want.equals(claims.get("cb"))) {
                return VerifyResult.fail("TOKEN_CLIENT_MISMATCH");
            }
        }

        return VerifyResult.ok(claims);
    }

    private static byte[] hmacSha256(String key, String data) {
        return hmacSha256(key.getBytes(StandardCharsets.UTF_8), data);
    }

    private static byte[] hmacSha256(byte[] key, String data) {
        try {
            Mac mac = Mac.getInstance("HmacSHA256");
            mac.init(new SecretKeySpec(key, "HmacSHA256"));
            return mac.doFinal(data.getBytes(StandardCharsets.UTF_8));
        } catch (Exception e) {
            throw new RuntimeException(e);
        }
    }

    private static byte[] sha256(String s) {
        try {
            return MessageDigest.getInstance("SHA-256").digest(s.getBytes(StandardCharsets.UTF_8));
        } catch (Exception e) {
            throw new RuntimeException(e);
        }
    }

    private static String padBase64(String s) {
        int p = s.length() % 4;
        return p == 0 ? s : s + "=".repeat(4 - p);
    }
}
