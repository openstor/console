import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import * as React from "react"
import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { Window } from "happy-dom"
import ts from "typescript"
import type { useAuth as useAuthType } from "../../contexts/auth-context"
import type { SiteConfig } from "../../types/config"

const mocksKey = Symbol.for("auth-logout-navigation")
const future = new Date(Date.now() + 3600_000).toISOString()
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
const runtime = {
  adminUrl: config.adminUrl,
  s3Url: config.s3Url,
  stsUrl: config.stsEndpoint,
  sessionDurationSeconds: 3600,
  deploymentId: config.deploymentId,
  region: "us-east-1",
  version: "test",
  capabilities: {},
}

function mockModule(exports: Record<string, string>): string {
  return `data:text/javascript,${encodeURIComponent(
    Object.entries(exports)
      .map(
        ([name, target]) =>
          `export function ${name}(...args) { return globalThis[Symbol.for("auth-logout-navigation")].${target}(...args) }`,
      )
      .join("\n"),
  )}`
}

const configMock = `data:text/javascript,${encodeURIComponent(
  `export const configManager = {
    loadConfig(...args) { return globalThis[Symbol.for("auth-logout-navigation")].loadConfig(...args) },
    loadRuntime(...args) { return globalThis[Symbol.for("auth-logout-navigation")].loadRuntime(...args) },
  }`,
)}`

async function importAuthModule() {
  const source = ts.transpileModule(readFileSync(new URL("../../contexts/auth-context.tsx", import.meta.url), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.ESNext, jsx: ts.JsxEmit.ReactJSX },
  }).outputText
  const rewritten = source
    .replace('from "@/lib/config"', `from "${configMock}"`)
    .replace(
      'from "@/lib/session-kind"',
      `from "${mockModule({ classifyNativeSessionKind: "classifyNativeSessionKind" })}"`,
    )
    .replace('import("@/lib/sts")', `import("${mockModule({ getStsToken: "getStsToken" })}")`)
    .replace(/from "react"/g, `from "${import.meta.resolve("react")}"`)
    .replace(/from "react\/jsx-runtime"/g, `from "${import.meta.resolve("react/jsx-runtime")}"`)
    .replace(
      /from "@\/(lib\/[^"]+)"/g,
      (_statement, path: string) => `from "${new URL(`../../${path}.ts`, import.meta.url).href}"`,
    )
  return (await import(`data:text/javascript,${encodeURIComponent(rewritten)}`)) as {
    AuthProvider: React.ComponentType<{ children: React.ReactNode }>
    useAuth: typeof useAuthType
  }
}

const { AuthProvider, useAuth } = await importAuthModule()

for (const flow of ["403-native", "oidc-dropdown"] as const) {
  test(`${flow} preserves a non-secret offline revocation notice across full-document navigation`, async (t) => {
    const browser = new Window({ url: "https://console.example.com:9001/openstor/console/403/" })
    const globals = {
      window: browser,
      document: browser.document,
      sessionStorage: browser.sessionStorage,
      localStorage: browser.localStorage,
      fetch: async () => {
        throw new Error("offline")
      },
      IS_REACT_ACT_ENVIRONMENT: true,
    }
    const descriptors = Object.keys(globals).map(
      (key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const,
    )
    for (const [key, value] of Object.entries(globals)) {
      Object.defineProperty(globalThis, key, { configurable: true, writable: true, value })
    }
    const navigations: string[] = []
    t.mock.method(browser.location, "assign", (url: string) => navigations.push(url))
    Reflect.set(globalThis, mocksKey, {
      async loadConfig() {
        return config
      },
      async loadRuntime() {
        return runtime
      },
      async getStsToken() {
        return {
          AccessKeyId: "temporary-access",
          SecretAccessKey: "temporary-secret",
          SessionToken: "temporary-token",
          Expiration: new Date(future),
        }
      },
      async classifyNativeSessionKind() {
        return "iam"
      },
    })
    let latest: ReturnType<typeof useAuth> | null = null
    const auth = () => latest as unknown as ReturnType<typeof useAuth>
    function Probe() {
      latest = useAuth()
      return null
    }
    const container = browser.document.createElement("div")
    let root: Root | undefined
    const mount = async () => {
      root = createRoot(container as unknown as Element)
      await act(async () => {
        root!.render(React.createElement(AuthProvider, null, React.createElement(Probe)))
        await new Promise((resolve) => setTimeout(resolve, 0))
      })
      assert.equal(auth().isHydrated, true)
    }
    try {
      await mount()
      if (flow === "403-native") {
        await act(async () => {
          await auth().login({ accessKeyId: "long-term-access", secretAccessKey: "long-term-secret" }, config)
        })
      } else {
        await act(async () => {
          await auth().loginWithStsCredentials({
            AccessKeyId: "oidc-access",
            SecretAccessKey: "oidc-secret",
            SessionToken: "oidc-token",
            Expiration: future,
          })
        })
      }
      assert.equal(auth().isAuthenticated, true)

      let outcome: Awaited<ReturnType<ReturnType<typeof useAuth>["logoutAndRedirect"]>> | undefined
      await act(async () => {
        outcome = await auth().logoutAndRedirect()
      })
      assert.equal(outcome?.revoked, false)
      assert.equal(auth().isAuthenticated, false)
      assert.deepEqual(navigations, ["/openstor/console/auth/login"])
      const handoff = browser.sessionStorage.getItem("openstor.console.logout-revocation-notice")
      assert.equal(handoff, '{"revoked":false}')
      assert.doesNotMatch(handoff ?? "", /secret|token|access|offline/i)

      await act(async () => root?.unmount())
      await mount()
      let notice: ReturnType<ReturnType<typeof useAuth>["consumeLogoutRevocationNotice"]>
      let secondNotice: ReturnType<ReturnType<typeof useAuth>["consumeLogoutRevocationNotice"]>
      await act(async () => {
        notice = auth().consumeLogoutRevocationNotice()
        secondNotice = auth().consumeLogoutRevocationNotice()
      })
      assert.deepEqual(notice!, { revoked: false })
      assert.equal(secondNotice!, null)
      assert.equal(browser.sessionStorage.getItem("openstor.console.logout-revocation-notice"), null)
    } finally {
      await act(async () => root?.unmount())
      for (const [key, descriptor] of descriptors) {
        if (descriptor) Object.defineProperty(globalThis, key, descriptor)
        else Reflect.deleteProperty(globalThis, key)
      }
      await browser.close()
    }
  })
}
