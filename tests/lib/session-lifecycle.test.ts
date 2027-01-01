import test from "node:test"
import assert from "node:assert/strict"
import {
  clearRootSessionMemory,
  clearSession,
  clearSessionIfCurrent,
  getRootSessionMemory,
  isSessionCurrent,
  loadSession,
  readSessionStorageSecrets,
  saveSession,
  sessionStorageKey,
} from "../../lib/session-store"
import type { SessionScope, StoredSession } from "../../lib/auth-session"
import { isValidCredentials } from "../../lib/auth-session"
import { classifyNativeSessionKind } from "../../lib/session-kind"

class MemoryStorage implements Storage {
  private values = new Map<string, string>()
  get length() {
    return this.values.size
  }
  clear() {
    this.values.clear()
  }
  getItem(key: string) {
    return this.values.has(key) ? this.values.get(key)! : null
  }
  key(index: number) {
    return Array.from(this.values.keys())[index] ?? null
  }
  removeItem(key: string) {
    this.values.delete(key)
  }
  setItem(key: string, value: string) {
    this.values.set(key, String(value))
  }
}

const future = new Date(Date.now() + 3600_000).toISOString()
const scope: SessionScope = {
  deploymentId: "deployment-a",
  adminUrl: "https://console.example.com:9001",
  s3Url: "https://s3.example.com:9000",
  stsUrl: "https://s3.example.com:9000",
  basePath: "/openstor/console",
}

function session(kind: StoredSession["kind"], id = "session-1"): StoredSession {
  return {
    AccessKeyId: `access-${id}`,
    SecretAccessKey: `secret-${id}`,
    SessionToken: `token-${id}`,
    Expiration: future,
    kind,
    deploymentId: scope.deploymentId,
    endpoints: { adminUrl: scope.adminUrl, s3Url: scope.s3Url, stsUrl: scope.stsUrl },
  }
}

test("root temporary credentials stay memory-only and are cleared by document reload", () => {
  clearRootSessionMemory()
  const sessionStorage = new MemoryStorage()
  const localStorage = new MemoryStorage()
  const root = session("root")
  saveSession(root, scope, sessionStorage, Date.now())
  assert.equal(localStorage.length, 0)
  assert.equal(sessionStorage.length, 0)
  assert.deepEqual(loadSession(scope, sessionStorage), root)

  // A full document reload instantiates a fresh module and clears root memory.
  clearRootSessionMemory()
  assert.equal(loadSession(scope, sessionStorage), null)
  assert.equal(isValidCredentials(root, Date.parse(root.Expiration!) + 1), false)
})

test("IAM and OIDC temporary sessions use sessionStorage only and restore with full scope", () => {
  clearRootSessionMemory()
  for (const kind of ["iam", "oidc"] as const) {
    const sessionStorage = new MemoryStorage()
    const localStorage = new MemoryStorage()
    const value = session(kind, kind)
    saveSession(value, scope, sessionStorage, Date.now())
    assert.equal(localStorage.length, 0)
    assert.equal(localStorage.getItem("auth.credentials"), null)
    assert.equal(localStorage.getItem("auth.permanent"), null)
    assert.equal(sessionStorage.length, 1)
    assert.ok(sessionStorage.getItem(sessionStorageKey(scope))?.includes(value.SecretAccessKey!))
    assert.deepEqual(loadSession(scope, sessionStorage), value)
    assert.equal(isSessionCurrent(value, scope, sessionStorage), true)
    assert.equal(readSessionStorageSecrets(localStorage).length, 0)
  }
})

test("malformed, expired, deployment-mismatched and root records in sessionStorage are rejected and removed", () => {
  clearRootSessionMemory()
  const storage = new MemoryStorage()
  const key = sessionStorageKey(scope)

  storage.setItem(key, "{not-json")
  assert.equal(loadSession(scope, storage), null)
  assert.equal(storage.getItem(key), null)

  const expired = { ...session("iam"), Expiration: new Date(Date.now() - 1000).toISOString() }
  storage.setItem(key, JSON.stringify(expired))
  assert.equal(loadSession(scope, storage), null)
  assert.equal(storage.getItem(key), null)

  storage.setItem(key, JSON.stringify(session("iam")))
  assert.equal(loadSession({ ...scope, deploymentId: "deployment-b" }, storage), null)
  assert.equal(storage.getItem(key), null)

  storage.setItem(key, JSON.stringify(session("root")))
  assert.equal(loadSession(scope, storage), null)
  assert.equal(storage.getItem(key), null)
  assert.equal(getRootSessionMemory(), null)
})

test("stale session cleanup compares the complete session identity and preserves newer logins", () => {
  clearRootSessionMemory()
  const storage = new MemoryStorage()
  const oldSession = session("iam", "old")
  const newSession = session("iam", "new")
  saveSession(oldSession, scope, storage, Date.now())
  saveSession(newSession, scope, storage, Date.now())
  assert.equal(clearSessionIfCurrent(oldSession, scope, storage), false)
  assert.deepEqual(loadSession(scope, storage), newSession)
  assert.equal(clearSessionIfCurrent(newSession, scope, storage), true)
  assert.equal(loadSession(scope, storage), null)

  const rootOld = session("root", "root-old")
  saveSession(rootOld, scope, storage, Date.now())
  saveSession(newSession, scope, storage, Date.now())
  assert.equal(clearSessionIfCurrent(rootOld, scope, storage), false)
  assert.deepEqual(loadSession(scope, storage), newSession)
  clearSession(scope, storage)
})

test("native session classification keeps root memory-only and classifies IAM/service sessions as IAM", async () => {
  const credentials = {
    AccessKeyId: "temp-access",
    SecretAccessKey: "temp-secret",
    SessionToken: "temp-token",
    Expiration: new Date(Date.now() + 60_000),
  }
  const config = { adminUrl: "https://console.example.com:9001", region: "us-east-1" }
  const rootKind = await classifyNativeSessionKind(credentials, config, async () => Response.json({ kind: "root" }))
  assert.equal(rootKind, "root")
  const iamKind = await classifyNativeSessionKind(credentials, config, async () => Response.json({ kind: "iam" }))
  assert.equal(iamKind, "iam")
  const serviceKind = await classifyNativeSessionKind(credentials, config, async () =>
    Response.json({ kind: "service" }),
  )
  assert.equal(serviceKind, "iam")
  const failedKind = await classifyNativeSessionKind(credentials, config, async () => {
    throw new Error("offline")
  })
  assert.equal(failedKind, "unclassified")
})

test("clearSessionIfCurrent clears an expired stored session of the same identity so expiry notice can fire", () => {
  const storage = new MemoryStorage()
  const expiring = session("iam", "expiring-session")
  saveSession(expiring, scope, storage)
  const atExpiry = Date.parse(expiring.Expiration!) + 1000
  assert.equal(clearSessionIfCurrent(expiring, scope, storage, atExpiry), true)
  assert.equal(storage.getItem(sessionStorageKey(scope)), null)
})

test("clearSessionIfCurrent clears matching root memory session without requiring sessionStorage", () => {
  const storage = new MemoryStorage()
  const rootA = session("root", "root-A")
  saveSession(rootA, scope, storage)
  assert.equal(storage.length, 0)
  assert.equal(clearSessionIfCurrent(rootA, scope, storage), true)
  assert.equal(getRootSessionMemory(), null)
})

test("clearSessionIfCurrent never wipes a newer root memory session when target mismatches or clearing storage", () => {
  const storage = new MemoryStorage()
  const rootOld = session("root", "root-old")
  const rootNew = session("root", "root-new")
  saveSession(rootOld, scope, storage)
  saveSession(rootNew, scope, storage)
  assert.equal(clearSessionIfCurrent(rootOld, scope, storage), false)
  assert.deepEqual(getRootSessionMemory(), rootNew)

  const iamA = session("iam", "iam-A")
  storage.setItem(sessionStorageKey(scope), JSON.stringify(iamA))
  assert.equal(clearSessionIfCurrent(iamA, scope, storage), true)
  assert.equal(storage.getItem(sessionStorageKey(scope)), null)
  assert.deepEqual(getRootSessionMemory(), rootNew)
  clearRootSessionMemory()
})
