// Copyright 2026 soulteary. Licensed under the Apache License, Version 2.0.
package main

import (
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/openstor/dashboard/internal/server"
	"github.com/openstor/dashboard/internal/storageclient"
)

func TestNativeConfigurationRejectsStartupCredentialsAndInsecureEndpoints(t *testing.T) {
	base := options{authMode: "native", s3URL: "https://s3.example", adminURL: "https://admin.example", publicURL: "https://server.example", address: "0.0.0.0:9090", tlsCert: "public.crt", tlsKey: "private.key"}
	for _, change := range []func(*options){
		func(o *options) { o.publicURL = "http://server.example" }, func(o *options) { o.publicURL = "https://0.0.0.0:9090" },
		func(o *options) { o.s3URL = "http://s3.example" }, func(o *options) { o.adminURL = "http://admin.example" },
		func(o *options) { o.s3URL = "https://root:secret@s3.example" }, func(o *options) { o.adminURL = "https://admin.example/prefix" },
		func(o *options) { o.tlsKey = "" }, func(o *options) { o.address = "server.example:9090" },
		func(o *options) { o.address = "0.0.0.0:0" }, func(o *options) { o.address = "[::]:0" },
		func(o *options) { o.address = "127.0.0.1:-1" }, func(o *options) { o.address = "127.0.0.1:65536" },
		func(o *options) { o.allowSharing = true },
	} {
		opts := base
		change(&opts)
		if _, err := nativeClientConfig(opts); err == nil {
			t.Fatal("unsafe native options accepted")
		}
	}
	for _, address := range []string{"127.0.0.1:1", "[::]:65535"} {
		base.address = address
		if _, err := nativeClientConfig(base); err != nil {
			t.Fatalf("valid native listen address %s rejected: %v", address, err)
		}
	}
	base.allowWrites = true
	cfg, err := nativeClientConfig(base)
	if err != nil || cfg.AccessKey != "" || cfg.SecretKey != "" || cfg.SessionToken != "" || cfg.S3URL != "https://s3.example" || cfg.AdminURL != "https://admin.example" || cfg.AppName != "openstor-dashboard" {
		t.Fatalf("fixed native target config invalid: %v", err)
	}
}

func TestNativeTrustedProxyAllowsInternalHTTPAndKeepsTLSFailClosed(t *testing.T) {
	base := options{authMode: "native", s3URL: "https://s3.example", adminURL: "https://admin.example", publicURL: "https://server.example", address: "127.0.0.1:9090"}
	if _, err := nativeClientConfig(base); err == nil {
		t.Fatal("native options without TLS or trusted proxy accepted")
	}
	base.trustedProxy = "127.0.0.1,10.0.0.0/8,::1"
	cfg, err := nativeClientConfig(base)
	if err != nil || cfg.S3URL != "https://s3.example" || cfg.AdminURL != "https://admin.example" {
		t.Fatalf("native trusted proxy internal HTTP configuration rejected: %v", err)
	}
	base.tlsCert = "public.crt"
	if _, err := nativeClientConfig(base); err == nil {
		t.Fatal("partial browser TLS credential pair accepted")
	}
	base.tlsKey = "private.key"
	if _, err := nativeClientConfig(base); err != nil {
		t.Fatalf("direct TLS with trusted proxy rejected: %v", err)
	}
	base.trustedProxy = ""
	if _, err := nativeClientConfig(base); err != nil {
		t.Fatalf("direct TLS without trusted proxy rejected: %v", err)
	}
	base.trustedProxy = "not-an-ip"
	if _, err := nativeClientConfig(base); err == nil {
		t.Fatal("invalid trusted proxy accepted with direct TLS")
	}
}

func TestNativeAuthenticatorUsesSubmittedCredentialsAndStableTargetIdentity(t *testing.T) {
	calls := 0
	upstream := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls++
		if r.Method != "GET" || r.URL.Path != "/openstor/admin/v3/self-credentials" || !strings.Contains(r.Header.Get("Authorization"), "Credential=alice/") || r.Header.Get("X-Amz-Security-Token") != "" {
			t.Error("native login inherited startup credentials or listed buckets")
		}
		w.Header().Set("X-OpenStor-Self-Credentials", "v1")
		fmt.Fprint(w, `{"kind":"iam","status":"enabled"}`)
	}))
	defer upstream.Close()
	trust := upstream.Client().Transport.(*http.Transport).TLSClientConfig.RootCAs
	auth := nativeAuthenticator(storageclient.Config{S3URL: upstream.URL, AdminURL: upstream.URL, RootCAs: trust, AdminRootCAs: trust, AccessKey: "startup-root", SecretKey: "startup-secret", SessionToken: "startup-token"})
	first, err := auth(context.Background(), server.NativeCredentials{AccessKey: "alice", SecretKey: "first-secret"})
	if err != nil {
		t.Fatal(err)
	}
	defer first.Cleanup()
	second, err := auth(context.Background(), server.NativeCredentials{AccessKey: "alice", SecretKey: "changed-secret"})
	if err != nil {
		t.Fatal(err)
	}
	defer second.Cleanup()
	if first.Verify == nil || second.Verify == nil {
		t.Fatal("native connections missing revalidation")
	}
	if err := first.Verify(context.Background()); err != nil {
		t.Fatal(err)
	}
	if first.Backend == second.Backend || first.Identity != second.Identity || len(first.Identity) != 64 || calls != 3 {
		t.Fatal("native connections or preference identity were not independent/stable")
	}
}
