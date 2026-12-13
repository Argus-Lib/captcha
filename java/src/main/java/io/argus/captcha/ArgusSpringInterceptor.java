package io.argus.captcha;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.lang.NonNull;
import org.springframework.web.servlet.HandlerInterceptor;

/**
 * Spring MVC interceptor that guards configured routes with a header token.
 *
 * <pre>{@code
 * @Configuration
 * public class WebConfig implements WebMvcConfigurer {
 *   @Override public void addInterceptors(InterceptorRegistry registry) {
 *     registry.addInterceptor(new ArgusSpringInterceptor(guard))
 *             .addPathPatterns("/api/**");
 *   }
 * }
 * }</pre>
 *
 * On success the claims are available via
 * {@code (ArgusGuard.GuardClaims) request.getAttribute(ArgusSpringInterceptor.CLAIMS_ATTR)}.
 */
public class ArgusSpringInterceptor implements HandlerInterceptor {
    public static final String CLAIMS_ATTR = "argus.claims";

    private final ArgusGuard guard;

    public ArgusSpringInterceptor(@NonNull ArgusGuard guard) {
        this.guard = guard;
    }

    @Override
    public boolean preHandle(@NonNull HttpServletRequest request,
                             @NonNull HttpServletResponse response,
                             @NonNull Object handler) throws Exception {
        String path = request.getRequestURI();
        if (!guard.applies(request.getMethod(), path)) {
            return true;
        }
        String token = request.getHeader(guard.header());
        if (token == null || token.isEmpty()) {
            return deny(response, "TOKEN_MISSING");
        }
        try {
            ArgusGuard.GuardClaims claims = guard.verify(token);
            request.setAttribute(CLAIMS_ATTR, claims);
            return true;
        } catch (ArgusGuard.GuardException e) {
            return deny(response, e.code);
        }
    }

    private boolean deny(HttpServletResponse response, String code) throws Exception {
        response.setStatus(HttpServletResponse.SC_FORBIDDEN);
        response.setContentType("application/json");
        response.getWriter().write("{\"ok\":false,\"error\":\"captcha_required\",\"code\":\"" + code + "\"}");
        return false;
    }
}
