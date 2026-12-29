// Copyright 2026 soulteary. Licensed under the Apache License, Version 2.0.

package main

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	iampolicy "github.com/openstor/openstor-sdk/v8/pkg/iampolicy"
)

func TestComposeFullStackDeployExample(t *testing.T) {
	deployDir := filepath.Join("..", "..", "deploy")
	read := func(name string) string {
		t.Helper()
		data, err := os.ReadFile(filepath.Join(deployDir, name))
		if err != nil {
			t.Fatalf("read deploy/%s: %v", name, err)
		}
		return string(data)
	}

	compose := read("compose.full.yaml")
	for _, needle := range []string{
		"certs-init:",
		"openstor:",
		"iam-init:",
		"dashboard:",
		"ghcr.io/openstor/openstor:latest",
		"ghcr.io/openstor/openstor-cli:latest",
		"ghcr.io/openstor/dashboard:latest",
		"127.0.0.1:9443:9443",
		"127.0.0.1:9444:9444",
		"127.0.0.1:9445:9445",
		"service_completed_successfully",
		"service_healthy",
		"--certs-dir",
		"/certs/server",
		"--admin-address",
		"\":9445\"",
		"--auth-mode",
		"https://openstor:9444",
		"https://openstor:9445",
		"https://localhost:9443",
		"https://localhost:9444",
		"/certs/ca.crt",
		"/certs/dashboard/tls.crt",
		"/certs/dashboard/tls.key",
		"--data-dir",
		"--allow-writes",
		"--allow-sharing",
		"--share-url",
	} {
		if !strings.Contains(compose, needle) {
			t.Errorf("compose.full.yaml missing %q", needle)
		}
	}

	env := read(".env.example")
	for _, needle := range []string{
		"OPENSTOR_ROOT_USER=",
		"OPENSTOR_ROOT_PASSWORD=",
		"DASHBOARD_IAM_USER=",
		"DASHBOARD_IAM_SECRET=",
	} {
		if !strings.Contains(env, needle) {
			t.Errorf(".env.example missing %q", needle)
		}
	}

	certs := read("scripts/certs-init.sh")
	for _, needle := range []string{
		"apk add --no-cache openssl",
		"DNS:localhost",
		"IP:127.0.0.1",
		"DNS:openstor",
		"DNS:dashboard",
		"public.crt",
		"private.key",
	} {
		if !strings.Contains(certs, needle) {
			t.Errorf("scripts/certs-init.sh missing %q", needle)
		}
	}

	iam := read("scripts/iam-init.sh")
	for _, needle := range []string{
		"openstor-cli",
		"admin info",
		"admin policy add",
		"admin user add",
		"admin policy set",
		"dashboard-policy.json",
		"user=",
		"replace-with-",
	} {
		if !strings.Contains(iam, needle) {
			t.Errorf("scripts/iam-init.sh missing %q", needle)
		}
	}

	policyText := read("scripts/dashboard-policy.json")
	policy, err := iampolicy.ParseConfig(strings.NewReader(policyText))
	if err != nil {
		t.Fatalf("dashboard-policy.json is not a valid IAM policy: %v", err)
	}
	if err := policy.Validate(); err != nil {
		t.Fatalf("dashboard-policy.json failed validation: %v", err)
	}
	if !strings.Contains(policyText, `"admin:*"`) || !strings.Contains(policyText, `"s3:*"`) {
		t.Errorf("dashboard-policy.json must grant admin:* and s3:*")
	}
}
