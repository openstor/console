import test, { type TestContext } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import * as React from "react"
import { act } from "react"
import { createRoot } from "react-dom/client"
import { Window } from "happy-dom"
import ts from "typescript"
import { classifyNativeSessionKind } from "../../lib/session-kind"
import { saveSession, clearRootSessionMemory, loadSession } from "../../lib/session-store"
import type { SessionScope, StoredSession } from "../../lib/auth-session"
import type {
  PermissionsProvider as PermissionsProviderType,
  usePermissions as usePermissionsType,
} from "../../hooks/use-permissions"

const mocksKey = Symbol.for("session-classification-permissions")
const future = new Date(Date.now() + 3600_000).toISOString()
const scope: SessionScope = {
  deploymentId: "deployment-a",
  adminUrl: "https://console.example.com:9001",
  s3Url: "https://s3.example.com:9000",
  stsUrl: "https://s3.example.com:9000",
  basePath: "/openstor/console",
}
const credentials = {
  AccessKeyId: "temporary-access",
  SecretAccessKey: "temporary-secret",
  SessionToken: "temporary-token",
  Expiration: future,
}

async function importPermissionsModule(): Promise<{
  PermissionsProvider: typeof PermissionsProviderType
  usePermissions: typeof usePermissionsType
}> {
  const source = ts.transpileModule(readFileSync(new URL("../../hooks/use-permissions.tsx", import.meta.url), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.ESNext, jsx: ts.JsxEmit.ReactJSX },
  }).outputText
  const authMock = `data:text/javascript,${encodeURIComponent(
    `export function useAuth() { return globalThis[Symbol.for("session-classification-permissions")].auth }`,
  )}`
  const apiMock = `data:text/javascript,${encodeURIComponent(
    `export function useApiOptional() { return globalThis[Symbol.for("session-classification-permissions")].api }`,
  )}`
  const rewritten = source
    .replace('from "@/contexts/auth-context"', `from "${authMock}"`)
    .replace('from "@/contexts/api-context"', `from "${apiMock}"`)
    .replace(/from "react"/g, `from "${import.meta.resolve("react")}"`)
    .replace(/from "react\/jsx-runtime"/g, `from "${import.meta.resolve("react/jsx-runtime")}"`)
    .replace(
      /from "@\/(lib\/[^"]+)"/g,
      (_statement, path: string) => `from "${new URL(`../../${path}.ts`, import.meta.url).href}"`,
    )
  return (await import(`data:text/javascript,${encodeURIComponent(rewritten)}`)) as {
    PermissionsProvider: typeof PermissionsProviderType
    usePermissions: typeof usePermissionsType
  }
}

const { PermissionsProvider, usePermissions } = await importPermissionsModule()

function session(kind: StoredSession["kind"]): StoredSession {
  return {
    ...credentials,
    kind,
    deploymentId: scope.deploymentId,
    endpoints: { adminUrl: scope.adminUrl, s3Url: scope.s3Url, stsUrl: scope.stsUrl },
  }
}

async function assertProviderAdmin(
  t: TestContext,
  kind: StoredSession["kind"],
  expected: boolean,
  policyDocument: Record<string, unknown> = { Version: "2012-10-17", Statement: [] },
  expectedCanAccessUsers = expected,
) {
  const browser = new Window()
  const globals = { window: browser, document: browser.document, IS_REACT_ACT_ENVIRONMENT: true }
  const descriptors = Object.keys(globals).map(
    (key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const,
  )
  for (const [key, value] of Object.entries(globals)) {
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value })
  }
  const currentSession = session(kind)
  const auth = {
    session: currentSession,
    credentials: currentSession,
    isAuthenticated: true,
    isAdmin: false,
    setIsAdmin(value: boolean) {
      auth.isAdmin = value
    },
  }
  const api = {
    async get() {
      return { Policy: policyDocument }
    },
  }
  Reflect.set(globalThis, mocksKey, { auth, api })
  let latest: ReturnType<typeof usePermissions> | null = null
  function PermissionProbe() {
    latest = usePermissions()
    return null
  }
  const container = browser.document.createElement("div")
  const root = createRoot(container as unknown as Element)
  try {
    await act(async () => {
      root.render(React.createElement(PermissionsProvider, null, React.createElement(PermissionProbe)))
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    const current = latest as unknown as ReturnType<typeof usePermissions>
    assert.ok(current)
    assert.equal(current.hasResolvedAdmin, true)
    assert.equal(current.hasFetchedPolicy, true)
    assert.equal(current.isAdmin, expected)
    assert.equal(current.canAccessPath("/users"), expectedCanAccessUsers)
  } finally {
    await act(async () => root.unmount())
    for (const [key, descriptor] of descriptors) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else Reflect.deleteProperty(globalThis, key)
    }
    await browser.close()
  }
}

const classificationCases: Array<{
  name: string
  credentials?: Partial<typeof credentials>
  fetcher: typeof fetch
}> = [
  { name: "offline", fetcher: async () => Promise.reject(new Error("offline")) },
  { name: "non-OK", fetcher: async () => Response.json({ kind: "root" }, { status: 503 }) },
  { name: "malformed JSON", fetcher: async () => new Response("{", { status: 200 }) },
  { name: "malformed kind", fetcher: async () => Response.json({ kind: 42 }) },
  { name: "unknown kind", fetcher: async () => Response.json({ kind: "owner" }) },
  {
    name: "missing fields",
    credentials: { AccessKeyId: "temporary-access" },
    fetcher: async () => {
      throw new Error("classification must not be requested")
    },
  },
]

for (const item of classificationCases) {
  test(`${item.name} native classification is unclassified and non-admin through PermissionsProvider`, async (t) => {
    const kind = await classifyNativeSessionKind(
      { ...credentials, ...item.credentials },
      { adminUrl: scope.adminUrl, region: "us-east-1" },
      item.fetcher,
    )
    assert.equal(kind, "unclassified")
    await assertProviderAdmin(t, kind, false)
  })
}

test("an unclassified session never receives admin status from policy responses", async (t) => {
  await assertProviderAdmin(
    t,
    "unclassified",
    false,
    {
      Version: "2012-10-17",
      Statement: [{ Effect: "Allow", Action: ["admin:*"], Resource: ["*"] }],
    },
    true,
  )
})

test("only an exact root classification grants admin through PermissionsProvider", async (t) => {
  const kind = await classifyNativeSessionKind(
    credentials,
    { adminUrl: scope.adminUrl, region: "us-east-1" },
    async () => Response.json({ kind: "root" }),
  )
  assert.equal(kind, "root")
  await assertProviderAdmin(t, kind, true)
})

test("root and IAM admin sessions populate userInfo, normalize Buckets, and set isOwner only for root", async () => {
  const runProbe = async (
    kind: StoredSession["kind"],
    accountInfoPayload: Record<string, unknown>,
    check: (ctx: ReturnType<typeof usePermissions>) => Promise<void> | void,
  ) => {
    const browser = new Window()
    const globals = { window: browser, document: browser.document, IS_REACT_ACT_ENVIRONMENT: true }
    const descriptors = Object.keys(globals).map(
      (key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const,
    )
    for (const [key, value] of Object.entries(globals)) {
      Object.defineProperty(globalThis, key, { configurable: true, writable: true, value })
    }
    const currentSession = session(kind)
    const auth = {
      session: currentSession,
      credentials: currentSession,
      isAuthenticated: true,
      isAdmin: false,
      setIsAdmin(value: boolean) {
        auth.isAdmin = value
      },
    }
    const api = {
      async get() {
        return accountInfoPayload
      },
    }
    Reflect.set(globalThis, mocksKey, { auth, api })
    let latest: ReturnType<typeof usePermissions> | null = null
    function PermissionProbe() {
      latest = usePermissions()
      return null
    }
    const container = browser.document.createElement("div")
    const root = createRoot(container as unknown as Element)
    try {
      await act(async () => {
        root.render(React.createElement(PermissionsProvider, null, React.createElement(PermissionProbe)))
        await new Promise((resolve) => setTimeout(resolve, 0))
      })
      assert.ok(latest)
      await check(latest)
    } finally {
      await act(async () => root.unmount())
      for (const [key, descriptor] of descriptors) {
        if (descriptor) Object.defineProperty(globalThis, key, descriptor)
        else Reflect.deleteProperty(globalThis, key)
      }
      await browser.close()
    }
  }

  await runProbe(
    "root",
    {
      AccountName: "root-sts-key",
      Policy: {},
      Buckets: [{ name: "data", size: 2048, created: "2026-01-01T00:00:00Z", access: { read: true, write: true } }],
    },
    async (ctx) => {
      assert.equal(ctx.isAdmin, true)
      assert.equal(ctx.userInfo?.account_name, "root-sts-key")
      assert.equal(Array.isArray(ctx.userInfo?.buckets), true)
      assert.equal((ctx.userInfo?.buckets as Array<{ name: string }>)[0]?.name, "data")
      assert.equal(ctx.canCapability("objects.forceCleanup", { bucket: "data", objectKey: "prefix/" }), true)
      assert.equal(await ctx.checkCapability("objects.forceCleanup", { bucket: "data", objectKey: "prefix/" }), true)
    },
  )

  await runProbe(
    "iam",
    {
      AccountName: "alice-admin",
      Policy: { Version: "2012-10-17", Statement: [{ Effect: "Allow", Action: ["admin:*"], Resource: ["*"] }] },
      Buckets: null,
    },
    async (ctx) => {
      assert.equal(ctx.isAdmin, true)
      assert.equal(ctx.userInfo?.account_name, "alice-admin")
      assert.deepEqual(ctx.userInfo?.buckets, [])
      assert.equal(ctx.canCapability("objects.forceCleanup", { bucket: "data", objectKey: "prefix/" }), false)
      assert.equal(await ctx.checkCapability("objects.forceCleanup", { bucket: "data", objectKey: "prefix/" }), false)
    },
  )
})

test("unclassified sessions remain memory-only", () => {
  clearRootSessionMemory()
  const storage = new MemoryStorage()
  saveSession(session("unclassified"), scope, storage)
  assert.equal(storage.length, 0)
  assert.equal(loadSession(scope, storage)?.kind, "unclassified")
  clearRootSessionMemory()
  assert.equal(loadSession(scope, storage), null)
})

class MemoryStorage implements Storage {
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
