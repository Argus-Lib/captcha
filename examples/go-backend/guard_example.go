// Zero-intrusion header guard — only /api/submit is protected; the handler has
// no captcha code. The token is read from X-Argus-Token.
package main

import (
	"encoding/json"
	"net/http"
	"os"

	argus "github.com/Argus-Lib/argus/captcha/go"
)

func main() {
	guard := argus.NewGuard(argus.GuardConfig{
		Sitekey: "ark_live_acme",
		Secret:  os.Getenv("ARGUS_SITE_SECRET"), // signed mode; or set VerifyURL for opaque
		Routes:  []string{"POST /api/submit"},
		Skip:    []string{"/health*"},
		MaxRisk: 80,
	})

	mux := http.NewServeMux()
	mux.Handle("/healthz", http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { w.Write([]byte("ok")) }))
	mux.Handle("/api/submit", guard.Handler(http.HandlerFunc(submit)))
	http.ListenAndServe(":8080", mux)
}

func submit(w http.ResponseWriter, r *http.Request) {
	// Runs only if the token was valid; claims are in r.Context().
	claims, _ := r.Context().Value(argus.ClaimsContextKey).(*argus.GuardClaims)
	w.Header().Set("content-type", "application/json")
	json.NewEncoder(w).Encode(map[string]any{"ok": true, "risk": claims.Risk, "challenge": claims.Challenge})
}
