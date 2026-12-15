// Package argus also provides a header-token middleware ("guard").
//
//   guard := argus.NewGuard(argus.GuardConfig{
//       Sitekey: "ark_live_acme",
//       Secret:  os.Getenv("ARGUS_SITE_SECRET"),
//       Routes:  []string{"POST /api/submit"},   // guard only these
//       Skip:    []string{"/health*"},
//   })
//   mux.Handle("/api/submit", guard.Handler(submitHandler))
//
// The token is read from the configured header (default "X-Argus-Token"). Signed
// tokens are verified offline; opaque ("opt_…") tokens are verified by POSTing to
// VerifyURL/v1/siteverify (one-time). On success claims are put in the request
// context under ClaimsContextKey.
package argus

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"regexp"
	"strings"
)

// ClaimsContextKey is the context key for the verified GuardClaims.
type claimsCtxKey struct{}

var ClaimsContextKey = claimsCtxKey{}

// GuardClaims is the verified result exposed to handlers.
type GuardClaims struct {
	Challenge string `json:"challenge"`
	Risk      int    `json:"risk"`
	IssuedAt  int64  `json:"issuedAt"`
	ExpiresAt int64  `json:"expiresAt"`
	JTI       string `json:"jti,omitempty"`
}

// GuardConfig configures a Guard.
type GuardConfig struct {
	Sitekey   string
	Secret    string   // for signed tokens (offline)
	VerifyURL string   // for opaque tokens (online)
	Header    string   // default "X-Argus-Token"
	Routes    []string // e.g. ["POST /api/submit", "/api/*"]; empty = guard all
	Skip      []string
	MaxRisk   int // 0 = disabled; reject risk > MaxRisk
}

// Guard verifies the captcha token in a header.
type Guard struct {
	cfg    GuardConfig
	header string
}

func NewGuard(cfg GuardConfig) *Guard {
	h := cfg.Header
	if h == "" {
		h = "X-Argus-Token"
	}
	return &Guard{cfg: cfg, header: h}
}

// MatchRoute reports whether pattern (e.g. "POST /api/*" or "/login") matches.
func MatchRoute(pattern, method, path string) bool {
	parts := strings.Fields(pattern)
	m, p := "*", pattern
	if len(parts) == 2 {
		m, p = strings.ToUpper(parts[0]), parts[1]
	}
	if m != "*" && m != strings.ToUpper(method) {
		return false
	}
	if p == "*" || p == "/*" {
		return true
	}
	re := "^" + regexp.QuoteMeta(p) + "$"
	re = strings.ReplaceAll(re, `\*`, ".*")
	ok, _ := regexp.MatchString(re, path)
	return ok
}

// Applies reports whether a request should be guarded.
func (g *Guard) Applies(method, path string) bool {
	for _, s := range g.cfg.Skip {
		if MatchRoute(s, method, path) {
			return false
		}
	}
	if len(g.cfg.Routes) == 0 {
		return true
	}
	for _, r := range g.cfg.Routes {
		if MatchRoute(r, method, path) {
			return true
		}
	}
	return false
}

// Verify checks a bare token string and returns claims.
func (g *Guard) Verify(token string) (*GuardClaims, error) {
	if strings.HasPrefix(token, "opt_") || g.cfg.VerifyURL != "" && g.cfg.Secret == "" {
		return g.verifyOpaque(token)
	}
	opts := VerifyOptions{Sitekey: g.cfg.Sitekey}
	c, err := Verify(token, g.cfg.Secret, opts)
	if err != nil {
		return nil, err
	}
	if g.cfg.MaxRisk > 0 && c.Rs > g.cfg.MaxRisk {
		return nil, errors.New("RISK_TOO_HIGH")
	}
	return &GuardClaims{Challenge: c.Ch, Risk: c.Rs, IssuedAt: c.Iat, ExpiresAt: c.Exp, JTI: c.Jti}, nil
}

func (g *Guard) verifyOpaque(token string) (*GuardClaims, error) {
	body, _ := json.Marshal(map[string]string{"secret": g.cfg.Secret, "response": token, "sitekey": g.cfg.Sitekey})
	resp, err := http.Post(strings.TrimRight(g.cfg.VerifyURL, "/")+"/v1/siteverify", "application/json", bytes.NewReader(body))
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	var j struct {
		Success   bool     `json:"success"`
		Codes     []string `json:"codes"`
		Challenge string   `json:"challenge"`
		Risk      int      `json:"risk"`
		IssuedAt  int64    `json:"issuedAt"`
		ExpiresAt int64    `json:"expiresAt"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&j); err != nil {
		return nil, err
	}
	if !j.Success {
		return nil, errors.New(strings.Join(j.Codes, ","))
	}
	if g.cfg.MaxRisk > 0 && j.Risk > g.cfg.MaxRisk {
		return nil, errors.New("RISK_TOO_HIGH")
	}
	return &GuardClaims{Challenge: j.Challenge, Risk: j.Risk, IssuedAt: j.IssuedAt, ExpiresAt: j.ExpiresAt}, nil
}

// Handler wraps next with token verification for guarded routes.
func (g *Guard) Handler(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !g.Applies(r.Method, r.URL.Path) {
			next.ServeHTTP(w, r)
			return
		}
		token := r.Header.Get(g.header)
		if token == "" {
			writeErr(w, "TOKEN_MISSING")
			return
		}
		claims, err := g.Verify(token)
		if err != nil {
			writeErr(w, err.Error())
			return
		}
		ctx := context.WithValue(r.Context(), ClaimsContextKey, claims)
		next.ServeHTTP(w, r.WithContext(ctx))
	})
}

// Middleware is the func(http.Handler) http.Handler form.
func (g *Guard) Middleware(next http.Handler) http.Handler { return g.Handler(next) }

func writeErr(w http.ResponseWriter, code string) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusForbidden)
	_ = json.NewEncoder(w).Encode(map[string]any{"ok": false, "error": "captcha_required", "code": code})
}
