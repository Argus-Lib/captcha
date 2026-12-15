package argus

import (
	"encoding/json"
	"errors"
	"os"
	"testing"
)

type vectors struct {
	Secret  string `json:"secret"`
	Now     int64  `json:"now"`
	Valid   []struct {
		Name   string            `json:"name"`
		Token  string            `json:"token"`
		Claims map[string]any    `json:"claims"`
		Opts   map[string]any    `json:"opts"`
	} `json:"valid"`
	Invalid []struct {
		Name  string         `json:"name"`
		Token string         `json:"token"`
		Code  string         `json:"code"`
		Opts  map[string]any `json:"opts"`
	} `json:"invalid"`
}

func load(t *testing.T) vectors {
	b, err := os.ReadFile("../../spec/vectors/token-v1.json")
	if err != nil {
		t.Fatalf("read vectors: %v", err)
	}
	var v vectors
	if err := json.Unmarshal(b, &v); err != nil {
		t.Fatalf("parse: %v", err)
	}
	return v
}

func optsFrom(o map[string]any, now int64) VerifyOptions {
	opts := VerifyOptions{Now: now}
	if o == nil {
		return opts
	}
	if s, ok := o["sitekey"].(string); ok {
		opts.Sitekey = s
	}
	if s, ok := o["cdata"].(string); ok {
		opts.Cdata = s
	}
	if km, ok := o["keys"].(map[string]any); ok {
		keys := map[string]string{}
		for k, v := range km {
			keys[k] = v.(string)
		}
		opts.Keys = keys
	}
	return opts
}

func TestVectors(t *testing.T) {
	v := load(t)
	for _, tc := range v.Valid {
		c, err := Verify(tc.Token, v.Secret, optsFrom(tc.Opts, v.Now))
		if err != nil {
			t.Errorf("valid %s: %v", tc.Name, err)
			continue
		}
		if ch, _ := tc.Claims["ch"].(string); c.Ch != ch {
			t.Errorf("valid %s: ch=%q want %q", tc.Name, c.Ch, ch)
		}
	}
	for _, tc := range v.Invalid {
		_, err := Verify(tc.Token, v.Secret, optsFrom(tc.Opts, v.Now))
		if err == nil {
			t.Errorf("invalid %s: expected error %s, got nil", tc.Name, tc.Code)
			continue
		}
		var target error
		switch tc.Code {
		case "TOKEN_BAD_SIGNATURE": target = ErrBadSignature
		case "TOKEN_EXPIRED": target = ErrExpired
		case "TOKEN_WRONG_SITEKEY": target = ErrWrongSitekey
		case "TOKEN_CDATA_MISMATCH": target = ErrCdataMismatch
		case "TOKEN_UNKNOWN_KID": target = ErrUnknownKid
		case "TOKEN_MALFORMED": target = ErrMalformed
		case "TOKEN_CLIENT_MISMATCH": target = ErrClientMismatch
		}
		if target != nil && !errors.Is(err, target) {
			t.Errorf("invalid %s: got %v want %s", tc.Name, err, tc.Code)
		}
	}
}
