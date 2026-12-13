// Spring MVC — zero-intrusion header guard.
// Register once; only the listed paths are protected. Handlers have no captcha code.
//
//   ArgusGuard guard = ArgusGuard.builder()
//       .sitekey("ark_live_acme")
//       .secret(System.getenv("ARGUS_SITE_SECRET"))   // or .verifyUrl(...) for opaque
//       .routes(java.util.List.of("POST /api/submit"))
//       .skip(java.util.List.of("/health*"))
//       .maxRisk(80)
//       .build();
//
//   @Configuration
//   class WebConfig implements WebMvcConfigurer {
//     public void addInterceptors(InterceptorRegistry registry) {
//       registry.addInterceptor(new ArgusSpringInterceptor(guard)).addPathPatterns("/api/**");
//     }
//   }
//
//   @PostMapping("/api/submit")
//   String submit(HttpServletRequest req) {
//     ArgusGuard.GuardClaims c =
//       (ArgusGuard.GuardClaims) req.getAttribute(ArgusSpringInterceptor.CLAIMS_ATTR);
//     return "ok risk=" + c.risk;
//   }
