package io.argus.captcha;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.regex.Pattern;

/**
 * Header-token guard for business backends (zero intrusion).
 *
 * <pre>{@code
 * ArgusGuard guard = ArgusGuard.builder()
 *     .sitekey("ark_live_acme")
 *     .secret(System.getenv("ARGUS_SITE_SECRET"))
 *     .routes(List.of("POST /api/submit"))
 *     .maxRisk(80)
 *     .build();
 * // Spring: register an interceptor that calls guard.check(method, path, headerValue)
 * }</pre>
 *
 * The token is read from the configured header (default "X-Argus-Token"). Signed
 * tokens verify offline with the secret; opaque ("opt_…") tokens verify by POSTing
 * to {@code verifyUrl/v1/siteverify} (single-use).
 */
public final class ArgusGuard {
    public static final String DEFAULT_HEADER = "X-Argus-Token";

    private final String sitekey;
    private final String secret;
    private final String verifyUrl;
    private final String header;
    private final List<String> routes;
    private final List<String> skip;
    private final int maxRisk;
    private final HttpClient http;

    private ArgusGuard(Builder b) {
        this.sitekey = b.sitekey;
        this.secret = b.secret;
        this.verifyUrl = b.verifyUrl;
        this.header = b.header == null ? DEFAULT_HEADER : b.header;
        this.routes = b.routes;
        this.skip = b.skip;
        this.maxRisk = b.maxRisk;
        this.http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(3)).build();
    }

    public static Builder builder() {
        return new Builder();
    }

    /** Header name the token is read from. */
    public String header() {
        return header;
    }

    /** Does this request need guarding? (route + skip matching) */
    public boolean applies(String method, String path) {
        for (String s : skip) {
            if (matchRoute(s, method, path)) return false;
        }
        if (routes.isEmpty()) return true;
        for (String r : routes) {
            if (matchRoute(r, method, path)) return true;
        }
        return false;
    }

    /** Verify a bare token; returns claims or throws. */
    public GuardClaims verify(String token) {
        if (token.startsWith("opt_") || (verifyUrl != null && (secret == null || secret.isEmpty()))) {
            return verifyOpaque(token);
        }
        VerifyResult r = ArgusVerifier.verify(token, secret, new VerifyOptions(null, null, sitekey, null, null, null, null));
        if (!r.valid()) throw new GuardException(r.code());
        Map<String, Object> c = r.claims();
        int risk = ((Number) c.get("rs")).intValue();
        if (maxRisk > 0 && risk > maxRisk) throw new GuardException("RISK_TOO_HIGH");
        return new GuardClaims(
                (String) c.get("ch"),
                risk,
                ((Number) c.get("iat")).longValue(),
                ((Number) c.get("exp")).longValue(),
                (String) c.get("jti"));
    }

    private GuardClaims verifyOpaque(String token) {
        try {
            Map<String, String> body = new HashMap<>();
            body.put("secret", secret == null ? "" : secret);
            body.put("response", token);
            body.put("sitekey", sitekey);
            String json = toJson(body);
            HttpRequest req = HttpRequest.newBuilder()
                    .uri(URI.create(verifyUrl.replaceAll("/+$", "") + "/v1/siteverify"))
                    .timeout(Duration.ofSeconds(5))
                    .header("content-type", "application/json")
                    .POST(HttpRequest.BodyPublishers.ofString(json))
                    .build();
            HttpResponse<String> res = http.send(req, HttpResponse.BodyHandlers.ofString());
            // Minimal JSON field extraction (no external deps).
            boolean success = jsonBoolean(res.body(), "success");
            if (!success) throw new GuardException(jsonStringArray(res.body(), "codes"));
            int risk = (int) jsonNumber(res.body(), "risk");
            if (maxRisk > 0 && risk > maxRisk) throw new GuardException("RISK_TOO_HIGH");
            return new GuardClaims(
                    jsonString(res.body(), "challenge"),
                    risk,
                    jsonNumber(res.body(), "issuedAt"),
                    jsonNumber(res.body(), "expiresAt"),
                    null);
        } catch (GuardException e) {
            throw e;
        } catch (Exception e) {
            throw new GuardException("VERIFY_ERROR");
        }
    }

    /** Match "METHOD /path", "/path", or "*" patterns (single `*` wildcard). */
    public static boolean matchRoute(String pattern, String method, String path) {
        String[] parts = pattern.trim().split("\\s+");
        String m = "*";
        String p = pattern.trim();
        if (parts.length == 2) {
            m = parts[0].toUpperCase();
            p = parts[1];
        }
        if (!m.equals("*") && !m.equalsIgnoreCase(method)) return false;
        if (p.equals("*") || p.equals("/*")) return true;
        StringBuilder re = new StringBuilder("^");
        for (int i = 0; i < p.length(); i++) {
            char ch = p.charAt(i);
            if (ch == '*') re.append(".*");
            else if ("\\.[]{}()+-^$|?".indexOf(ch) >= 0) re.append('\\').append(ch);
            else re.append(ch);
        }
        if (!p.endsWith("*")) re.append('$');
        return Pattern.compile(re.toString()).matcher(path).matches();
    }

    // ---- tiny JSON helpers (avoid a JSON dependency) ----
    private static String toJson(Map<String, String> m) {
        StringBuilder sb = new StringBuilder("{");
        boolean first = true;
        for (Map.Entry<String, String> e : m.entrySet()) {
            if (!first) sb.append(',');
            first = false;
            sb.append('"').append(esc(e.getKey())).append("\":\"").append(esc(e.getValue())).append('"');
        }
        return sb.append('}').toString();
    }
    private static String esc(String s) {
        return s.replace("\\", "\\\\").replace("\"", "\\\"");
    }
    private static boolean jsonBoolean(String j, String key) {
        return j.matches("(?s).*\"".concat(key).concat("\"\\s*:\\s*true.*"));
    }
    private static long jsonNumber(String j, String key) {
        java.util.regex.Matcher m = java.util.regex.Pattern
                .compile("\"" + key + "\"\\s*:\\s*(-?\\d+)").matcher(j);
        return m.find() ? Long.parseLong(m.group(1)) : 0L;
    }
    private static String jsonString(String j, String key) {
        java.util.regex.Matcher m = java.util.regex.Pattern
                .compile("\"" + key + "\"\\s*:\\s*\"([^\"]*)\"").matcher(j);
        return m.find() ? m.group(1) : null;
    }
    private static String jsonStringArray(String j, String key) {
        java.util.regex.Matcher m = java.util.regex.Pattern
                .compile("\"" + key + "\"\\s*:\\s*\\[([^\\]]*)\\]").matcher(j);
        if (!m.find()) return "TOKEN_INVALID";
        return m.group(1).replaceAll("[\\[\\]\"\\s]", "");
    }

    public static final class GuardClaims {
        public final String challenge;
        public final int risk;
        public final long issuedAt;
        public final long expiresAt;
        public final String jti;

        public GuardClaims(String challenge, int risk, long issuedAt, long expiresAt, String jti) {
            this.challenge = challenge;
            this.risk = risk;
            this.issuedAt = issuedAt;
            this.expiresAt = expiresAt;
            this.jti = jti;
        }
    }

    public static final class GuardException extends RuntimeException {
        public final String code;
        public GuardException(String code) {
            super(code);
            this.code = code;
        }
    }

    public static final class Builder {
        private String sitekey;
        private String secret;
        private String verifyUrl;
        private String header;
        private List<String> routes = List.of();
        private List<String> skip = List.of();
        private int maxRisk = 0;

        public Builder sitekey(String v) { this.sitekey = v; return this; }
        public Builder secret(String v) { this.secret = v; return this; }
        public Builder verifyUrl(String v) { this.verifyUrl = v; return this; }
        public Builder header(String v) { this.header = v; return this; }
        public Builder routes(List<String> v) { this.routes = v == null ? List.of() : v; return this; }
        public Builder skip(List<String> v) { this.skip = v == null ? List.of() : v; return this; }
        public Builder maxRisk(int v) { this.maxRisk = v; return this; }

        public ArgusGuard build() {
            return new ArgusGuard(this);
        }
    }
}
