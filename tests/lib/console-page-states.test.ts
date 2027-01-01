import test, { type TestContext } from "node:test"
import assert from "node:assert/strict"
import { existsSync, readFileSync } from "node:fs"
import * as React from "react"
import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { Window } from "happy-dom"
import ts from "typescript"

const mocksKey = Symbol.for("console-page-states")
type DiagnosticValue = Record<string, unknown> | null
type Deferred<T> = {
  promise: Promise<T>
  resolve: (value: T) => void
  reject: (reason: Error) => void
}
type DiagnosticRequest = {
  signal: AbortSignal
  options?: { suppress403Redirect?: boolean }
  storageSignal?: AbortSignal
  usageSignal?: AbortSignal
  system: Deferred<DiagnosticValue>
  storage: Deferred<DiagnosticValue>
  usage: Deferred<DiagnosticValue>
}
type Diagnostics = ReturnType<typeof createDiagnostics>
type Runtime = {
  router: { replace: (path: string) => void }
  dashboardRoute: () => { route: string | null; isReady: boolean }
  auth: {
    logoutAndRedirect: () => void
    loginWithStsCredentials: () => Promise<void>
    isAuthenticated: boolean
  }
  message: { error: (value: string) => void; success: (value: string) => void }
  system: Diagnostics["useSystem"]
  consumeOidcCallbackFragment: () => null
}
const runtime: Runtime = {
  router: { replace() {} },
  dashboardRoute: () => ({ route: "/status/", isReady: true }),
  auth: {
    logoutAndRedirect() {},
    loginWithStsCredentials: async () => {},
    isAuthenticated: false,
  },
  message: { error() {}, success() {} },
  system: () => {
    throw new Error("diagnostics not configured")
  },
  consumeOidcCallbackFragment: () => null,
}
Reflect.set(globalThis, mocksKey, runtime)

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void
  let reject!: (reason: Error) => void
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise
    reject = rejectPromise
  })
  return { promise, resolve, reject }
}

function createDiagnostics() {
  const requests: DiagnosticRequest[] = []
  let current: DiagnosticRequest | undefined
  const api = {
    getSystemInfo(signal: AbortSignal, options?: { suppress403Redirect?: boolean }) {
      current = { signal, options, system: deferred(), storage: deferred(), usage: deferred() }
      requests.push(current)
      return current.system.promise
    },
    getStorageInfo(signal: AbortSignal) {
      if (!current) throw new Error("system request must be created first")
      current.storageSignal = signal
      return current.storage.promise
    },
    getDataUsageInfo(signal: AbortSignal) {
      if (!current) throw new Error("system request must be created first")
      current.usageSignal = signal
      return current.usage.promise
    },
  }
  return { requests, useSystem: () => api }
}

function dataModule(source: string): string {
  return `data:text/javascript,${encodeURIComponent(source)}`
}

function reactModule(source: string): string {
  return dataModule(`import * as React from "${import.meta.resolve("react")}";\n${source}`)
}

const mocks: Record<string, string> = {
  "react-i18next": reactModule("export const useTranslation = () => ({ t: (key) => key });"),
  "next/navigation": reactModule(
    `export const useRouter = () => globalThis[Symbol.for("console-page-states")].router;`,
  ),
  "@/hooks/use-first-accessible-dashboard-route": reactModule(
    `export const useFirstAccessibleDashboardRoute = () => globalThis[Symbol.for("console-page-states")].dashboardRoute();`,
  ),
  "@/contexts/auth-context": reactModule(
    `export const useAuth = () => globalThis[Symbol.for("console-page-states")].auth;`,
  ),
  "@/lib/feedback/message": reactModule(
    `export const useMessage = () => globalThis[Symbol.for("console-page-states")].message;`,
  ),
  "@/hooks/use-system": reactModule(
    `export const useSystem = () => globalThis[Symbol.for("console-page-states")].system();`,
  ),
  "@/lib/dashboard-route-meta": reactModule(`export const DASHBOARD_ROUTE_FALLBACK = "/";`),
  "@/lib/routes": reactModule(`export const getBasePath = () => "/openstor/console";`),
  "@/lib/theme/manifest": reactModule(`export const getThemeManifest = () => ({ brand: { name: "OpenStor" } });`),
  "@/lib/oidc": reactModule(
    `export const consumeOidcCallbackFragment = (...args) => globalThis[Symbol.for("console-page-states")].consumeOidcCallbackFragment(...args);`,
  ),
  "@/components/ui/button": reactModule(`
    export function Button({ children, variant, size, render, ...props }) {
      void variant; void size;
      if (render) return React.cloneElement(render, props, children);
      return React.createElement("button", props, children);
    }
  `),
  "@/components/ui/spinner": reactModule(`
    export function Spinner({ children, ...props }) {
      void children;
      return React.createElement("svg", { ...props, "data-spinner": "true" });
    }
  `),
  "@/components/ui/alert": reactModule(`
    export const Alert = ({ children, variant, ...props }) => React.createElement("div", { ...props, role: "alert", "data-variant": variant }, children);
    export const AlertDescription = ({ children, ...props }) => React.createElement("div", props, children);
  `),
  "@/components/page": reactModule(`export const Page = ({ children }) => React.createElement("div", null, children);`),
  "@/components/page-header": reactModule(`
    export const PageHeader = ({ title, description, actions }) => React.createElement("header", null,
      React.createElement("h1", null, title), React.createElement("p", null, description), actions);
  `),
  "@/components/ui/input": reactModule(`export const Input = (props) => React.createElement("input", props);`),
  "@/components/ui/input-group": reactModule(`
    export const InputGroup = ({ children, ...props }) => React.createElement("div", props, children);
    export const InputGroupAddon = ({ children, align, ...props }) => { void align; return React.createElement("div", props, children); };
    export const InputGroupInput = (props) => React.createElement("input", props);
    export const InputGroupButton = ({ children, variant, size, ...props }) => {
      void variant; void size;
      return React.createElement("button", { ...props, "data-input-group-button": "true" }, children);
    };
  `),
  "@/components/ui/field": reactModule(`
    export const Field = ({ children }) => React.createElement("div", null, children);
    export const FieldContent = ({ children }) => React.createElement("div", null, children);
    export const FieldLabel = (props) => React.createElement("label", props);
  `),
  "@/components/theme-switcher": reactModule(`export const ThemeSwitcher = () => null;`),
  "@/components/language-switcher": reactModule(`export const LanguageSwitcher = () => null;`),
  "@/components/theme/logo": reactModule(`export const ThemeLogo = () => null;`),
  "@/components/auth/heroes/hero-static": reactModule(`export const AuthHeroStatic = () => null;`),
  "@remixicon/react": reactModule(`
    export const RiArrowLeftLine = () => null;
    export const RiRefreshLine = () => null;
    export const RiEyeLine = () => null;
    export const RiEyeOffLine = () => null;
  `),
}

async function importTsx(path: string) {
  const source = ts.transpileModule(readFileSync(path, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.ESNext, jsx: ts.JsxEmit.ReactJSX },
  }).outputText
  const rewritten = source.replace(/from "([^"]+)"/g, (_statement, name: string) => {
    if (name === "react" || name === "react/jsx-runtime") return `from "${import.meta.resolve(name)}"`
    const mock = mocks[name]
    if (!mock) throw new Error(`Missing mock for ${name} in ${path}`)
    return `from "${mock}"`
  })
  return import(dataModule(rewritten))
}

const { default: HomePage } = await importTsx("app/(dashboard)/page.tsx")
const { default: ForbiddenPage } = await importTsx("app/(dashboard)/403/page.tsx")
const { default: RunningStatusPage } = await importTsx("app/(dashboard)/status/page.tsx")
const { LoginForm } = await importTsx("components/auth/login-form.tsx")
const { AuthHeroStatic } = await importTsx("components/auth/heroes/hero-static.tsx")
const { default: OidcCallbackPage } = await importTsx("app/(auth)/auth/oidc-callback/page.tsx")

async function mount(t: TestContext, element: React.ReactElement) {
  const browser = new Window({ url: "https://console.example.test/openstor/console/status/" })
  const globals = { window: browser, document: browser.document, IS_REACT_ACT_ENVIRONMENT: true }
  const descriptors = Object.keys(globals).map(
    (key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const,
  )
  for (const [key, value] of Object.entries(globals)) {
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value })
  }
  const container = browser.document.createElement("div")
  browser.document.body.appendChild(container)
  const root: Root = createRoot(container as unknown as Element)
  const unmounted = false
  t.after(async () => {
    if (!unmounted) await act(async () => root.unmount())
    await browser.happyDOM.close()
    for (const [key, descriptor] of descriptors) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else Reflect.deleteProperty(globalThis, key)
    }
  })
  await act(async () => root.render(element))
  return { browser, container, root }
}

function assertClasses(element: unknown, classes: string[]) {
  const target = element as { classList: { contains(token: string): boolean }; tagName: string } | null | undefined
  assert.ok(target, "expected element to exist")
  for (const className of classes) {
    assert.ok(target.classList.contains(className), `${target.tagName} is missing .${className}`)
  }
}

async function settle(
  request: DiagnosticRequest,
  values: { system: DiagnosticValue | Error; storage: DiagnosticValue | Error; usage: DiagnosticValue | Error },
) {
  await act(async () => {
    for (const [key, value] of Object.entries(values) as [keyof typeof values, DiagnosticValue | Error][]) {
      if (value instanceof Error) request[key].reject(value)
      else request[key].resolve(value)
    }
    await Promise.allSettled([request.system.promise, request.storage.promise, request.usage.promise])
    await Promise.resolve()
  })
}

function refreshButton(container: unknown): HTMLButtonElement {
  const button = [...(container as Element).querySelectorAll("button")].find(
    (candidate) => candidate.textContent === "Refresh",
  )
  assert.ok(button)
  return button as HTMLButtonElement
}

test("redirecting home exposes a reduced-motion-aware loading status", async (t) => {
  runtime.dashboardRoute = () => ({ route: null, isReady: false })
  const { container } = await mount(t, React.createElement(HomePage))
  const status = container.querySelector('[role="status"]')
  assertClasses(status, ["min-h-56"])
  assert.match(status?.textContent ?? "", /Loading…/)
  const spinner = status?.querySelector("[data-spinner]")
  assertClasses(spinner, ["motion-reduce:animate-none"])
  assert.equal(spinner?.getAttribute("aria-hidden"), "true")
})

test("403 page connects its accessible heading and keeps recovery content responsive", async (t) => {
  const { container } = await mount(t, React.createElement(ForbiddenPage))
  const section = container.querySelector("section")
  assert.equal(section?.getAttribute("aria-labelledby"), "forbidden-title")
  assert.equal(section?.querySelector("h1")?.id, "forbidden-title")
  assertClasses(section, ["gap-5"])
  assertClasses(section?.querySelector('[aria-hidden="true"]'), ["text-5xl", "sm:text-7xl"])
  assertClasses(section?.querySelector("h1")?.parentElement, ["min-w-0"])
  assertClasses(section?.querySelector("button"), [
    "mt-3",
    "h-auto",
    "min-h-11",
    "max-w-full",
    "py-2",
    "whitespace-normal",
    "[overflow-wrap:anywhere]",
    "sm:min-h-8",
  ])
})

test("login and hero markup preserve touch targets and heading order", async (t) => {
  const { container, root } = await mount(
    t,
    React.createElement(LoginForm, {
      accessKeyAndSecretKey: { accessKeyId: "", secretAccessKey: "" },
      setAccessKeyAndSecretKey() {},
      handleLogin() {},
      submitting: true,
      oidcProviders: [{ provider_id: "example", display_name: "A very long provider name" }],
      onOidcLogin() {},
    }),
  )
  assertClasses(container.querySelector(".auth-shell > div > div.relative"), ["min-w-0", "py-8", "sm:py-16"])
  assertClasses(container.querySelector('[data-input-group-button="true"]'), ["size-10", "sm:size-7"])
  const submitSpinner = container.querySelector('button[type="submit"] [data-spinner]')
  assertClasses(submitSpinner, ["motion-reduce:animate-none"])
  assert.equal(submitSpinner?.getAttribute("aria-hidden"), "true")
  const oidcButton = [...container.querySelectorAll("button")].find((button) =>
    button.textContent?.includes("Login with"),
  )
  assertClasses(oidcButton, [
    "h-auto",
    "min-h-11",
    "w-full",
    "min-w-0",
    "justify-center",
    "py-2",
    "text-center",
    "text-sm",
    "whitespace-normal",
    "[overflow-wrap:anywhere]",
    "sm:min-h-10",
  ])

  await act(async () => root.render(React.createElement(AuthHeroStatic)))
  assert.equal(container.querySelector("h2"), null)
  const headline = [...container.querySelectorAll("p")].find((paragraph) =>
    paragraph.textContent?.includes("OpenStor browser management console"),
  )
  assert.ok(headline)
})

test("OIDC callback exposes its progress as the page heading", async (t) => {
  const { container } = await mount(t, React.createElement(OidcCallbackPage))
  assertClasses(container.firstElementChild, ["bg-background", "min-h-dvh", "px-4", "py-8"])
  const status = container.querySelector('[role="status"]')
  assertClasses(status, ["flex-col", "gap-4"])
  const spinner = status?.querySelector("[data-spinner]")
  assertClasses(spinner, ["size-8", "text-primary", "motion-reduce:animate-none"])
  assert.equal(spinner?.getAttribute("aria-hidden"), "true")
  assert.equal(status?.querySelector("h1")?.textContent, "Completing SSO login…")
  assertClasses(status?.querySelector("h1"), ["font-heading", "text-xl", "font-semibold", "tracking-tight"])
})

test("diagnostics render success, rejected, and empty results and reset on refresh", async (t) => {
  const diagnostics = createDiagnostics()
  runtime.system = diagnostics.useSystem
  const { container } = await mount(t, React.createElement(RunningStatusPage))
  assert.equal(diagnostics.requests.length, 1)
  const first = diagnostics.requests[0]!
  assert.ok(first.signal instanceof AbortSignal)
  assert.deepEqual(first.options, { suppress403Redirect: true })
  assert.equal(first.storageSignal, first.signal)
  assert.equal(first.usageSignal, first.signal)
  assert.match(container.querySelector('[role="status"]')?.textContent ?? "", /Loading…/)

  await settle(first, {
    system: { server: "alpha" },
    storage: null,
    usage: new Error("denied"),
  })
  const cards = [...container.querySelectorAll("section")]
  assert.equal(cards.length, 3)
  assert.match(cards[0]?.textContent ?? "", /"server": "alpha"/)
  assert.match(cards[1]?.textContent ?? "", /No data to display/)
  assert.match(cards[2]?.textContent ?? "", /Unavailable/)
  assert.equal(container.querySelector('[role="alert"]'), null)
  assertClasses(cards[0], ["min-w-0", "border", "p-4"])
  assertClasses(cards[0]?.querySelector("h2"), ["mb-3", "font-heading", "font-semibold", "tracking-tight"])
  assertClasses(cards[0]?.querySelector("pre"), [
    "max-h-96",
    "overflow-auto",
    "whitespace-pre-wrap",
    "break-all",
    "text-xs",
  ])
  assertClasses(cards[0]?.parentElement, ["gap-4", "xl:grid-cols-3"])

  await act(async () => refreshButton(container).click())
  assert.equal(diagnostics.requests.length, 2)
  assert.equal(first.signal.aborted, true)
  assert.match(container.querySelector('[role="status"]')?.textContent ?? "", /Loading…/)
  const second = diagnostics.requests[1]!
  await settle(second, {
    system: new Error("offline"),
    storage: new Error("offline"),
    usage: new Error("offline"),
  })
  const alert = container.querySelector('[role="alert"]')
  assert.equal(alert?.textContent, "Failed to fetch data")
  assert.equal(alert?.getAttribute("data-variant"), "destructive")
  assert.equal(container.querySelectorAll("section pre").length, 0)
  assert.equal(
    [...container.querySelectorAll("section")].every((card) => card.textContent?.includes("Unavailable")),
    true,
  )

  await act(async () => refreshButton(container).click())
  const third = diagnostics.requests[2]!
  await settle(third, { system: {}, storage: { usage: 42 }, usage: null })
  const refreshedCards = [...container.querySelectorAll("section")]
  assert.match(refreshedCards[0]?.textContent ?? "", /No data to display/)
  assert.match(refreshedCards[1]?.textContent ?? "", /"usage": 42/)
  assert.match(refreshedCards[2]?.textContent ?? "", /No data to display/)
  assert.equal(container.querySelector('[role="alert"]'), null)
  assertClasses(refreshButton(container), ["min-h-11", "sm:min-h-0"])
})

test("diagnostics ignore aborted results after a request is superseded", async (t) => {
  const firstDiagnostics = createDiagnostics()
  const secondDiagnostics = createDiagnostics()
  runtime.system = firstDiagnostics.useSystem
  const { container, root } = await mount(t, React.createElement(RunningStatusPage))
  const first = firstDiagnostics.requests[0]!

  runtime.system = secondDiagnostics.useSystem
  await act(async () => root.render(React.createElement(RunningStatusPage)))
  assert.equal(first.signal?.aborted, true)
  assert.equal(secondDiagnostics.requests.length, 1)
  await settle(first, { system: { stale: true }, storage: { stale: true }, usage: { stale: true } })
  assert.match(container.querySelector('[role="status"]')?.textContent ?? "", /Loading…/)
  assert.doesNotMatch(container.textContent ?? "", /stale/)

  const second = secondDiagnostics.requests[0]!
  await settle(second, { system: { fresh: true }, storage: {}, usage: null })
  assert.match(container.textContent ?? "", /"fresh": true/)
  assert.doesNotMatch(container.textContent ?? "", /stale/)
})

test("not-found page provides a localized heading and base-path-aware login recovery", async (t) => {
  const path = "app/not-found.tsx"
  assert.equal(existsSync(path), true, "the root not-found page must exist")
  const { default: NotFoundPage } = await importTsx(path)
  const { container } = await mount(t, React.createElement(NotFoundPage))
  const main = container.querySelector("main#main-content")
  assert.ok(main)
  assert.equal(main.querySelector("h1")?.textContent, "Page not found")
  const recovery = main.querySelector("a")
  assert.equal(recovery?.getAttribute("href"), "/openstor/console/auth/login/")
  assert.equal(recovery?.textContent, "Back to Login")
  assertClasses(recovery, ["min-h-11", "max-w-full", "whitespace-normal", "[overflow-wrap:anywhere]"])
})
