// Copyright 2026 soulteary. Licensed under the Apache License, Version 2.0.

package server

import (
	"net/http"
	"strings"
	"unicode/utf8"

	"github.com/openstor/dashboard/internal/api"
)

func validNativeCredentials(c NativeCredentials) bool {
	return api.ValidIAMAccessKey(c.AccessKey) && len(c.SecretKey) >= 8 && len(c.SecretKey) <= 128 && utf8.ValidString(c.SecretKey) && !strings.ContainsAny(c.SecretKey, "\x00\r\n")
}
func (s *Server) cookieName() string {
	return nativeCookieName
}
func (s *Server) sessionCookie(token string, maxAge int) *http.Cookie {
	return &http.Cookie{Name: s.cookieName(), Value: token, Path: "/", MaxAge: maxAge, HttpOnly: true, Secure: true, SameSite: http.SameSiteLaxMode}
}

func (s *Server) loginPrompt() string {
	if s.oidc != nil {
		return "Sign in with your identity provider."
	}
	return "Sign in with your IAM credentials."
}
