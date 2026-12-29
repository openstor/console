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
