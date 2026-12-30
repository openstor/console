// Copyright 2026 soulteary. Licensed under the Apache License, Version 2.0.
package main

import (
	"context"
	"crypto/tls"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"os"
	"runtime"
	"strconv"
	"strings"
	"time"

	"github.com/openstor/dashboard/internal/api"
	"github.com/openstor/dashboard/internal/oidc"
	"github.com/openstor/dashboard/internal/server"
	"github.com/openstor/dashboard/internal/storageclient"
	"github.com/openstor/openstor-sdk/v8/pkg/admin"
	"golang.org/x/net/idna"
)

// Keep identity provider trust independent from storage trust. Fixed-origin
// routing also prevents a future protocol change from widening destination trust.
type oidcTransport struct {
	issuer, storage string
	idp, sts        *http.Transport
}

func oidcOrigin(u *url.URL) string {
	scheme := strings.ToLower(u.Scheme)
	host := strings.TrimSuffix(strings.ToLower(u.Hostname()), ".")
	if ip := net.ParseIP(host); ip != nil {
		host = ip.String()
	} else if ascii, err := idna.Lookup.ToASCII(host); err == nil {
		host = strings.ToLower(ascii)
	}
	port := u.Port()
	if port == "" {
		if scheme == "https" {
			port = "443"
		} else if scheme == "http" {
			port = "80"
		}
	}
	if number, err := strconv.Atoi(port); err == nil {
		port = strconv.Itoa(number)
	}
	return scheme + "://" + net.JoinHostPort(host, port)
}

func (t *oidcTransport) RoundTrip(r *http.Request) (*http.Response, error) {
	origin := oidcOrigin(r.URL)
	if origin == t.issuer {
		return t.idp.RoundTrip(r)
	}
	if origin == t.storage {
		return t.sts.RoundTrip(r)
	}
	return nil, errors.New("unexpected OIDC upstream origin")
}
func readOIDCSecret(path string) (string, error) {
	if path == "" {
		return "", nil
	}
	// Windows mode bits cannot establish private ACLs; keep file secrets closed.
	if runtime.GOOS == "windows" {
		return "", errors.New("OIDC client secret files require POSIX permission checks; use a public client on Windows")
	}
	info, err := os.Lstat(path)
	if err != nil || !info.Mode().IsRegular() || info.Mode().Perm()&0077 != 0 || info.Size() > 4096 {
		return "", errors.New("OIDC client secret requires a private regular file of at most 4096 bytes")
	}
	f, err := os.Open(path)
	if err != nil {
		return "", errors.New("cannot read OIDC client secret file")
	}
	defer f.Close()
	opened, statErr := f.Stat()
	if statErr != nil || !os.SameFile(info, opened) || !opened.Mode().IsRegular() || opened.Mode().Perm()&0077 != 0 {
		return "", errors.New("OIDC client secret file changed during opening")
	}
	data, err := io.ReadAll(io.LimitReader(f, 4097))
	secret := strings.TrimSpace(string(data))
	if err != nil || len(data) > 4096 || secret == "" || strings.ContainsAny(secret, "\r\n\x00") {
		return "", errors.New("invalid OIDC client secret file")
	}
	return secret, nil
}
func oidcCallbackURL(publicURL string) string {
	return strings.TrimRight(publicURL, "/") + "/api/oidc/callback"
}

func oidcClientConfig(opts options) (storageclient.Config, error) {
	return nativeClientConfig(opts)
}

func runOIDC(ctx context.Context, opts options, output io.Writer) error {
	if opts.sessionTTL == 0 {
		opts.sessionTTL = 30 * time.Minute
	}
	if err := validateSessionTTL(opts.sessionTTL); err != nil {
		return err
	}
	trustedProxies, err := server.ParseTrustedProxies(opts.trustedProxy)
	if err != nil {
		return err
	}
	opts.dataDir, err = prepareDataDir(opts.dataDir)
	if err != nil {
		return err
	}
	cfg, err := oidcClientConfig(opts)
	if err != nil {
		return err
	}
	issuer, err := url.Parse(opts.oidcIssuer)
	if err != nil || issuer.Scheme != "https" || issuer.Host == "" || issuer.User != nil || issuer.RawQuery != "" || issuer.Fragment != "" {
		return errors.New("OIDC requires a fixed HTTPS issuer")
	}
	storage, _ := url.Parse(cfg.S3URL)
	issuerOrigin := oidcOrigin(issuer)
	storageOrigin := oidcOrigin(storage)
	adminEndpointURL, _ := url.Parse(cfg.AdminURL)
	if issuerOrigin == storageOrigin || issuerOrigin == oidcOrigin(adminEndpointURL) {
		return errors.New("identity provider and storage must use separate origins")
	}
	secret, err := readOIDCSecret(opts.oidcSecretFile)
	if err != nil {
		return err
	}
	idp := http.DefaultTransport.(*http.Transport).Clone()
	idp.TLSClientConfig = &tls.Config{MinVersion: tls.VersionTLS12}
	if opts.oidcCA != "" {
		idp.TLSClientConfig.RootCAs, _, err = admin.LoadCAFile(opts.oidcCA)
		if err != nil {
			return errors.New("cannot load identity provider CA")
		}
	}
	sts := http.DefaultTransport.(*http.Transport).Clone()
	sts.TLSClientConfig = &tls.Config{MinVersion: tls.VersionTLS12, RootCAs: cfg.RootCAs}
	defer idp.CloseIdleConnections()
	defer sts.CloseIdleConnections()
	client, err := oidc.New(ctx, oidc.Config{Issuer: opts.oidcIssuer, ClientID: opts.oidcClientID, ClientSecret: secret, RedirectURI: oidcCallbackURL(opts.publicURL), STSEndpoint: cfg.S3URL, Scopes: []string{"offline_access"}, MaxSessionLifetime: opts.sessionTTL, Transport: &oidcTransport{issuer: issuerOrigin, storage: storageOrigin, idp: idp, sts: sts}})
	if err != nil {
		return errors.New("cannot initialize OIDC provider; verify fixed endpoints and client configuration")
	}
	connect := func(ctx context.Context, c oidc.Credentials) (api.Backend, func(), error) {
		if err := ctx.Err(); err != nil {
			return nil, nil, err
		}
		target := cfg
		target.AccessKey, target.SecretKey, target.SessionToken = c.AccessKey, c.SecretKey, c.SessionToken
		backend, err := storageclient.New(target)
		if err != nil {
			return nil, nil, err
		}
		return backend, backend.Close, nil
	}
	handler, err := server.New(server.Config{OIDC: &server.OIDCConfig{Client: client, StorageTarget: cfg.S3URL + "\x00" + cfg.AdminURL, Connect: connect}, Alias: "storage", BaseURL: opts.publicURL, DataDir: opts.dataDir, SessionTTL: opts.sessionTTL, AllowWrites: opts.allowWrites, MaxUploadSize: opts.maxUploadSize, AllowSharing: opts.allowSharing, MaxArchiveSize: opts.maxArchiveSize, ArchiveDir: opts.archiveDir, TrustedProxies: trustedProxies})
	if err != nil {
		return errors.New("cannot initialize OIDC dashboard")
	}
	defer handler.Close()
	browser, tlsEnabled, err := newBrowserServer(handler, opts.tlsCert, opts.tlsKey)
	if err != nil {
		return err
	}
	listener, err := net.Listen("tcp", opts.address)
	if err != nil {
		return errors.New("cannot listen on requested address")
	}
	defer listener.Close()
	if _, err = fmt.Fprintf(output, "OpenStor Dashboard (OIDC login)\nURL: %s\nSession lifetime: %s\n", opts.publicURL, opts.sessionTTL); err != nil {
		return errors.New("cannot print dashboard startup information")
	}
	done := make(chan error, 1)
	go func() { done <- serveBrowser(listener, browser, tlsEnabled) }()
	var serveErr error
	select {
	case err := <-done:
		if !errors.Is(err, http.ErrServerClosed) {
			serveErr = errors.New("OIDC listener stopped unexpectedly")
		}
	case <-ctx.Done():
	}
	_ = handler.Close()
	shutdown, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	if err = browser.Shutdown(shutdown); err != nil {
		_ = browser.Close()
	}
	cleanup, stop := context.WithTimeout(context.Background(), 5*time.Second)
	defer stop()
	return errors.Join(serveErr, err, handler.Wait(cleanup))
}
