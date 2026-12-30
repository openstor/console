// Copyright 2026 soulteary. Licensed under the Apache License, Version 2.0.

package main

import (
	"crypto/tls"
	"errors"
	"net"
	"net/http"
	"time"
)

func newBrowserServer(handler http.Handler, certFile, keyFile string) (*http.Server, bool, error) {
	browser := &http.Server{Handler: handler, ReadHeaderTimeout: 5 * time.Second, IdleTimeout: 30 * time.Second, MaxHeaderBytes: 8 << 10}
	if certFile == "" && keyFile == "" {
		return browser, false, nil
	}
	if certFile == "" || keyFile == "" {
		return nil, false, errors.New("browser TLS requires both --tls-cert and --tls-key")
	}
	certificate, err := tls.LoadX509KeyPair(certFile, keyFile)
	if err != nil {
		return nil, false, errors.New("cannot load browser TLS certificate and key")
	}
	browser.TLSConfig = &tls.Config{MinVersion: tls.VersionTLS12, Certificates: []tls.Certificate{certificate}}
	return browser, true, nil
}

func serveBrowser(listener net.Listener, browser *http.Server, tlsEnabled bool) error {
	if tlsEnabled {
		return browser.ServeTLS(listener, "", "")
	}
	return browser.Serve(listener)
}
