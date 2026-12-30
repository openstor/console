// Copyright 2026 soulteary. Licensed under the Apache License, Version 2.0.

// dashboard provides independent native IAM or OIDC login over HTTPS.
package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"io"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/openstor/dashboard/internal/server"
)

var version = "development"

func main() {
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	if err := run(ctx, os.Args[1:], os.Stdout, os.Stderr); err != nil {
		fmt.Fprintln(os.Stderr, "dashboard:", err)
		os.Exit(1)
	}
}

func run(ctx context.Context, args []string, output, errorOutput io.Writer) error {
	flags := flag.NewFlagSet("dashboard", flag.ContinueOnError)
	flags.SetOutput(errorOutput)
	var opts options
	flags.StringVar(&opts.oidcIssuer, "oidc-issuer", "", "fixed HTTPS identity provider issuer")
	flags.StringVar(&opts.oidcClientID, "oidc-client-id", "", "identity provider client ID")
	flags.StringVar(&opts.oidcCA, "oidc-ca", "", "identity provider PEM CA file")
	flags.StringVar(&opts.oidcSecretFile, "oidc-client-secret-file", "", "private file containing confidential client secret")
	flags.DurationVar(&opts.sessionTTL, "session-ttl", 30*time.Minute, "session lifetime for native and OIDC login (1m to 24h)")
	flags.StringVar(&opts.authMode, "auth-mode", "native", "native IAM or OIDC login (read-only by default)")
	flags.StringVar(&opts.s3URL, "s3-url", "", "fixed HTTPS storage root URL")
	flags.StringVar(&opts.tlsCert, "tls-cert", "", "browser HTTPS certificate PEM")
	flags.StringVar(&opts.tlsKey, "tls-key", "", "browser HTTPS private key PEM")
	flags.StringVar(&opts.trustedProxy, "trusted-proxy", os.Getenv("OPENSTOR_DASHBOARD_TRUSTED_PROXY"), "comma-separated trusted reverse-proxy IP addresses or CIDR prefixes")
	flags.StringVar(&opts.dataDir, "data-dir", "", "writable application data directory (default $HOME/.openstor-dashboard)")
	flags.StringVar(&opts.publicURL, "public-url", "", "browser HTTPS origin")
	flags.StringVar(&opts.address, "address", "127.0.0.1:9090", "literal IP and port for the browser listener")
	flags.StringVar(&opts.s3CA, "s3-ca", "", "S3 PEM CA file")
	flags.StringVar(&opts.adminURL, "admin-url", "", "independent OpenStor management root URL")
	flags.StringVar(&opts.adminCA, "admin-ca", "", "independent management PEM CA file")
	flags.BoolVar(&opts.allowWrites, "allow-writes", false, "enable confirmed storage writes/settings and protocol-protected native IAM changes; OIDC IAM remains read-only")
	flags.BoolVar(&opts.allowSharing, "allow-sharing", false, "enable explicitly requested time-limited download links")
	flags.StringVar(&opts.shareURL, "share-url", "", "S3 root URL reachable by download-link recipients")
	flags.StringVar(&opts.archiveDir, "archive-dir", "", "temporary directory for complete ZIP downloads (default system temporary directory)")
	flags.Int64Var(&opts.maxArchiveSize, "max-archive-size", 5<<30, "maximum source bytes in one archive (1 to 5368709120)")
	flags.Int64Var(&opts.maxUploadSize, "max-upload-size", 1<<30, "maximum file size in bytes (1 to 5368709120)")
	showVersion := flags.Bool("version", false, "print version and exit")
	flags.Usage = func() {
		fmt.Fprintln(errorOutput, "Usage: dashboard --auth-mode native --s3-url URL --public-url URL (--tls-cert FILE --tls-key FILE | --trusted-proxy IP/CIDR,...) [options]\n       dashboard --auth-mode oidc --oidc-issuer URL --oidc-client-id ID --s3-url URL --public-url URL (--tls-cert FILE --tls-key FILE | --trusted-proxy IP/CIDR,...) [options]\n\nA storage dashboard, read-only by default. Native and OIDC modes require HTTPS and independent user sessions; terminate HTTPS directly or configure explicit trusted reverse proxies.")
		flags.PrintDefaults()
	}
	if err := flags.Parse(args); err != nil {
		if errors.Is(err, flag.ErrHelp) {
			return nil
		}
		return errors.New("invalid command options; see --help")
	}
	if *showVersion {
		_, err := fmt.Fprintln(output, "dashboard", version)
		return err
	}
	if flags.NArg() != 0 {
		return errors.New("unexpected positional arguments; see --help")
	}
	if opts.maxUploadSize < 1 || opts.maxUploadSize > 5<<30 {
		return errors.New("--max-upload-size must be between 1 and 5368709120 bytes")
	}
	if opts.maxArchiveSize < 1 || opts.maxArchiveSize > 5<<30 {
		return errors.New("--max-archive-size must be between 1 and 5368709120 bytes")
	}
	if err := validateSessionTTL(opts.sessionTTL); err != nil {
		return err
	}
	if _, err := server.ParseTrustedProxies(opts.trustedProxy); err != nil {
		return err
	}
	if opts.allowSharing && opts.shareURL == "" {
		return errors.New("--allow-sharing requires --share-url for recipients")
	}
	switch opts.authMode {
	case "oidc":
		return runOIDC(ctx, opts, output)
	case "native":
		if opts.oidcIssuer != "" || opts.oidcClientID != "" || opts.oidcCA != "" || opts.oidcSecretFile != "" {
			return errors.New("OIDC options require --auth-mode oidc")
		}
		return runNative(ctx, opts, output)
	default:
		return errors.New("--auth-mode must be native or oidc")
	}
}
