// Copyright 2026 soulteary. Licensed under the Apache License, Version 2.0.

package server

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/openstor/dashboard/internal/api"
)

func runtimeBackendServer(t *testing.T, writes bool, backendFor func(string) api.Backend, configure func(*Config)) *Server {
	t.Helper()
	cfg := Config{
		Alias:       "storage",
		BaseURL:     testOrigin,
		AllowWrites: writes,
		NativeLogin: func(_ context.Context, credentials NativeCredentials) (NativeConnection, error) {
			return NativeConnection{
				Backend:  backendFor(credentials.AccessKey),
				Cleanup:  func() {},
				Verify:   func(context.Context) error { return nil },
				Identity: fmt.Sprintf("%x", sha256.Sum256([]byte(credentials.AccessKey))),
			}, nil
		},
	}
	if configure != nil {
		configure(&cfg)
	}
	s, err := New(cfg)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		_ = s.Close()
		ctx, cancel := context.WithTimeout(context.Background(), time.Second)
		defer cancel()
		_ = s.Wait(ctx)
	})
	return s
}

func TestSessionRuntimeRetainsItsStorageConnection(t *testing.T) {
	first := &fakeBackend{list: func(context.Context) ([]api.Bucket, error) {
		return []api.Bucket{{Name: "first-user"}}, nil
	}, open: func(context.Context, string, string) (api.Object, error) {
		return api.Object{}, &api.Error{Status: 403, Code: "first-user-denied", Message: "First user denied."}
	}}
	second := &fakeBackend{list: func(context.Context) ([]api.Bucket, error) {
		return []api.Bucket{{Name: "second-user"}}, nil
	}}
	s := runtimeBackendServer(t, false, func(user string) api.Backend {
		if user == "alice" {
			return first
		}
		return second
	}, nil)
	firstCookie, firstReply := signInAs(t, s, "alice")
	secondCookie, _ := signInAs(t, s, "bob")
	for _, tc := range []struct {
		cookie *http.Cookie
		want   string
	}{{firstCookie, "first-user"}, {secondCookie, "second-user"}} {
		w := httptest.NewRecorder()
		s.ServeHTTP(w, testRequest(http.MethodGet, "/api/buckets", "", tc.cookie))
		if w.Code != 200 || !strings.Contains(w.Body.String(), tc.want) {
			t.Fatalf("wrong connection: %d %s", w.Code, w.Body.String())
		}
	}
	w := httptest.NewRecorder()
	s.ServeHTTP(w, testRequest(http.MethodGet, "/api/download?bucket=bucket&key=object", "", firstCookie))
	if w.Code != 403 || !strings.Contains(w.Body.String(), "first-user-denied") {
		t.Fatalf("download used another identity: %d %s", w.Code, w.Body.String())
	}
	logout := testRequest(http.MethodPost, "/api/logout", "", firstCookie)
	logout.Header.Set("X-CSRF-Token", firstReply.CSRFToken)
	s.ServeHTTP(httptest.NewRecorder(), logout)
	w = httptest.NewRecorder()
	s.ServeHTTP(w, testRequest(http.MethodGet, "/api/buckets", "", secondCookie))
	if w.Code != 200 || !strings.Contains(w.Body.String(), "second-user") {
		t.Fatal("logout revoked another session")
	}
}

func TestSessionRuntimeRetainsItsWriteGate(t *testing.T) {
	backend := &fakeFeatureBackend{fakeMutationBackend: &fakeMutationBackend{fakeBackend: &fakeBackend{}}}
	readOnly := newTestServer(t, backend, false, nil)
	cookie, reply := signIn(t, readOnly)
	w := httptest.NewRecorder()
	readOnly.ServeHTTP(w, testRequest(http.MethodGet, "/api/session", "", cookie))
	if !strings.Contains(w.Body.String(), `"readOnly":true`) {
		t.Fatal("read-only session lost its gate")
	}
	if w := jobRequest(readOnly, http.MethodPost, "/api/buckets/create", `{"bucket":"runtime-bucket"}`, cookie, reply.CSRFToken); w.Code != 403 {
		t.Fatal("read-only session gained writes")
	}
	writable := newTestServer(t, backend, true, nil)
	writableCookie, writableReply := signIn(t, writable)
	if w := jobRequest(writable, http.MethodPost, "/api/buckets/create", `{"bucket":"runtime-bucket"}`, writableCookie, writableReply.CSRFToken); w.Code != 200 {
		t.Fatalf("writable session lost writes: %s", w.Body.String())
	}
}

func TestDeletionUsesOwningSessionRuntime(t *testing.T) {
	first := &fakeMutationBackend{fakeBackend: &fakeBackend{}}
	second := &fakeMutationBackend{fakeBackend: &fakeBackend{}}
	s := runtimeBackendServer(t, true, func(user string) api.Backend {
		if user == "alice" {
			return first
		}
		return second
	}, nil)
	cookie, reply := signInAs(t, s, "alice")
	planned := jobResponse(t, jobRequest(s, http.MethodPost, "/api/deletions/plan", `{"bucket":"bucket","keys":["a","b"]}`, cookie, reply.CSRFToken), 200)
	otherCookie, otherReply := signInAs(t, s, "bob")
	confirm, err := json.Marshal(map[string]string{"confirmToken": planned.ConfirmToken})
	if err != nil {
		t.Fatal(err)
	}
	if w := jobRequest(s, http.MethodPost, "/api/deletions/"+planned.ID+"/execute", string(confirm), otherCookie, otherReply.CSRFToken); w.Code != 404 {
		t.Fatalf("another session accessed deletion plan: %d", w.Code)
	}
	jobResponse(t, jobRequest(s, http.MethodPost, "/api/deletions/"+planned.ID+"/execute", string(confirm), cookie, reply.CSRFToken), 202)
	final := waitJob(t, s, planned.ID, cookie)
	if final.Status != "succeeded" || final.Completed != 2 {
		t.Fatalf("unexpected deletion result: %+v", final)
	}
	if first.writes.Load() != 2 || second.writes.Load() != 0 {
		t.Fatal("background deletion used another session's connection")
	}
}

func TestPreferencesFollowSessionRuntime(t *testing.T) {
	dir := t.TempDir()
	identityBob := fmt.Sprintf("%x", sha256.Sum256([]byte("bob")))
	bobStore, err := newPreferenceStore(dir, identityBob)
	if err != nil {
		t.Fatal(err)
	}
	if err := bobStore.save(userPreferences{Language: "en"}); err != nil {
		t.Fatal(err)
	}
	s := newTestServer(t, &fakeBackend{}, false, func(c *Config) { c.DataDir = dir })
	firstCookie, _ := signInAs(t, s, "alice")
	secondCookie, _ := signInAs(t, s, "bob")
	for _, tc := range []struct {
		cookie   *http.Cookie
		language string
	}{{firstCookie, "zh"}, {secondCookie, "en"}} {
		w := httptest.NewRecorder()
		s.ServeHTTP(w, testRequest(http.MethodGet, "/api/preferences", "", tc.cookie))
		if w.Code != 200 || !strings.Contains(w.Body.String(), `"language":"`+tc.language+`"`) {
			t.Fatalf("preferences crossed sessions: %d %s", w.Code, w.Body.String())
		}
	}
}
