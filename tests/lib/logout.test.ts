import test from "node:test"
import assert from "node:assert/strict"
import { revokeSelfSession } from "../../lib/logout"
import { clearRootSessionMemory, clearSessionIfCurrent, loadSession, saveSession } from "../../lib/session-store"
import type { SessionScope, StoredSession } from "../../lib/auth-session"
import type { SiteConfig } from "../../types/config"

const future = new Date(Date.now() + 3600_000).toISOString()
const session: StoredSession = {
  AccessKeyId: "ASIAEXAMPLE",
  SecretAccessKey: "temporary-secret-key",
  SessionToken: "temporary-session-token",
  Expiration: future,
  kind: "iam",
  deploymentId: "deployment-a",
  endpoints: {
    adminUrl: "https://console.example.com:9001",
    s3Url: "https://s3.example.com:9000",
    stsUrl: "https://s3.example.com:9000",
  },
}
const config = {
  serverHost: "https://console.example.com:9001",
  adminUrl: "https://console.example.com:9001",
  s3Url: "https://s3.example.com:9000",
  stsEndpoint: "https://s3.example.com:9000",
  deploymentId: "deployment-a",
  version: "test",
  capabilities: {},
  api: { baseURL: "https://console.example.com:9001/openstor/admin/v3" },
  s3: { endpoint: "https://s3.example.com:9000", region: "us-east-1" },
  session: { durationSeconds: 3600 },
  release: { version: "test", date: "" },
} satisfies SiteConfig

test("logout sends one signed exact-self revocation request with temporary credentials", async () => {
  const requests: Request[] = []
  const outcome = await revokeSelfSession(session, config, async (input) => {
    const request = input instanceof Request ? input : new Request(input)
    requests.push(request.clone())
    return new Response(null, { status: 204 })
  })
  assert.deepEqual(outcome, { revoked: true })
  assert.equal(requests.length, 1)
  const request = requests[0]
  assert.equal(request.method, "POST")
  assert.equal(request.url, "https://console.example.com:9001/openstor/admin/v3/revoke-tokens/self")
  assert.match(request.headers.get("authorization") ?? "", /^AWS4-HMAC-SHA256 Credential=ASIAEXAMPLE\//)
  assert.equal(request.headers.get("x-amz-security-token"), "temporary-session-token")
  assert.match(request.headers.get("x-amz-date") ?? "", /^\d{8}T\d{6}Z$/)
  assert.match(request.headers.get("x-amz-content-sha256") ?? "", /^[0-9a-f]{64}$/)
  assert.equal(request.headers.get("x-amz-security-token")?.includes("temporary-secret-key"), false)
})

test("logout reports offline and server revocation failures honestly", async () => {
  const rejected = await revokeSelfSession(session, config, async () => new Response("nope", { status: 503 }))
  assert.equal(rejected.revoked, false)
  assert.match(rejected.error ?? "", /503/)
  const offline = await revokeSelfSession(session, config, async () => {
    throw new Error("network down")
  })
  assert.equal(offline.revoked, false)
  assert.match(offline.error ?? "", /network down/)
})

test("expired logout skips revocation because server expiry is the final bound", async () => {
  let called = false
  const expired = { ...session, Expiration: new Date(Date.now() - 1000).toISOString() }
  const outcome = await revokeSelfSession(expired, config, async () => {
    called = true
    return new Response(null, { status: 204 })
  })
  assert.equal(called, false)
  assert.equal(outcome.revoked, false)
  assert.equal(outcome.skipped, true)
})

test("stale logout completion clears only the matching session and preserves a newer login", () => {
  clearRootSessionMemory()
  const storage = new MapStorage()
  const scope: SessionScope = {
    deploymentId: "deployment-a",
    adminUrl: config.adminUrl,
    s3Url: config.s3Url,
    stsUrl: config.stsEndpoint,
    basePath: "/openstor/console",
  }
  const older = { ...session, AccessKeyId: "older", SessionToken: "older-token", SecretAccessKey: "older-secret" }
  const newer = { ...session, AccessKeyId: "newer", SessionToken: "newer-token", SecretAccessKey: "newer-secret" }
  saveSession(older, scope, storage)
  saveSession(newer, scope, storage)
  assert.equal(clearSessionIfCurrent(older, scope, storage), false)
  assert.deepEqual(loadSession(scope, storage), newer)
  assert.equal(clearSessionIfCurrent(newer, scope, storage), true)
  assert.equal(loadSession(scope, storage), null)
})

class MapStorage implements Storage {
  private values = new Map<string, string>()
  get length() {
    return this.values.size
  }
  clear() {
    this.values.clear()
  }
  getItem(key: string) {
    return this.values.get(key) ?? null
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
