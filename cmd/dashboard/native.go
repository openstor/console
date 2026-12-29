// Copyright 2026 soulteary. Licensed under the Apache License, Version 2.0.

package main

import (
	"context"
	"crypto/sha256"
	"crypto/tls"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"time"

	"github.com/openstor/dashboard/internal/server"
	"github.com/openstor/dashboard/internal/storageclient"
	"github.com/openstor/openstor-sdk/v8/pkg/admin"
)

func nativeClientConfig(opts options) (storageclient.Config, error) {
	var cfg storageclient.Config
	if opts.allowSharing && opts.shareURL == "" {
		return cfg, errors.New("native sharing requires an explicit HTTPS --share-url")
	}
	if opts.tlsCert == "" || opts.tlsKey == "" {
		return cfg, errors.New("native login requires --tls-cert and --tls-key")
	}
	public, err := admin.ValidateAdminEndpoint(opts.publicURL)
	if err != nil || public.Scheme != "https" {
		return cfg, errors.New("native login requires an HTTPS --public-url")
	}
	if ip := net.ParseIP(public.Hostname()); ip != nil && ip.IsUnspecified() {
		return cfg, errors.New("--public-url must name the browser-facing host")
	}
	if _, err := validateNativeAddress(opts.address); err != nil {
		return cfg, err
	}
	s3, err := admin.ValidateAdminEndpoint(opts.s3URL)
	if err != nil || s3.Scheme != "https" {
		return cfg, errors.New("native login requires a fixed HTTPS --s3-url")
	}
	adminURL := opts.adminURL
	if adminURL == "" {
		adminURL = s3.String()
	}
	adminEndpointURL, err := admin.ValidateAdminEndpoint(adminURL)
	if err != nil || adminEndpointURL.Scheme != "https" {
		return cfg, errors.New("native login requires an HTTPS management endpoint")
	}
	cfg = storageclient.Config{S3URL: s3.String(), AdminURL: adminEndpointURL.String(), ShareURL: opts.shareURL, API: "S3v4", Path: "auto", AppName: "openstor-dashboard", AppVersion: version}
	if opts.s3CA != "" {
		cfg.RootCAs, _, err = admin.LoadCAFile(opts.s3CA)
		if err != nil {
			return storageclient.Config{}, errors.New("cannot load --s3-ca PEM certificates")
		}
	}
	cfg.AdminRootCAs = cfg.RootCAs
	if opts.adminCA != "" {
		cfg.AdminRootCAs, _, err = admin.LoadCAFile(opts.adminCA)
		if err != nil {
			return storageclient.Config{}, errors.New("cannot load --admin-ca PEM certificates")
		}
	}
	if opts.shareURL != "" {
		share, err := admin.ValidateAdminEndpoint(opts.shareURL)
		if err != nil || share.Scheme != "https" {
			return storageclient.Config{}, errors.New("native sharing requires an HTTPS --share-url")
		}
	}
	return cfg, nil
}

func nativeAuthenticator(target storageclient.Config) func(context.Context, server.NativeCredentials) (server.NativeConnection, error) {
	// This configuration has no startup identity. Every client uses only the
	// submitted user's immutable credentials and the administrator's fixed target.
	target.AccessKey, target.SecretKey, target.SessionToken = "", "", ""
	return func(ctx context.Context, credentials server.NativeCredentials) (server.NativeConnection, error) {
		cfg := target
		cfg.AccessKey, cfg.SecretKey = credentials.AccessKey, credentials.SecretKey
		client, err := storageclient.New(cfg)
		cfg.SecretKey, credentials.SecretKey = "", ""
		if err != nil {
			return server.NativeConnection{}, err
		}
		if err := client.AuthenticateNative(ctx); err != nil {
			client.Close()
			return server.NativeConnection{}, err
		}
		identity := fmt.Sprintf("%x", sha256.Sum256([]byte(target.S3URL+"\x00"+target.AdminURL+"\x00native\x00"+credentials.AccessKey)))
		return server.NativeConnection{Verify: client.AuthenticateNative, Backend: client, Cleanup: client.Close, Identity: identity}, nil
	}
}

func runNative(ctx context.Context, opts options, output io.Writer) error {
	if opts.sessionTTL == 0 {
		opts.sessionTTL = 30 * time.Minute
	}
	if err := validateSessionTTL(opts.sessionTTL); err != nil {
		return err
	}
	cfg, err := nativeClientConfig(opts)
	if err != nil {
		return err
	}
	dataDir, err := prepareDataDir(opts.dataDir)
	if err != nil {
		return err
	}
	certificate, err := tls.LoadX509KeyPair(opts.tlsCert, opts.tlsKey)
	if err != nil {
		return errors.New("cannot load browser TLS certificate and key")
	}
	handler, err := server.New(server.Config{NativeLogin: nativeAuthenticator(cfg), Alias: "storage", BaseURL: opts.publicURL, DataDir: dataDir, SessionTTL: opts.sessionTTL, AllowWrites: opts.allowWrites, MaxUploadSize: opts.maxUploadSize, AllowSharing: opts.allowSharing, MaxArchiveSize: opts.maxArchiveSize, ArchiveDir: opts.archiveDir})
	if err != nil {
		return errors.New("cannot initialize native HTTPS dashboard")
	}
	defer handler.Close()
	listener, err := net.Listen("tcp", opts.address)
	if err != nil {
		return errors.New("cannot listen on the requested address")
	}
	defer listener.Close()
	server := &http.Server{Handler: handler, TLSConfig: &tls.Config{MinVersion: tls.VersionTLS12, Certificates: []tls.Certificate{certificate}}, ReadHeaderTimeout: 5 * time.Second, IdleTimeout: 30 * time.Second, MaxHeaderBytes: 8 << 10}
	if _, err := fmt.Fprintf(output, "OpenStor Dashboard (native IAM login)\nURL: %s\nSessions expire after %s. Each browser signs in with its own IAM access key and secret.\n", opts.publicURL, opts.sessionTTL); err != nil {
		return errors.New("cannot print dashboard startup information")
	}
	serveError := make(chan error, 1)
	go func() { serveError <- server.ServeTLS(listener, "", "") }()
	var listenerError error
	select {
	case err := <-serveError:
		if !errors.Is(err, http.ErrServerClosed) {
			listenerError = errors.New("native dashboard listener stopped unexpectedly")
		}
	case <-ctx.Done():
	}
	_ = handler.Close()
	shutdownCtx, cancelShutdown := context.WithTimeout(context.Background(), 5*time.Second)
	shutdownError := server.Shutdown(shutdownCtx)
	cancelShutdown()
	if shutdownError != nil {
		_ = server.Close()
		shutdownError = errors.New("native dashboard HTTP shutdown exceeded five seconds")
	}
	cleanupCtx, cancelCleanup := context.WithTimeout(context.Background(), 5*time.Second)
	cleanupError := handler.Wait(cleanupCtx)
	cancelCleanup()
	if cleanupError != nil {
		cleanupError = errors.New("native dashboard clients did not finish cleanup within five seconds")
	}
	return errors.Join(listenerError, shutdownError, cleanupError)
}
