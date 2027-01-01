import test, { type TestContext } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import * as React from "react"
import { createRoot } from "react-dom/client"
import { Window } from "happy-dom"
import ts from "typescript"

const mocksKey = Symbol.for("bucket-workspace-ui-tests")
const moduleUrl = (source: string) => `data:text/javascript,${encodeURIComponent(source)}`
const realModules: Record<string, string> = {
  react: import.meta.resolve("react"),
  "react/jsx-runtime": import.meta.resolve("react/jsx-runtime"),
  "@/lib/bucket-configuration": new URL("../../lib/bucket-configuration.ts", import.meta.url).href,
  "@/lib/bucket-lifecycle": new URL("../../lib/bucket-lifecycle.ts", import.meta.url).href,
  "@/lib/lifecycle-display": new URL("../../lib/lifecycle-display.ts", import.meta.url).href,
}

async function importComponent(relativePath: string) {
  const source = ts.transpileModule(readFileSync(new URL(relativePath, import.meta.url), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.ESNext, jsx: ts.JsxEmit.ReactJSX },
  }).outputText
  const rewritten = source.replace(
    /import\s+([\s\S]*?)\s+from\s+"([^"]+)";/g,
    (statement, bindings: string, specifier: string) => {
      if (realModules[specifier]) return statement.replace(specifier, realModules[specifier])
      const trimmed = bindings.trim()
      const proxy = (local: string, exported = local) => {
        const lookup = exported === "default" ? local : exported
        return `const ${local} = (...args) => globalThis[Symbol.for("bucket-workspace-ui-tests")]["${lookup}"]?.(...args) ?? null;`
      }
      let exports: string
      if (trimmed.startsWith("{")) {
        const names = trimmed
          .slice(1, -1)
          .split(",")
          .map((name) => name.trim())
          .filter(Boolean)
        exports = names
          .map((name) => {
            const [exported, local = exported] = name.split(/\s+as\s+/)
            return `${proxy(local, exported)} export { ${local} };`
          })
          .join("\n")
      } else {
        exports = `${proxy(trimmed)} export default ${trimmed};`
      }
      return statement.replace(specifier, moduleUrl(exports))
    },
  )
  return import(moduleUrl(rewritten))
}

const [{ BucketInfo }, { BucketList }, { BucketLifecycleTab }, { LifecycleNewForm }, browserPage] = await Promise.all([
  importComponent("../../components/buckets/info.tsx"),
  importComponent("../../components/buckets/list.tsx"),
  importComponent("../../components/buckets/lifecycle-tab.tsx"),
  importComponent("../../components/lifecycle/new-form.tsx"),
  importComponent("../../app/(dashboard)/browser/page.tsx"),
])
const BrowserPage = browserPage.default

type MockProps = {
  children?: React.ReactNode
  className?: string
  open?: boolean
  actions?: React.ReactNode
}
type MockButtonProps = React.ButtonHTMLAttributes<HTMLButtonElement> & {
  nativeButton?: boolean
  render?: React.ReactElement
  size?: string
  variant?: string
}
type MockRow = Record<string, unknown>
type MockColumn = {
  accessorKey?: string
  id?: string
  header?: string | (() => React.ReactNode)
  cell?: (props: { row: { original: MockRow } }) => React.ReactNode
}
type MockTable = {
  columns: MockColumn[]
  data: MockRow[]
  getRowId?: (row: MockRow) => string
}

const passthrough = ({ children, className }: MockProps) => React.createElement("div", { className }, children)
const button = ({ children, nativeButton, render, size, variant, ...props }: MockButtonProps) => {
  void nativeButton
  void size
  void variant
  return render
    ? React.cloneElement(render, props, children)
    : React.createElement("button", { type: "button", ...props }, children)
}

function baseMocks(overrides: Record<string, unknown> = {}) {
  const translate = (key: string) => key
  const mocks: Record<string, unknown> = {
    Alert: passthrough,
    AlertDescription: passthrough,
    AlertDialog: ({ open, children }: MockProps) => (open ? children : null),
    AlertDialogAction: button,
    AlertDialogCancel: button,
    AlertDialogContent: passthrough,
    AlertDialogDescription: passthrough,
    AlertDialogFooter: passthrough,
    AlertDialogHeader: passthrough,
    AlertDialogTitle: passthrough,
    AlertTitle: passthrough,
    Badge: ({ children, className }: MockProps) => React.createElement("span", { className }, children),
    BrowserContent: () => null,
    BucketNameCell: () => null,
    BucketNewForm: () => null,
    BucketSettingRow: ({
      title,
      action,
      children,
    }: MockProps & { title?: React.ReactNode; action?: React.ReactNode }) =>
      React.createElement("div", null, React.createElement("h3", null, title), action, children),
    BucketSettingsSection: ({ children }: MockProps) => React.createElement("section", null, children),
    BucketUsageOverview: () => null,
    Button: button,
    Checkbox: ({ checked, id }: { checked?: boolean; id?: string }) =>
      React.createElement("input", { checked, id, readOnly: true, type: "checkbox" }),
    DataTable: ({
      table,
      caption,
      emptyDescription,
    }: {
      table: MockTable
      caption?: string
      emptyDescription?: string
    }) =>
      React.createElement(
        "table",
        null,
        React.createElement("caption", { className: "sr-only" }, caption),
        React.createElement(
          "thead",
          null,
          React.createElement(
            "tr",
            null,
            table.columns.map((column, index) =>
              React.createElement(
                "th",
                { key: column.id ?? column.accessorKey ?? index, "data-column": column.id ?? column.accessorKey },
                typeof column.header === "function" ? column.header() : column.header,
              ),
            ),
          ),
        ),
        React.createElement(
          "tbody",
          null,
          table.data.length === 0
            ? React.createElement("tr", null, React.createElement("td", null, emptyDescription))
            : table.data.map((row, rowIndex) =>
                React.createElement(
                  "tr",
                  { key: table.getRowId?.(row) ?? rowIndex },
                  table.columns.map((column, columnIndex) =>
                    React.createElement(
                      "td",
                      {
                        key: column.id ?? column.accessorKey ?? columnIndex,
                        "data-column": column.id ?? column.accessorKey,
                      },
                      column.cell?.({ row: { original: row } }),
                    ),
                  ),
                ),
              ),
        ),
      ),
    Dialog: ({ open, children }: MockProps) => (open ? children : null),
    DialogBody: passthrough,
    DialogContent: passthrough,
    DialogDescription: passthrough,
    DialogFooter: passthrough,
    DialogHeader: passthrough,
    DialogTitle: passthrough,
    Field: passthrough,
    FieldContent: passthrough,
    FieldDescription: passthrough,
    FieldError: passthrough,
    FieldLabel: ({ children, className, htmlFor }: MockProps & { htmlFor?: string }) =>
      React.createElement("label", { className, htmlFor }, children),
    Input: (props: React.InputHTMLAttributes<HTMLInputElement>) => React.createElement("input", props),
    LifecycleNewForm: () => null,
    Link: ({ children, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement>) =>
      React.createElement("a", props, children),
    Page: ({ children }: MockProps) => React.createElement("main", null, children),
    PageHeader: ({ actions, children }: MockProps) => React.createElement("header", null, actions, children),
    RadioGroup: passthrough,
    RadioGroupItem: passthrough,
    SearchInput: () => React.createElement("input", { "aria-label": "Search" }),
    SectionNavigation: () => null,
    Select: passthrough,
    SelectContent: passthrough,
    SelectItem: passthrough,
    SelectTrigger: ({ children }: MockProps) => React.createElement("button", { type: "button" }, children),
    SelectValue: passthrough,
    Spinner: () => React.createElement("span", { role: "status" }),
    Switch: () => React.createElement("button", { type: "button" }),
    Textarea: (props: React.TextareaHTMLAttributes<HTMLTextAreaElement>) => React.createElement("textarea", props),
    buildBucketQuotaPayload: () => ({}),
    buttonVariants: () => "",
    cn: (...values: unknown[]) => values.filter(Boolean).join(" "),
    detectBucketPolicy: () => "private",
    fetchUserPolicy: async () => {},
    formatBytes: (value: unknown) => String(value),
    formatDateTime: (value: unknown) => String(value),
    formatInteger: (value: unknown) => String(value),
    formatQuotaFormFields: () => ({ size: "1", unit: "GiB" }),
    getAccountBucketDisplayUsage: () => new Map(),
    getAccountBucketInitialUsage: () => new Map(),
    getAccountBucketUsage: () => new Map(),
    loadBucketPolicyStatuses: async () => new Map(),
    loadRuntimeConfig: async () => ({ capabilities: {} }),
    normalizeDateToIso: (value: unknown) => String(value),
    parseQuotaBytes: () => null,
    randomUUID: () => "new-rule",
    resolveBucketQuotaUsage: () => undefined,
    setBucketPolicy: () => [],
    useBucket: () => ({}),
    useDataTable: (table: MockTable) => ({ table }),
    useDialog: () => ({ error() {} }),
    useFormatBytes: () => (value: unknown) => String(value),
    useMessage: () => ({ error() {}, success() {} }),
    useObject: () => ({}),
    usePermissions: () => ({
      canCapability: () => false,
      checkCapability: async () => false,
      fetchUserPolicy: async () => {},
      hasFetchedPolicy: true,
      isLoading: false,
      mayCapability: () => false,
      userInfo: null,
    }),
    useRouter: () => ({ push() {} }),
    useS3Ready: () => ({ usesDefaultEndpoint: true }),
    useSearchParams: () => new URLSearchParams(),
    useTranslation: () => ({ i18n: { language: "en-US" }, t: translate }),
    ...overrides,
  }
  // Real hooks keep their API objects stable between renders; mirror that to avoid render loops.
  for (const [key, value] of Object.entries(mocks)) {
    if (!/^use[A-Z]/.test(key) || key === "useDataTable" || typeof value !== "function") continue
    let cache: unknown
    mocks[key] = (...args: unknown[]) => (cache ??= (value as (...inner: unknown[]) => unknown)(...args))
  }
  return mocks
}

async function mount(
  t: TestContext,
  component: React.ComponentType<Record<string, unknown>>,
  props: Record<string, unknown>,
  mocks: Record<string, unknown>,
) {
  const browser = new Window()
  const globals = { window: browser, document: browser.document, IS_REACT_ACT_ENVIRONMENT: true }
  const descriptors = Object.keys(globals).map(
    (key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const,
  )
  const previousMocks = Object.getOwnPropertyDescriptor(globalThis, mocksKey)
  for (const [key, value] of Object.entries(globals)) {
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value })
  }
  Reflect.set(globalThis, mocksKey, mocks)
  const container = browser.document.createElement("div")
  browser.document.body.appendChild(container)
  const root = createRoot(container as unknown as Element)
  t.after(async () => {
    await React.act(async () => root.unmount())
    await browser.happyDOM.close()
    for (const [key, descriptor] of previousDescriptors(descriptors)) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else Reflect.deleteProperty(globalThis, key)
    }
    if (previousMocks) Object.defineProperty(globalThis, mocksKey, previousMocks)
    else Reflect.deleteProperty(globalThis, mocksKey)
  })
  const flush = async (callback?: () => void) => {
    await React.act(async () => {
      callback?.()
      await new Promise<void>((resolve) => setTimeout(resolve, 0))
    })
  }
  await flush(() => root.render(React.createElement(component, props)))
  return { browser, container, flush }
}

function previousDescriptors(descriptors: readonly (readonly [string, PropertyDescriptor | undefined])[]) {
  return descriptors
}

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

function findButton(container: unknown, text: string) {
  const result = [...(container as ParentNode).querySelectorAll("button")].find((item) =>
    item.textContent?.includes(text),
  )
  assert.ok(result, `Missing ${text} button`)
  return result
}

async function mountInfo(t: TestContext, allowed: boolean, checkedPaths: string[] = []) {
  return mount(
    t,
    BucketInfo,
    { bucketName: "bucket with space" },
    baseMocks({
      RiArrowRightSLine: (props: React.SVGAttributes<SVGElement>) => React.createElement("svg", props),
      useBucket: () => ({
        getBucketPolicy: async () => null,
        getBucketQuota: async () => null,
        getBucketTagging: async () => ({ TagSet: [] }),
        getBucketVersioning: async () => ({ Status: "Enabled" }),
        getObjectLockConfiguration: async () => null,
      }),
      usePermissions: () => ({
        canAccessPath: (path: string) => {
          checkedPaths.push(path)
          return allowed
        },
        canCapability: () => false,
        checkCapability: async () => false,
        fetchUserPolicy: async () => {},
        userInfo: null,
      }),
    }),
  )
}

const transitionRule = {
  Filter: { And: { Prefix: "logs/&", Tags: [{ Key: "environment", Value: "production" }] } },
  ID: "transition-rule",
  Status: "Enabled",
  Transitions: [{ Days: 0, StorageClass: "COLD" }],
}

async function mountLifecycle(
  t: TestContext,
  options: {
    deleteBucketLifecycle?: () => Promise<void>
    rules?: MockRow[]
    translate?: (key: string) => string
  } = {},
) {
  const rules = options.rules ?? [transitionRule]
  let confirmation: (() => unknown) | undefined
  const mounted = await mount(
    t,
    BucketLifecycleTab,
    { bucketName: "archive" },
    baseMocks({
      useBucket: () => ({
        deleteBucketLifecycle: options.deleteBucketLifecycle ?? (async () => {}),
        getBucketLifecycleConfiguration: async () => ({ Rules: rules }),
        putBucketLifecycleConfiguration: async () => {},
      }),
      useDialog: () => ({
        error: ({ onPositiveClick }: { onPositiveClick: () => unknown }) => {
          confirmation = onPositiveClick
        },
      }),
      usePermissions: () => ({
        canCapability: () => true,
        checkCapability: async () => true,
      }),
      useTranslation: () => ({ t: options.translate ?? ((key: string) => key) }),
    }),
  )
  return { ...mounted, confirmation: () => confirmation }
}

test("bucket info exposes the lifecycle link only with route access", async (t) => {
  const checkedPaths: string[] = []
  const { container } = await mountInfo(t, true, checkedPaths)
  const href = "/lifecycle?bucket=bucket%20with%20space"
  const link = container.querySelector(`a[href="${href}"]`)
  assert.ok(link)
  assert.equal(link.textContent, "Open Lifecycle")
  assert.ok(checkedPaths.includes(href))
  assert.match(link.querySelector("svg")?.getAttribute("class") ?? "", /rtl:rotate-180/)
})

test("bucket info removes the lifecycle link when route access is denied", async (t) => {
  const { container } = await mountInfo(t, false)
  assert.equal(container.querySelector('a[href^="/lifecycle?bucket="]'), null)
  assert.doesNotMatch(container.textContent ?? "", /Open Lifecycle/)
})

test("bucket list refresh is disabled during its initial pending request", async (t) => {
  const listRequest = deferred<never>()
  const { container } = await mount(
    t,
    BucketList,
    {
      emptyDescription: "Create a bucket",
      getBucketHref: (name: string) => `/browser?bucket=${name}`,
      title: "Buckets",
    },
    baseMocks({
      useBucket: () => ({ getBucketPolicyStatus: async () => ({}), listBuckets: () => listRequest.promise }),
    }),
  )
  assert.equal(findButton(container, "Refresh").hasAttribute("disabled"), true)
})

test("browser bucket refresh is disabled during its initial pending request", async (t) => {
  const listRequest = deferred<never>()
  const { container } = await mount(
    t,
    BrowserPage,
    {},
    baseMocks({
      useBucket: () => ({ getBucketPolicyStatus: async () => ({}), listBuckets: () => listRequest.promise }),
    }),
  )
  assert.equal(findButton(container, "Refresh").hasAttribute("disabled"), true)
})

test("lifecycle rows translate status and render tier, filter tags and accessible table labels", async (t) => {
  const disabledRule = {
    Filter: { Tag: { Key: "single", Value: "tag" } },
    ID: "disabled-rule",
    Status: "Disabled",
    Expiration: { Days: 30 },
  }
  const { container } = await mountLifecycle(t, {
    rules: [transitionRule, disabledRule],
    translate: (key) => ({ Disabled: "Disabled (translated)", Enabled: "Enabled (translated)" })[key] ?? key,
  })
  assert.match(container.textContent ?? "", /Enabled \(translated\)/)
  assert.match(container.textContent ?? "", /Disabled \(translated\)/)
  assert.equal(container.querySelector("caption")?.textContent, "Lifecycle")
  assert.equal(container.querySelector('th[data-column="lifecycle-actions"]')?.textContent, "Lifecycle")
  const tier = [...container.querySelectorAll("p.font-medium bdi")].find((item) => item.textContent === "COLD")
  assert.ok(tier)
  assert.equal(tier.parentElement?.textContent, "Transition · COLD")
  assert.match(container.textContent ?? "", /logs\/&/)
  assert.match(container.textContent ?? "", /environment: production/)
  assert.match(container.textContent ?? "", /single: tag/)
  assert.match(container.textContent ?? "", /Tags/)
})

test("add lifecycle rule is disabled while a rule deletion is pending", async (t) => {
  const deletion = deferred<void>()
  const { container, flush, confirmation } = await mountLifecycle(t, {
    deleteBucketLifecycle: () => deletion.promise,
    rules: [{ ID: "rule-1", Status: "Enabled", Expiration: { Days: 1 } }],
  })
  const addRule = findButton(container, "Add Rule")
  assert.equal(addRule.hasAttribute("disabled"), false)
  await flush(() => findButton(container, "Delete").click())
  const confirmDeletion = confirmation()
  assert.ok(confirmDeletion)
  await flush(() => void confirmDeletion())
  assert.equal(findButton(container, "Add Rule").hasAttribute("disabled"), true)
  await flush(() => deletion.resolve())
})

test("lifecycle form announces versioning status loading", async (t) => {
  const versioning = deferred<{ Status: string }>()
  const { container } = await mount(
    t,
    LifecycleNewForm,
    { bucketName: "archive", onOpenChange() {}, open: true, standardAvailable: true },
    baseMocks({
      useBucket: () => ({ getBucketVersioning: () => versioning.promise }),
    }),
  )
  const status = [...container.querySelectorAll('p[role="status"]')].find(
    (item) => item.textContent === "Versioning: Loading",
  )
  assert.ok(status)
  assert.match(status.className, /text-muted-foreground/)
})

test("lifecycle submission disables the rule fields through a fieldset", async (t) => {
  const currentConfiguration = deferred<{ Rules: unknown[] }>()
  const { browser, container, flush } = await mount(
    t,
    LifecycleNewForm,
    { bucketName: "archive", onOpenChange() {}, open: true, standardAvailable: true },
    baseMocks({
      useBucket: () => ({
        getBucketLifecycleConfiguration: () => currentConfiguration.promise,
        getBucketVersioning: async () => ({ Status: "Enabled" }),
        putBucketLifecycleConfiguration: async () => {},
      }),
      usePermissions: () => ({ checkCapability: async () => true }),
    }),
  )
  const form = container.querySelector("form")
  assert.ok(form)
  await flush(() => form.dispatchEvent(new browser.Event("submit", { bubbles: true, cancelable: true })))
  const fieldset = container.querySelector("fieldset")
  assert.ok(fieldset)
  assert.equal(fieldset.hasAttribute("disabled"), true)
  for (const selector of [
    "#lifecycle-expire-days",
    "#lifecycle-expire-prefix",
    'input[aria-label="Tag Name 1"]',
    "#lifecycle-expired-delete-marker",
  ]) {
    assert.equal(container.querySelector(selector)?.closest("fieldset"), fieldset)
  }
  await flush(() => currentConfiguration.resolve({ Rules: [] }))
})
