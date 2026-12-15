package argus

import (
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestMatchRoute(t *testing.T) {
	cases := []struct {
		pat, m, p string
		want      bool
	}{
		{"POST /api/*", "POST", "/api/submit", true},
		{"POST /api/*", "GET", "/api/submit", false},
		{"/login", "POST", "/login", true},
		{"/login", "POST", "/login/x", false},
		{"*", "GET", "/anything", true},
	}
	for _, c := range cases {
		if got := MatchRoute(c.pat, c.m, c.p); got != c.want {
			t.Errorf("MatchRoute(%q,%q,%q)=%v want %v", c.pat, c.m, c.p, got, c.want)
		}
	}
}

func TestGuardApplies(t *testing.T) {
	g := NewGuard(GuardConfig{Sitekey: "k", Secret: "s", Routes: []string{"POST /api/*"}, Skip: []string{"/health*"}})
	if !g.Applies("POST", "/api/submit") {
		t.Error("should guard POST /api/submit")
	}
	if g.Applies("GET", "/healthz") {
		t.Error("should skip /healthz")
	}
	if g.Applies("GET", "/other") {
		t.Error("should not guard /other")
	}
}

func TestGuardMiddlewareHeader(t *testing.T) {
	// signed: no token -> 403
	g := NewGuard(GuardConfig{Sitekey: "k", Secret: "s", Routes: []string{"POST /api/*"}})
	called := false
	h := g.Handler(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { called = true }))
	req := httptest.NewRequest("POST", "/api/submit", nil)
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if called || rec.Code != 403 {
		t.Errorf("missing token should 403; got code=%d called=%v", rec.Code, called)
	}
	// non-guarded route passes
	called = false
	req2 := httptest.NewRequest("GET", "/other", nil)
	h.ServeHTTP(httptest.NewRecorder(), req2)
	if !called {
		t.Error("non-guarded route should pass through")
	}
}
