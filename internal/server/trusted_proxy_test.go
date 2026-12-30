// Copyright 2026 soulteary. Licensed under the Apache License, Version 2.0.

package server

import (
	"crypto/tls"
	"net/http"
	"net/http/httptest"
	"net/netip"
	"testing"
)

func mustTrustedProxies(t *testing.T, raw string) []netip.Prefix {
	t.Helper()
	prefixes, err := ParseTrustedProxies(raw)
	if err != nil {
		t.Fatal(err)
	}
	return prefixes
}

func TestParseTrustedProxies(t *testing.T) {
	valid := []struct {
		raw  string
		want []string
	}{
		{"127.0.0.1", []string{"127.0.0.1/32"}},
		{"10.0.0.0/8", []string{"10.0.0.0/8"}},
		{"::1", []string{"::1/128"}},
		{"2001:db8::/32", []string{"2001:db8::/32"}},
		{"127.0.0.1,10.0.0.0/8,::1,2001:db8::/32", []string{"127.0.0.1/32", "10.0.0.0/8", "::1/128", "2001:db8::/32"}},
		{"::ffff:127.0.0.1", []string{"127.0.0.1/32"}},
	}
	for _, tc := range valid {
		got, err := ParseTrustedProxies(tc.raw)
		if err != nil {
			t.Fatalf("valid trusted proxies %q rejected: %v", tc.raw, err)
		}
		if len(got) != len(tc.want) {
			t.Fatalf("trusted proxies %q = %v, want %v", tc.raw, got, tc.want)
		}
		for i := range got {
			if got[i].String() != tc.want[i] {
				t.Fatalf("trusted proxies %q = %v, want %v", tc.raw, got, tc.want)
			}
		}
	}
	if got, err := ParseTrustedProxies(""); err != nil || len(got) != 0 {
		t.Fatalf("empty trusted proxy setting = %v, %v", got, err)
	}
	for _, raw := range []string{
		",", "127.0.0.1,", ",127.0.0.1", "127.0.0.1,,10.0.0.0/8",
		"localhost", "not-an-ip", "127.0.0.1/33", "2001:db8::/129",
		"10.0.0.1/", " 127.0.0.1", "127.0.0.1 ", "fe80::1%eth0",
	} {
		if _, err := ParseTrustedProxies(raw); err == nil {
			t.Fatalf("invalid trusted proxies %q accepted", raw)
		}
	}
}

func TestTrustedProxyRequestValidation(t *testing.T) {
	s := newTestServer(t, &fakeBackend{}, false, func(c *Config) {
		c.TrustedProxies = mustTrustedProxies(t, "10.0.0.0/8,::1/128,127.0.0.1/32")
	})
	cases := []struct {
		name       string
		remoteAddr string
		modify     func(*http.Request)
		want       int
	}{
		{"direct TLS accepted", "10.0.0.5:1234", func(r *http.Request) {
			r.TLS = &tls.ConnectionState{}
			r.Header.Del("X-Forwarded-Proto")
		}, http.StatusOK},
		{"trusted peer forwarded https accepted", "10.0.0.5:1234", func(r *http.Request) {}, http.StatusOK},
		{"trusted peer forwarded HTTPS accepted case-insensitively", "10.0.0.5:1234", func(r *http.Request) {
			r.Header.Set("X-Forwarded-Proto", "HTTPS")
		}, http.StatusOK},
		{"trusted peer forwarded http rejected", "10.0.0.5:1234", func(r *http.Request) {
			r.Header.Set("X-Forwarded-Proto", "http")
		}, http.StatusBadRequest},
		{"trusted peer missing forwarded proto rejected", "10.0.0.5:1234", func(r *http.Request) {
			r.Header.Del("X-Forwarded-Proto")
		}, http.StatusBadRequest},
		{"trusted peer duplicate forwarded proto rejected", "10.0.0.5:1234", func(r *http.Request) {
			r.Header.Add("X-Forwarded-Proto", "https")
		}, http.StatusBadRequest},
		{"trusted peer comma forwarded proto rejected", "10.0.0.5:1234", func(r *http.Request) {
			r.Header.Set("X-Forwarded-Proto", "https,https")
		}, http.StatusBadRequest},
		{"untrusted peer forwarded https rejected", "192.0.2.1:1234", func(r *http.Request) {}, http.StatusBadRequest},
		{"trusted peer forwarded host matches", "10.0.0.5:1234", func(r *http.Request) {
			r.Host = "dashboard-pod:9090"
			r.Header.Set("X-Forwarded-Host", "127.0.0.1:19001")
		}, http.StatusOK},
		{"trusted peer forwarded host mismatch rejected", "10.0.0.5:1234", func(r *http.Request) {
			r.Header.Set("X-Forwarded-Host", "evil.example")
		}, http.StatusForbidden},
		{"trusted peer duplicate forwarded host rejected", "10.0.0.5:1234", func(r *http.Request) {
			r.Header.Add("X-Forwarded-Host", "127.0.0.1:19001")
			r.Header.Add("X-Forwarded-Host", "127.0.0.1:19001")
		}, http.StatusForbidden},
		{"trusted peer comma forwarded host rejected", "10.0.0.5:1234", func(r *http.Request) {
			r.Header.Set("X-Forwarded-Host", "127.0.0.1:19001,evil.example")
		}, http.StatusForbidden},
		{"trusted peer internal host without forwarded host rejected", "10.0.0.5:1234", func(r *http.Request) {
			r.Host = "dashboard-pod:9090"
		}, http.StatusForbidden},
		{"direct TLS trusted peer forwarded host mismatch rejected", "10.0.0.5:1234", func(r *http.Request) {
			r.TLS = &tls.ConnectionState{}
			r.Header.Set("X-Forwarded-Host", "evil.example")
		}, http.StatusForbidden},
		{"untrusted peer forwarded host cannot override host", "192.0.2.1:1234", func(r *http.Request) {
			r.Host = "dashboard-pod:9090"
			r.Header.Set("X-Forwarded-Host", "127.0.0.1:19001")
		}, http.StatusBadRequest},
		{"IPv4-mapped peer matches IPv4 CIDR", "10.0.0.5:1234", func(r *http.Request) {
			r.RemoteAddr = "[::ffff:10.0.0.5]:1234"
		}, http.StatusOK},
		{"IPv6 peer matches IPv6 CIDR", "[::1]:1234", func(r *http.Request) {}, http.StatusOK},
		{"trusted proxy still requires origin for writes", "10.0.0.5:1234", func(r *http.Request) {
			r.Method = http.MethodPost
			r.URL.Path = "/api/login"
			r.Body = http.NoBody
			r.Header.Del("Origin")
		}, http.StatusForbidden},
		{"trusted proxy still rejects cross-site fetch", "10.0.0.5:1234", func(r *http.Request) {
			r.Header.Set("Sec-Fetch-Site", "cross-site")
		}, http.StatusForbidden},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			r := httptest.NewRequest(http.MethodGet, testOrigin+"/", nil)
			r.TLS = nil
			r.RemoteAddr = tc.remoteAddr
			r.Header.Set("X-Forwarded-Proto", "https")
			tc.modify(r)
			w := httptest.NewRecorder()
			s.ServeHTTP(w, r)
			if w.Code != tc.want {
				t.Fatalf("status = %d, want %d: %s", w.Code, tc.want, w.Body.String())
			}
		})
	}
}

func TestForwardedHeadersRejectedWithoutTrustedProxyConfiguration(t *testing.T) {
	s := newTestServer(t, &fakeBackend{}, false, nil)
	r := httptest.NewRequest(http.MethodGet, testOrigin+"/", nil)
	r.TLS = nil
	r.RemoteAddr = "127.0.0.1:1234"
	r.Header.Set("X-Forwarded-Proto", "https")
	r.Header.Set("X-Forwarded-Host", "127.0.0.1:19001")
	w := httptest.NewRecorder()
	s.ServeHTTP(w, r)
	if w.Code != http.StatusBadRequest {
		t.Fatalf("forwarded request without trusted proxies = %d", w.Code)
	}
}

func TestNewRejectsInvalidTrustedProxyPrefix(t *testing.T) {
	cfg := testNativeConfig(&fakeBackend{}, false, func(c *Config) {
		c.TrustedProxies = []netip.Prefix{{}}
	})
	if s, err := New(cfg); err == nil {
		_ = s.Close()
		t.Fatal("invalid trusted proxy prefix accepted")
	}
}
