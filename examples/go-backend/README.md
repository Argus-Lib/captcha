# Go business backend — offline token verification

Uses `backends/go` (stdlib only). Verify with the site secret, no network hop.

```go
package main

import (
	"net/http"
	"os"
	argus "github.com/Argus-Lib/argus/backends/go"
)

var siteSecret = os.Getenv("ARGUS_SITE_SECRET")

func signup(w http.ResponseWriter, r *http.Request) {
	token := r.FormValue("argus-token")
	// OFFLINE verify — local HMAC, no call to the Argus service.
	claims, err := argus.Verify(token, siteSecret, argus.VerifyOptions{Sitekey: "ark_live_demo"})
	if err != nil {
		http.Error(w, "captcha: "+err.Error(), http.StatusForbidden)
		return
	}
	if claims.Rs > 80 {
		http.Error(w, "risk too high", http.StatusForbidden)
		return
	}
	w.Write([]byte("ok"))
}
```
