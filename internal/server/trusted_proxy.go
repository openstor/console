// Copyright 2026 soulteary. Licensed under the Apache License, Version 2.0.

package server

import (
	"errors"
	"net"
	"net/http"
	"net/netip"
	"strings"
)

// ParseTrustedProxies validates a comma-separated list of literal IP addresses
// and CIDR prefixes. Empty input disables trusted-proxy mode.
func ParseTrustedProxies(raw string) ([]netip.Prefix, error) {
	if raw == "" {
		return nil, nil
	}
	entries := strings.Split(raw, ",")
	prefixes := make([]netip.Prefix, 0, len(entries))
	for _, entry := range entries {
		if entry == "" {
			return nil, errors.New("--trusted-proxy contains an empty entry")
		}
		var prefix netip.Prefix
		if strings.Contains(entry, "/") {
			parsed, err := netip.ParsePrefix(entry)
			if err != nil {
				return nil, errors.New("--trusted-proxy entries must be literal IP addresses or CIDR prefixes")
			}
			prefix = parsed
		} else {
			addr, err := netip.ParseAddr(entry)
			if err != nil || addr.Zone() != "" {
				return nil, errors.New("--trusted-proxy entries must be literal IP addresses or CIDR prefixes")
			}
			prefix = netip.PrefixFrom(addr, addr.BitLen())
		}
		normalized, err := normalizeTrustedPrefix(prefix)
		if err != nil {
			return nil, err
		}
		prefixes = append(prefixes, normalized)
	}
	return prefixes, nil
}

func normalizeTrustedPrefix(prefix netip.Prefix) (netip.Prefix, error) {
	if !prefix.IsValid() || prefix.Addr().Zone() != "" {
		return netip.Prefix{}, errors.New("--trusted-proxy entries must be literal IP addresses or CIDR prefixes")
	}
	prefix = prefix.Masked()
	if prefix.Addr().Is4In6() && prefix.Bits() >= 96 {
		prefix = netip.PrefixFrom(prefix.Addr().Unmap(), prefix.Bits()-96).Masked()
	}
	return prefix, nil
}

func normalizeTrustedPrefixes(prefixes []netip.Prefix) ([]netip.Prefix, error) {
	if len(prefixes) == 0 {
		return nil, nil
	}
	normalized := make([]netip.Prefix, 0, len(prefixes))
	for _, prefix := range prefixes {
		value, err := normalizeTrustedPrefix(prefix)
		if err != nil {
			return nil, err
		}
		normalized = append(normalized, value)
	}
	return normalized, nil
}

func peerAddr(remoteAddr string) (netip.Addr, bool) {
	host, _, err := net.SplitHostPort(remoteAddr)
	if err != nil {
		host = remoteAddr
	}
	addr, err := netip.ParseAddr(host)
	if err != nil {
		return netip.Addr{}, false
	}
	if addr.Zone() != "" {
		addr = addr.WithZone("")
	}
	return addr.Unmap(), true
}

func (s *Server) isTrustedProxy(remoteAddr string) bool {
	if len(s.trustedProxies) == 0 {
		return false
	}
	addr, ok := peerAddr(remoteAddr)
	if !ok {
		return false
	}
	for _, prefix := range s.trustedProxies {
		if prefix.Contains(addr) {
			return true
		}
	}
	return false
}

func hasValidForwardedProto(header http.Header) bool {
	values := header.Values("X-Forwarded-Proto")
	return len(values) == 1 && strings.EqualFold(values[0], "https")
}
