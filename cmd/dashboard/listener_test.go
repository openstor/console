// Copyright 2026 soulteary. Licensed under the Apache License, Version 2.0.

package main

import (
	"bytes"
	"context"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/tls"
	"crypto/x509"
	"crypto/x509/pkix"
	"encoding/pem"
	"io"
	"math/big"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func writeTestCertificate(t *testing.T) (string, string) {
	t.Helper()
	key, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	template := &x509.Certificate{
		SerialNumber: big.NewInt(1),
		Subject:      pkix.Name{CommonName: "127.0.0.1"},
		NotBefore:    time.Now().Add(-time.Hour),
		NotAfter:     time.Now().Add(time.Hour),
		KeyUsage:     x509.KeyUsageDigitalSignature,
		ExtKeyUsage:  []x509.ExtKeyUsage{x509.ExtKeyUsageServerAuth},
		IPAddresses:  []net.IP{net.ParseIP("127.0.0.1")},
	}
	der, err := x509.CreateCertificate(rand.Reader, template, template, &key.PublicKey, key)
	if err != nil {
		t.Fatal(err)
	}
	keyDER, err := x509.MarshalECPrivateKey(key)
	if err != nil {
		t.Fatal(err)
	}
	dir := t.TempDir()
	certFile := filepath.Join(dir, "tls.crt")
	keyFile := filepath.Join(dir, "tls.key")
	if err := os.WriteFile(certFile, pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: der}), 0600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(keyFile, pem.EncodeToMemory(&pem.Block{Type: "EC PRIVATE KEY", Bytes: keyDER}), 0600); err != nil {
		t.Fatal(err)
	}
	return certFile, keyFile
}

func TestBrowserServerPlainHTTPAndDirectTLS(t *testing.T) {
	handler := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { _, _ = io.WriteString(w, "ok") })
	plain, tlsEnabled, err := newBrowserServer(handler, "", "")
	if err != nil || tlsEnabled || plain.TLSConfig != nil {
		t.Fatalf("plain browser server invalid: %v", err)
	}
	if _, _, err := newBrowserServer(handler, "cert.pem", ""); err == nil {
		t.Fatal("partial browser TLS pair accepted")
	}
	certFile, keyFile := writeTestCertificate(t)
	secure, tlsEnabled, err := newBrowserServer(handler, certFile, keyFile)
	if err != nil || !tlsEnabled || secure.TLSConfig == nil || secure.TLSConfig.MinVersion != tls.VersionTLS12 {
		t.Fatalf("direct TLS browser server invalid: %v", err)
	}
}

func freeAddress(t *testing.T) string {
	t.Helper()
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	address := listener.Addr().String()
	if err := listener.Close(); err != nil {
		t.Fatal(err)
	}
	return address
}

func waitForDashboard(t *testing.T, client *http.Client, url string, headers map[string]string, host string) {
	t.Helper()
	deadline := time.Now().Add(5 * time.Second)
	for {
		request, err := http.NewRequest(http.MethodGet, url, nil)
		if err != nil {
			t.Fatal(err)
		}
		for key, value := range headers {
			request.Header.Set(key, value)
		}
		if host != "" {
			request.Host = host
		}
		response, err := client.Do(request)
		if err == nil {
			body, _ := io.ReadAll(response.Body)
			response.Body.Close()
			if response.StatusCode != http.StatusOK || !strings.Contains(string(body), "OpenStor") {
				t.Fatalf("dashboard returned %d: %s", response.StatusCode, body)
			}
			return
		}
		if time.Now().After(deadline) {
			t.Fatalf("dashboard did not start: %v", err)
		}
		time.Sleep(25 * time.Millisecond)
	}
}

func runNativeUntilReady(t *testing.T, opts options, client *http.Client, url string, headers map[string]string, host string) {
	t.Helper()
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan error, 1)
	go func() { done <- runNative(ctx, opts, &bytes.Buffer{}) }()
	waitForDashboard(t, client, url, headers, host)
	cancel()
	select {
	case err := <-done:
		if err != nil {
			t.Fatalf("runNative shutdown: %v", err)
		}
	case <-time.After(6 * time.Second):
		t.Fatal("runNative did not stop")
	}
}

func TestNativeTrustedProxyStartupServesPlainHTTP(t *testing.T) {
	address := freeAddress(t)
	publicURL := "https://" + address
	opts := options{
		authMode:     "native",
		s3URL:        "https://s3.example",
		adminURL:     "https://admin.example",
		publicURL:    publicURL,
		address:      address,
		dataDir:      t.TempDir(),
		sessionTTL:   time.Minute,
		trustedProxy: "127.0.0.1/32",
	}
	client := &http.Client{Timeout: time.Second}
	headers := map[string]string{"X-Forwarded-Proto": "https", "X-Forwarded-Host": address}
	runNativeUntilReady(t, opts, client, "http://"+address+"/", headers, "dashboard-pod:9090")
}

func TestNativeDirectTLSStartupStillWorks(t *testing.T) {
	address := freeAddress(t)
	publicURL := "https://" + address
	certFile, keyFile := writeTestCertificate(t)
	opts := options{
		authMode:   "native",
		s3URL:      "https://s3.example",
		adminURL:   "https://admin.example",
		publicURL:  publicURL,
		address:    address,
		dataDir:    t.TempDir(),
		sessionTTL: time.Minute,
		tlsCert:    certFile,
		tlsKey:     keyFile,
	}
	client := &http.Client{Timeout: time.Second, Transport: &http.Transport{TLSClientConfig: &tls.Config{InsecureSkipVerify: true}}}
	runNativeUntilReady(t, opts, client, publicURL+"/", nil, "")
}
