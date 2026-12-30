// Copyright 2026 soulteary. Licensed under the Apache License, Version 2.0.
package main

import (
	"context"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"
)

func TestOIDCSecretFile(t *testing.T) {
	p := filepath.Join(t.TempDir(), "secret")
	if runtime.GOOS == "windows" {
		if err := os.WriteFile(p, []byte("example-secret"), 0600); err != nil {
			t.Fatal(err)
		}
		if _, err := readOIDCSecret(p); err == nil {
			t.Fatal("secret file accepted without private permission verification")
		}
		if secret, err := readOIDCSecret(""); err != nil || secret != "" {
			t.Fatal("public client rejected")
		}
		return
	}
	for _, tc := range []struct {
		data string
		mode os.FileMode
		ok   bool
	}{{"example-secret\n", 0600, true}, {"example-secret", 0644, false}, {"", 0600, false}, {"first\nsecond", 0600, false}} {
		if err := os.WriteFile(p, []byte(tc.data), 0600); err != nil {
			t.Fatal(err)
		}
		if err := os.Chmod(p, tc.mode); err != nil {
			t.Fatal(err)
		}
		_, err := readOIDCSecret(p)
		if (err == nil) != tc.ok {
			t.Fatal("unexpected secret validation result")
		}
	}
	link := p + "-link"
	if err := os.Symlink(p, link); err != nil {
		t.Fatal(err)
	}
	if _, err := readOIDCSecret(link); err == nil {
		t.Fatal("symlink accepted")
	}
}
func TestOIDCTransportRejectsOtherOrigins(t *testing.T) {
	transport := &oidcTransport{issuer: "https://idp.example:443", storage: "https://storage.example:443"}
	for _, raw := range []string{"https://attacker.example/", "http://idp.example/", "https://idp.example.attacker/"} {
		u, _ := url.Parse(raw)
		if _, err := transport.RoundTrip(&http.Request{URL: u}); err == nil {
			t.Fatal("unexpected origin accepted")
		}
	}
}

func TestOIDCCallbackRootURL(t *testing.T) {
	for _, root := range []string{"https://server.example", "https://server.example/"} {
		if got := oidcCallbackURL(root); got != "https://server.example/api/oidc/callback" {
			t.Fatal("incorrect callback root")
		}
	}
}

func TestOIDCDataDirectoryDefault(t *testing.T) {
	home := t.TempDir()
	t.Setenv("HOME", home)
	if runtime.GOOS == "windows" {
		t.Setenv("USERPROFILE", home)
	}
	got, err := prepareDataDir("")
	if err != nil || got != filepath.Join(home, ".openstor-dashboard") {
		t.Fatalf("OIDC default preference directory %q: %v", got, err)
	}
	explicit := filepath.Join(t.TempDir(), "explicit")
	got, err = prepareDataDir(explicit)
	if err != nil || got != explicit {
		t.Fatalf("OIDC explicit preference directory %q: %v", got, err)
	}
}

func TestOIDCTrustedProxyAllowsInternalHTTPAndKeepsTLSFailClosed(t *testing.T) {
	base := options{authMode: "oidc", s3URL: "https://s3.example", adminURL: "https://admin.example", publicURL: "https://server.example", address: "127.0.0.1:9090"}
	if _, err := oidcClientConfig(base); err == nil {
		t.Fatal("OIDC options without TLS or trusted proxy accepted")
	}
	base.trustedProxy = "127.0.0.1,2001:db8::/32"
	if _, err := oidcClientConfig(base); err != nil {
		t.Fatalf("OIDC trusted proxy internal HTTP configuration rejected: %v", err)
	}
	base.tlsCert = "public.crt"
	if _, err := oidcClientConfig(base); err == nil {
		t.Fatal("OIDC partial browser TLS credential pair accepted")
	}
	base.tlsKey = "private.key"
	if _, err := oidcClientConfig(base); err != nil {
		t.Fatalf("OIDC direct TLS with trusted proxy rejected: %v", err)
	}
	base.trustedProxy = ""
	if _, err := oidcClientConfig(base); err != nil {
		t.Fatalf("OIDC direct TLS without trusted proxy rejected: %v", err)
	}
}

func TestOIDCFixedEndpointsUseDashboardAppName(t *testing.T) {
	opts := options{authMode: "oidc", s3URL: "https://s3.example", adminURL: "https://admin.example", publicURL: "https://server.example", address: "127.0.0.1:9090", tlsCert: "public.crt", tlsKey: "private.key"}
	cfg, err := oidcClientConfig(opts)
	if err != nil || cfg.S3URL != opts.s3URL || cfg.AccessKey != "" || cfg.SecretKey != "" || cfg.AppName != "openstor-dashboard" {
		t.Fatalf("OIDC fixed endpoints invalid: %v", err)
	}
}

func TestOIDCOriginEquivalentSpellings(t *testing.T) {
	for _, pair := range [][2]string{
		{"https://idp.example", "https://idp.example:443"},
		{"https://idp.example:0443", "https://idp.example"},
		{"https://bücher.example", "https://xn--bcher-kva.example"},
		{"https://IDP.example", "https://idp.example."},
		{"https://[::1]", "https://[0:0:0:0:0:0:0:1]:443"},
	} {
		a, _ := url.Parse(pair[0])
		b, _ := url.Parse(pair[1])
		if oidcOrigin(a) != oidcOrigin(b) {
			t.Fatalf("equivalent origins differ: %v", pair)
		}
	}
	a, _ := url.Parse("https://idp.example:444")
	b, _ := url.Parse("https://idp.example")
	if oidcOrigin(a) == oidcOrigin(b) {
		t.Fatal("different ports share trust")
	}
}

func TestOIDCRejectsIssuerAsEitherStorageEndpoint(t *testing.T) {
	for _, endpoint := range []string{"s3", "admin"} {
		opts := options{authMode: "oidc", dataDir: t.TempDir(), sessionTTL: time.Minute, oidcIssuer: "https://IDP.example:443", s3URL: "https://s3.example", adminURL: "https://admin.example", publicURL: "https://server.example", address: "127.0.0.1:9090", tlsCert: "public.crt", tlsKey: "private.key"}
		if endpoint == "s3" {
			opts.s3URL = "https://idp.example"
		} else {
			opts.adminURL = "https://idp.example"
		}
		ctx, cancel := context.WithCancel(context.Background())
		cancel()
		err := runOIDC(ctx, opts, io.Discard)
		if err == nil || !strings.Contains(err.Error(), "separate origins") {
			t.Fatalf("issuer accepted as %s endpoint: %v", endpoint, err)
		}
	}
}
