// Package argus verifies Argus CAPTCHA tokens offline using only the site
// secret. Mirrors spec/token.md. Zero dependencies (stdlib only).
package argus

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"strings"
	"time"
)

// VerifyOptions controls verification.
type VerifyOptions struct {
	Now          int64            // unix seconds; 0 => time.Now()
	SkewSec      int64            // default 60
	Sitekey      string           // if set, sk must match
	Cdata        string           // if set, cd must equal b64url(sha256(cdata))
	ClientID     string           // if set with ClientBindKey, cb checked
	ClientBindKey []byte          // client-bind key (32 bytes)
	Keys         map[string]string // kid -> secret (overrides Secret)
	ReplayStore  func(jti string, ttl int64) bool
}

// Claims are the verified token claims.
type Claims struct {
	V    int    `json:"v"`
	Iss  string `json:"iss"`
	Kid  string `json:"kid"`
	Sk   string `json:"sk"`
	Ch   string `json:"ch"`
	Mode string `json:"mode"`
	Iat  int64  `json:"iat"`
	Exp  int64  `json:"exp"`
	Jti  string `json:"jti"`
	Cd   string `json:"cd,omitempty"`
	Cb   string `json:"cb,omitempty"`
	Rs   int    `json:"rs"`
}

var (
	ErrMalformed      = errors.New("TOKEN_MALFORMED")
	ErrBadSignature   = errors.New("TOKEN_BAD_SIGNATURE")
	ErrUnknownKid     = errors.New("TOKEN_UNKNOWN_KID")
	ErrExpired        = errors.New("TOKEN_EXPIRED")
	ErrNotYetValid    = errors.New("TOKEN_NOT_YET_VALID")
	ErrWrongSitekey   = errors.New("TOKEN_WRONG_SITEKEY")
	ErrCdataMismatch  = errors.New("TOKEN_CDATA_MISMATCH")
	ErrClientMismatch = errors.New("TOKEN_CLIENT_MISMATCH")
	ErrReplayed       = errors.New("TOKEN_REPLAYED")
	ErrReplayStore    = errors.New("TOKEN_REPLAY_STORE_ERROR")
)

func b64urlDecode(s string) ([]byte, error) {
	return base64.RawURLEncoding.DecodeString(strings.TrimRight(s, "="))
}

func b64urlEncode(b []byte) string {
	return base64.RawURLEncoding.EncodeToString(b)
}

// Verify checks an Argus token. It returns claims and nil on success, or a
// sentinel error (compare with errors.Is) on failure.
func Verify(token, secret string, opts VerifyOptions) (*Claims, error) {
	parts := strings.Split(token, ".")
	if len(parts) != 4 || parts[0] != "argus" || parts[1] != "v1" {
		return nil, ErrMalformed
	}
	payloadB64, sigB64 := parts[2], parts[3]

	chosen := secret
	if len(opts.Keys) > 0 {
		raw, err := b64urlDecode(payloadB64)
		if err != nil {
			return nil, ErrMalformed
		}
		var peek struct {
			Kid string `json:"kid"`
		}
		if err := json.Unmarshal(raw, &peek); err != nil {
			return nil, ErrMalformed
		}
		sec, ok := opts.Keys[peek.Kid]
		if !ok {
			return nil, ErrUnknownKid
		}
		chosen = sec
	}
	if chosen == "" {
		return nil, ErrMalformed
	}

	mac := hmac.New(sha256.New, []byte(chosen))
	mac.Write([]byte("argus.v1." + payloadB64))
	expected := mac.Sum(nil)
	sig, err := b64urlDecode(sigB64)
	if err != nil {
		return nil, ErrMalformed
	}
	if !hmac.Equal(sig, expected) {
		return nil, ErrBadSignature
	}

	raw, err := b64urlDecode(payloadB64)
	if err != nil {
		return nil, ErrMalformed
	}
	var c Claims
	if err := json.Unmarshal(raw, &c); err != nil {
		return nil, ErrMalformed
	}
	if c.V != 1 || c.Iss != "argus" || c.Sk == "" {
		return nil, ErrMalformed
	}

	skew := opts.SkewSec
	if skew == 0 {
		skew = 60
	}
	now := opts.Now
	if now == 0 {
		now = time.Now().Unix()
	}
	if now > c.Exp+skew {
		return nil, ErrExpired
	}
	if now+skew < c.Iat {
		return nil, ErrNotYetValid
	}
	if opts.Sitekey != "" && c.Sk != opts.Sitekey {
		return nil, ErrWrongSitekey
	}
	if opts.Cdata != "" {
		sum := sha256.Sum256([]byte(opts.Cdata))
		if c.Cd != b64urlEncode(sum[:]) {
			return nil, ErrCdataMismatch
		}
	}
	if opts.ClientID != "" && len(opts.ClientBindKey) > 0 {
		mac := hmac.New(sha256.New, opts.ClientBindKey)
		mac.Write([]byte(opts.ClientID))
		want := b64urlEncode(mac.Sum(nil))
		if len(want) > 16 {
			want = want[:16]
		}
		if c.Cb != want {
			return nil, ErrClientMismatch
		}
	}
	if opts.ReplayStore != nil {
		ttl := c.Exp - now + skew
		if ttl < 1 {
			ttl = 1
		}
		if !opts.ReplayStore(c.Jti, ttl) {
			return nil, ErrReplayed
		}
	}
	return &c, nil
}
