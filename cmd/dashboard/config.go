// Copyright 2026 soulteary. Licensed under the Apache License, Version 2.0.

package main

import (
	"errors"
	"net"
	"net/netip"
	"os"
	"path/filepath"
	"runtime"
	"strconv"
	"time"
)

type options struct {
	oidcIssuer, oidcClientID, oidcCA, oidcSecretFile string
	sessionTTL                                       time.Duration
	authMode, s3URL, tlsCert, tlsKey                 string
	dataDir                                          string
	publicURL, address, s3CA, adminURL, adminCA      string
	shareURL, archiveDir                             string
	allowWrites, allowSharing                        bool
	trustedProxy                                     string
	maxUploadSize, maxArchiveSize                    int64
}

func defaultDataDir() (string, error) {
	homeDir, err := os.UserHomeDir()
	if err != nil || homeDir == "" {
		return "", errors.New("cannot determine the dashboard data directory; use --data-dir")
	}
	return filepath.Join(homeDir, ".openstor-dashboard"), nil
}

func prepareDataDir(explicit string) (string, error) {
	dir := explicit
	if dir == "" {
		var err error
		dir, err = defaultDataDir()
		if err != nil {
			return "", err
		}
	}
	if err := os.MkdirAll(dir, 0700); err != nil {
		return "", errors.New("cannot create the dashboard data directory")
	}
	if runtime.GOOS != "windows" {
		if err := os.Chmod(dir, 0700); err != nil {
			return "", errors.New("cannot secure the dashboard data directory")
		}
	}
	return dir, nil
}

func validateSessionTTL(value time.Duration) error {
	if value < time.Minute || value > 24*time.Hour {
		return errors.New("--session-ttl must be between 1m and 24h")
	}
	return nil
}

func validateNativeAddress(address string) (string, error) {
	host, port, err := net.SplitHostPort(address)
	if err != nil {
		return "", errors.New("--address must be a literal IP and port")
	}
	ip, err := netip.ParseAddr(host)
	if err != nil || ip.Zone() != "" {
		return "", errors.New("--address must be a literal IP and port")
	}
	number, err := strconv.Atoi(port)
	if err != nil || number < 1 || number > 65535 {
		return "", errors.New("--address port must be between 1 and 65535")
	}
	return port, nil
}
