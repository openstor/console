// Copyright 2026 soulteary. Licensed under the Apache License, Version 2.0.

package main

import (
	"bytes"
	"context"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"
)

func TestDefaultDataDirectoryAndPrivatePermissions(t *testing.T) {
	home := t.TempDir()
	t.Setenv("HOME", home)
	if runtime.GOOS == "windows" {
		t.Setenv("USERPROFILE", home)
	}
	dir, err := prepareDataDir("")
	if err != nil {
		t.Fatal(err)
	}
	if dir != filepath.Join(home, ".openstor-dashboard") {
		t.Fatalf("default data directory = %q", dir)
	}
	info, err := os.Stat(dir)
	if err != nil || !info.IsDir() {
		t.Fatal(err)
	}
	if runtime.GOOS != "windows" && info.Mode().Perm() != 0700 {
		t.Fatalf("data directory mode = %v", info.Mode().Perm())
	}
	explicit := filepath.Join(t.TempDir(), "custom")
	if got, err := prepareDataDir(explicit); err != nil || got != explicit {
		t.Fatalf("explicit data directory = %q, %v", got, err)
	}
}

func TestTrustedProxyFlagEnvironmentAndValidation(t *testing.T) {
	for _, raw := range []string{
		",", "127.0.0.1,", ",127.0.0.1", "127.0.0.1,,10.0.0.0/8",
		"localhost", "not-an-ip", "127.0.0.1/33", "2001:db8::/129",
		"10.0.0.1/", " 127.0.0.1", "127.0.0.1 ", "fe80::1%eth0",
	} {
		t.Run("flag "+raw, func(t *testing.T) {
			t.Setenv("OPENSTOR_DASHBOARD_TRUSTED_PROXY", "127.0.0.1")
			err := run(context.Background(), []string{"--trusted-proxy", raw, "--auth-mode", "bogus"}, &bytes.Buffer{}, &bytes.Buffer{})
			if err == nil || !strings.Contains(err.Error(), "trusted-proxy") {
				t.Fatalf("invalid --trusted-proxy %q: %v", raw, err)
			}
		})
		t.Run("env "+raw, func(t *testing.T) {
			t.Setenv("OPENSTOR_DASHBOARD_TRUSTED_PROXY", raw)
			err := run(context.Background(), []string{"--auth-mode", "bogus"}, &bytes.Buffer{}, &bytes.Buffer{})
			if err == nil || !strings.Contains(err.Error(), "trusted-proxy") {
				t.Fatalf("invalid environment trusted proxy %q: %v", raw, err)
			}
		})
	}
	for _, raw := range []string{"127.0.0.1", "10.0.0.0/8", "::1", "2001:db8::/32", "127.0.0.1,10.0.0.0/8,::1"} {
		t.Run("valid "+raw, func(t *testing.T) {
			t.Setenv("OPENSTOR_DASHBOARD_TRUSTED_PROXY", "not-an-ip")
			err := run(context.Background(), []string{"--trusted-proxy", raw, "--auth-mode", "bogus"}, &bytes.Buffer{}, &bytes.Buffer{})
			if err == nil || strings.Contains(err.Error(), "trusted-proxy") {
				t.Fatalf("flag did not override environment for %q: %v", raw, err)
			}
		})
		t.Run("valid env "+raw, func(t *testing.T) {
			t.Setenv("OPENSTOR_DASHBOARD_TRUSTED_PROXY", raw)
			err := run(context.Background(), []string{"--auth-mode", "bogus"}, &bytes.Buffer{}, &bytes.Buffer{})
			if err == nil || strings.Contains(err.Error(), "trusted-proxy") {
				t.Fatalf("valid environment trusted proxy %q rejected: %v", raw, err)
			}
		})
	}
	t.Setenv("OPENSTOR_DASHBOARD_TRUSTED_PROXY", "not-an-ip")
	err := run(context.Background(), []string{"--trusted-proxy", "", "--auth-mode", "bogus"}, &bytes.Buffer{}, &bytes.Buffer{})
	if err == nil || strings.Contains(err.Error(), "trusted-proxy") {
		t.Fatalf("explicit empty flag did not override environment: %v", err)
	}
}

func TestLegacyLocalFlagsAndProfilesAreRejected(t *testing.T) {
	for _, args := range [][]string{
		{"--auth-mode", "local"},
		{"--alias", "store"},
		{"--config-dir", "/tmp/config"},
		{"--container-listen"},
		{"--auth-mode", "native", "--session-ttl", "30s"},
		{"--auth-mode", "oidc", "--session-ttl", "25h"},
	} {
		if err := run(context.Background(), args, &bytes.Buffer{}, &bytes.Buffer{}); err == nil {
			t.Fatalf("accepted legacy or invalid options %v", args)
		}
	}
	if err := validateSessionTTL(30 * time.Minute); err != nil {
		t.Fatal(err)
	}
	for _, option := range []string{"--help", "--version"} {
		var output bytes.Buffer
		if err := run(context.Background(), []string{option}, &output, &output); err != nil || output.Len() == 0 {
			t.Fatalf("%s: %v", option, err)
		}
		if strings.Contains(output.String(), "--alias") || strings.Contains(output.String(), "--config-dir") {
			t.Fatalf("%s retained legacy configuration contract", option)
		}
	}
}
