// Copyright 2026 soulteary. Licensed under the Apache License, Version 2.0.

package server

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"

	"github.com/openstor/dashboard/internal/api"
)

type fakeIAMBackend struct {
	*fakeMutationBackend
	reads  atomic.Int32
	writes atomic.Int32
	action func(context.Context, api.IAMActionRequest) (api.IAMActionResult, error)
}

func (b *fakeIAMBackend) IAMUsers(ctx context.Context) (api.IAMUsers, error) {
	b.reads.Add(1)
	return api.IAMUsers{Users: []api.IAMUser{{AccessKey: "alice", Status: "enabled", Policies: []string{"readwrite"}, MemberOf: []string{}}}}, nil
}
func (b *fakeIAMBackend) IAMGroups(context.Context) (api.IAMGroups, error) {
	b.reads.Add(1)
	return api.IAMGroups{Groups: []api.IAMGroup{}}, nil
}
func (b *fakeIAMBackend) IAMServiceAccounts(_ context.Context, user string) (api.IAMServiceAccounts, error) {
	b.reads.Add(1)
	return api.IAMServiceAccounts{User: user, ServiceAccounts: []api.IAMServiceAccount{}}, nil
}
func (b *fakeIAMBackend) IAMPolicies(context.Context) (api.IAMPolicies, error) {
	b.reads.Add(1)
	return api.IAMPolicies{Policies: []api.IAMPolicy{}}, nil
}
func (b *fakeIAMBackend) IAMBindings(_ context.Context, kind, target string) (api.IAMBindings, error) {
	b.reads.Add(1)
	return api.IAMBindings{Kind: kind, Target: target, Policies: []string{}, Revision: strings.Repeat("a", 64), Conditional: true}, nil
}
func (b *fakeIAMBackend) IAMAction(ctx context.Context, args api.IAMActionRequest) (api.IAMActionResult, error) {
	b.writes.Add(1)
	if _, ok := ctx.Deadline(); !ok {
		return api.IAMActionResult{}, errors.New("missing request deadline")
	}
	if b.action != nil {
		return b.action(ctx, args)
	}
	return api.IAMActionResult{Outcome: "confirmed"}, nil
}

func iamServer(t *testing.T, writes bool) (*Server, *fakeIAMBackend, *http.Cookie, sessionReply) {
	t.Helper()
	b := &fakeIAMBackend{fakeMutationBackend: &fakeMutationBackend{fakeBackend: &fakeBackend{}}}
	s := newTestServer(t, b, writes, nil)
	cookie, reply := signIn(t, s)
	return s, b, cookie, reply
}

func TestIAMReadsAndMutationGuards(t *testing.T) {
	s, b, cookie, reply := iamServer(t, false)
	for _, route := range []string{"/api/iam/users", "/api/iam/groups", "/api/iam/policies", "/api/iam/service-accounts?user=alice"} {
		w := jobRequest(s, http.MethodGet, route, "", cookie, "")
		if w.Code != 200 || w.Header().Get("Cache-Control") != "no-store" {
			t.Fatalf("%s: %d %s", route, w.Code, w.Body.String())
		}
		if w := jobRequest(s, http.MethodGet, route, "", nil, ""); w.Code != 401 {
			t.Fatal("anonymous IAM read accepted")
		}
	}
	for _, route := range []string{"/api/iam/users?user=alice", "/api/iam/service-accounts", "/api/iam/service-accounts?user=alice&user=bob", "/api/iam/service-accounts?user=alice&alias=other"} {
		if w := jobRequest(s, http.MethodGet, route, "", cookie, ""); w.Code != 400 {
			t.Fatalf("accepted %s: %d", route, w.Code)
		}
	}
	body := `{"action":"user.disable","user":"alice","confirmTarget":"alice"}`
	if w := jobRequest(s, http.MethodPost, "/api/iam/actions", body, cookie, reply.CSRFToken); w.Code != 403 {
		t.Fatal("read-only IAM write accepted")
	}
	for _, sess := range s.sessions {
		sess.runtime.writer = b
	}
	for _, missing := range []string{"cookie", "origin", "csrf"} {
		r := testRequest(http.MethodPost, "/api/iam/actions", body, cookie)
		r.Header.Set("X-CSRF-Token", reply.CSRFToken)
		switch missing {
		case "cookie":
			r.Header.Del("Cookie")
		case "origin":
			r.Header.Del("Origin")
		case "csrf":
			r.Header.Del("X-CSRF-Token")
		}
		w := httptest.NewRecorder()
		s.ServeHTTP(w, r)
		if w.Code != 401 && w.Code != 403 {
			t.Fatalf("write accepted without %s: %d", missing, w.Code)
		}
	}
	for _, body := range []string{
		`{"action":"user.disable","user":"alice","confirmTarget":"bob"}`,
		`{"action":"user.disable","user":"alice","confirmTarget":"alice","secretKey":"unrelated-secret"}`,
		`{"action":"group.remove-members","group":"team","confirmTarget":"team","members":[]}`,
		`{"action":"service-account.rotate","accessKey":"service","confirmTarget":"service"}`,
		`{"action":"service-account.create","user":"alice","secretKey":"supplied-service-secret","confirmTarget":"alice"}`,
		`{"action":"user.delete","user":"alice","confirmTarget":"alice","alias":"other"}`,
	} {
		if w := jobRequest(s, http.MethodPost, "/api/iam/actions", body, cookie, reply.CSRFToken); w.Code != 400 {
			t.Fatalf("accepted invalid action: %d %s", w.Code, w.Body.String())
		}
	}
	if b.reads.Load() != 4 || b.writes.Load() != 0 {
		t.Fatal("rejected request reached IAM backend")
	}
}

type iamAcknowledgementWriter struct {
	*httptest.ResponseRecorder
	onWrite func()
}

func (w *iamAcknowledgementWriter) Write(body []byte) (int, error) {
	w.onWrite()
	return w.ResponseRecorder.Write(body)
}

func TestIAMResumesReadsBeforeAcknowledgement(t *testing.T) {
	for _, denied := range []bool{false, true} {
		s, b, cookie, reply := iamServer(t, true)
		if denied {
			b.action = func(context.Context, api.IAMActionRequest) (api.IAMActionResult, error) {
				return api.IAMActionResult{}, &api.Error{Status: 403, Code: "AccessDenied", Message: "Denied."}
			}
		}
		w := &iamAcknowledgementWriter{ResponseRecorder: httptest.NewRecorder(), onWrite: func() {
			read := jobRequest(s, http.MethodGet, "/api/iam/service-accounts?user=alice", "", cookie, "")
			if read.Code != http.StatusOK {
				t.Fatalf("read during acknowledgement: %d %s", read.Code, read.Body.String())
			}
		}}
		r := testRequest(http.MethodPost, "/api/iam/actions", `{"action":"user.create","user":"created-user","confirmTarget":"created-user"}`, cookie)
		r.Header.Set("X-CSRF-Token", reply.CSRFToken)
		s.ServeHTTP(w, r)
		if w.Code != http.StatusOK && w.Code != http.StatusForbidden {
			t.Fatalf("unexpected action status: %d %s", w.Code, w.Body.String())
		}
		if len(s.writeSlots) != 0 {
			t.Fatal("write slots leaked")
		}
	}
}

func TestIAMFallbackActionReservesOneWriteSlotAndSanitizesFailures(t *testing.T) {
	for _, test := range []struct {
		name   string
		err    error
		status int
	}{
		{"confirmed", nil, 200},
		{"known-denial", &api.Error{Status: 403, Code: "AccessDenied", Message: "Denied."}, 403},
		{"unknown", &api.Error{Status: 502, Code: "outcome_unknown", Message: "Unknown."}, 502},
		{"untyped", errors.New("upstream secret must not leak"), 502},
	} {
		t.Run(test.name, func(t *testing.T) {
			s, b, cookie, reply := iamServer(t, true)
			b.action = func(_ context.Context, args api.IAMActionRequest) (api.IAMActionResult, error) {
				if len(s.writeSlots) != 1 {
					t.Error("IAM did not reserve one write slot")
				}
				return api.IAMActionResult{Outcome: "confirmed"}, test.err
			}
			w := jobRequest(s, http.MethodPost, "/api/iam/actions", `{"action":"user.create","user":"created-user","confirmTarget":"created-user"}`, cookie, reply.CSRFToken)
			if w.Code != test.status || strings.Contains(w.Body.String(), "secret must not leak") {
				t.Fatalf("unsafe result: %d %s", w.Code, w.Body.String())
			}
			select {
			case <-s.Done():
				t.Fatal("fallback action stopped the shared server")
			default:
			}
			if len(s.writeSlots) != 0 {
				t.Fatal("write slots leaked")
			}
		})
	}
	s, b, cookie, reply := iamServer(t, true)
	s.writeSlots <- struct{}{}
	s.writeSlots <- struct{}{}
	w := jobRequest(s, http.MethodPost, "/api/iam/actions", `{"action":"user.create","user":"created-user","confirmTarget":"created-user"}`, cookie, reply.CSRFToken)
	<-s.writeSlots
	<-s.writeSlots
	if w.Code != 429 || b.writes.Load() != 0 {
		t.Fatalf("busy IAM request dispatched or leaked slot: %d", w.Code)
	}
}
