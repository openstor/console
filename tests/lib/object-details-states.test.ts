import test, { type TestContext } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import * as React from "react"
import { createRoot } from "react-dom/client"
import { Window } from "happy-dom"
import ts from "typescript"
import type { ObjectList as ObjectListComponent } from "../../components/object/list"
import type { ObjectView as ObjectViewComponent } from "../../components/object/view"
import type { ObjectVersions as ObjectVersionsComponent } from "../../components/object/versions"

type ObjectListProps = React.ComponentProps<typeof ObjectListComponent>
type ObjectViewProps = React.ComponentProps<typeof ObjectViewComponent>
type ObjectVersionsProps = React.ComponentProps<typeof ObjectVersionsComponent>
type Props = {
  children?: React.ReactNode
  open?: boolean
  actions?: React.ReactNode
  variant?: string
  size?: string
} & React.HTMLAttributes<HTMLElement>
type Row = { Key?: string; VersionId?: string; IsLatest?: boolean }
type Column = {
  id?: string
  meta?: { align?: string; width?: number }
  cell?: (props: { row: { id: string; original: Row } }) => React.ReactNode
}
type Table = {
  data: Row[]
  columns: Column[]
  getColumn?: () => { setFilterValue: () => void }
  resetRowSelection?: () => void
}
type Context = { bucket?: string; objectKey?: string; prefix?: string }
type Deferred<T> = PromiseWithResolvers<T>

const mocksKey = Symbol.for("object-details-states")
const passthrough = ({ children, actions, variant, size, ...props }: Props) => {
  void variant
  void size
  return React.createElement("div", props, actions, children)
}
const button = ({ children, variant, size, ...props }: React.ButtonHTMLAttributes<HTMLButtonElement> & Props) => {
  void variant
  void size
  return React.createElement("button", props, children)
}

async function importComponent(path: string) {
  const source = ts.transpileModule(readFileSync(new URL(path, import.meta.url), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.ESNext, jsx: ts.JsxEmit.ReactJSX },
  }).outputText
  const rewritten = source.replace(
    /import\s+([\s\S]*?)\s+from\s+"([^"]+)";/g,
    (statement, bindings: string, specifier: string) => {
      if (specifier === "react" || specifier === "react/jsx-runtime" || specifier.startsWith("@aws-sdk/client-")) {
        return `import ${bindings} from "${import.meta.resolve(specifier)}";`
      }
      if (specifier.startsWith("@/lib/") && !/feedback|functions|clipboard|export-file/.test(specifier)) {
        const path = /\.(js|ts)$/.test(specifier) ? specifier.slice(2) : `${specifier.slice(2)}.ts`
        return `import ${bindings} from "${new URL(`../../${path}`, import.meta.url).href}";`
      }
      if (/^\w+$/.test(bindings.trim())) {
        const name = bindings.trim()
        return statement.replace(
          specifier,
          `data:text/javascript,${encodeURIComponent(`export default function ${name}(...args) { return globalThis[Symbol.for("object-details-states")]["${name}"]?.(...args) ?? null }`)}`,
        )
      }
      const exports = bindings
        .replace(/[{}]/g, "")
        .split(",")
        .filter((binding: string) => binding.trim())
        .map((binding: string) => {
          const name = binding
            .trim()
            .split(/\s+as\s+/)
            .pop()!
          return `export function ${name}(...args) { return globalThis[Symbol.for("object-details-states")]["${name}"]?.(...args) ?? null }`
        })
        .join("\n")
      return statement.replace(specifier, `data:text/javascript,${encodeURIComponent(exports)}`)
    },
  )
  return import(`data:text/javascript,${encodeURIComponent(rewritten)}`)
}

const { ObjectList } = (await importComponent("../../components/object/list.tsx")) as {
  ObjectList: typeof ObjectListComponent
}
const { ObjectView } = (await importComponent("../../components/object/view.tsx")) as {
  ObjectView: typeof ObjectViewComponent
}
const { ObjectVersions } = (await importComponent("../../components/object/versions.tsx")) as {
  ObjectVersions: typeof ObjectVersionsComponent
}

function deferred<T>(): Deferred<T> {
  return Promise.withResolvers<T>()
}

async function mount<P extends object>(
  t: TestContext,
  component: React.ComponentType<P>,
  initialProps: P,
  options: {
    freshObjectApi?: boolean
    listObject?: (...args: unknown[]) => Promise<Record<string, unknown>>
    getObjectInfo?: (key: string) => Promise<Record<string, unknown>>
    listObjectVersions?: (key: string) => Promise<Record<string, unknown>>
    checkCapability?: (capability: string, context: Context) => Promise<boolean>
  } = {},
) {
  const browser = new Window()
  const globals = { window: browser, document: browser.document, IS_REACT_ACT_ENVIRONMENT: true }
  const descriptors = Object.keys(globals).map(
    (key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const,
  )
  for (const [key, value] of Object.entries(globals)) {
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value })
  }

  const listRequests: unknown[][] = []
  const infoRequests: string[] = []
  const versionRequests: string[] = []
  const errors: string[] = []
  const tables: Table[] = []
  const versions: Row[] = [{ Key: "file.txt", VersionId: "v1", IsLatest: false, Size: 12 } as Row]
  const api = {
    listObject: async (...args: unknown[]) => {
      listRequests.push(args)
      return options.listObject?.(...args) ?? { CommonPrefixes: [], Contents: [] }
    },
    getObjectInfo: async (key: string) => {
      infoRequests.push(key)
      return options.getObjectInfo?.(key) ?? { Key: key, ContentLength: 1 }
    },
    getSignedUrl: async () => "https://example.test/download",
    listObjectVersions: async (key: string) => {
      versionRequests.push(key)
      return options.listObjectVersions?.(key) ?? { Versions: versions }
    },
    deleteObject: async () => ({}),
    restoreObjectVersion: async () => ({}),
    renameObject: async () => ({}),
    mapAllFiles: async () => {},
  }
  const feedback = {
    error: (error: string) => errors.push(error),
    success() {},
    warning() {},
    loading: () => ({ destroy() {} }),
  }
  const tKey = (key: string) => key
  const permissions = {
    canCapability: () => true,
    mayCapability: () => true,
    checkCapability: async (capability: string, context: Context = {}) =>
      options.checkCapability?.(capability, context) ?? true,
  }
  const tableMock = (table: Table) => {
    tables.push(table)
    return {
      table: { ...table, getColumn: () => ({ setFilterValue() {} }), resetRowSelection() {} },
      selectedRowIds: [],
    }
  }
  const controls = [
    "AlertDialogContent",
    "AlertDialogDescription",
    "AlertDialogFooter",
    "AlertDialogHeader",
    "AlertDialogTitle",
    "DialogBody",
    "DialogContent",
    "DialogDescription",
    "DialogFooter",
    "DialogHeader",
    "DialogTitle",
    "Badge",
    "Item",
    "ItemContent",
    "ItemHeader",
    "ItemTitle",
  ]
  const mocks = {
    ...Object.fromEntries(controls.map((name) => [name, passthrough])),
    Button: button,
    AlertDialog: ({ open, children }: Props) => (open ? passthrough({ children }) : null),
    Dialog: ({ open, children }: Props) => (open ? passthrough({ children }) : null),
    Input: (props: React.InputHTMLAttributes<HTMLInputElement>) => React.createElement("input", props),
    PageHeader: ({ children, actions }: Props) => React.createElement("header", null, actions, children),
    DataTable: ({
      table,
      isLoading,
      errorTitle,
      onRetry,
      emptyTitle,
    }: {
      table: Table
      isLoading?: boolean
      errorTitle?: string
      onRetry?: () => void
      emptyTitle?: string
    }) =>
      React.createElement(
        "section",
        null,
        isLoading
          ? React.createElement("div", { role: "status" }, "Loading…")
          : errorTitle
            ? React.createElement(
                "div",
                { role: "alert" },
                errorTitle,
                onRetry ? React.createElement("button", { onClick: onRetry }, "Retry") : null,
              )
            : table.data.length === 0
              ? emptyTitle
              : table.data.map((row, rowIndex) =>
                  React.createElement(
                    "div",
                    { key: row.VersionId ?? row.Key ?? rowIndex },
                    table.columns.map((column, columnIndex) =>
                      React.createElement(
                        "div",
                        { key: column.id ?? columnIndex },
                        column.cell?.({ row: { id: row.Key ?? row.VersionId ?? String(rowIndex), original: row } }),
                      ),
                    ),
                  ),
                ),
      ),
    useTranslation: () => ({ t: tKey }),
    useMessage: () => feedback,
    useDialog: () => ({ warning() {} }),
    usePermissions: () => permissions,
    useCapabilityChecks() {},
    useObject: () => (options.freshObjectApi ? { ...api } : api),
    useBucket: () => ({ getBucketVersioning: async () => ({ Status: "Suspended" }) }),
    useS3: () => ({}),
    useTasks: () => [],
    useAddDeleteKeys: () => () => {},
    useAddDeleteFolder: () => () => {},
    useDataTable: tableMock,
    useLocalStorage: (_key: string, initial: unknown) => React.useState(initial),
    useObjectListPagination() {},
    useFormatBytes:
      () =>
      (value: unknown, fallback = "-") =>
        value == null ? fallback : String(value),
    formatDateTime: (value: unknown) => String(value),
    formatDateTimeWithOffset: (value: unknown) => String(value),
    getSignedUrl: async () => "https://example.test/download",
    copyToClipboard: async () => {},
    downloadUrl() {},
  }
  Reflect.set(globalThis, mocksKey, mocks)

  const container = browser.document.createElement("div")
  browser.document.body.appendChild(container)
  const root = createRoot(container as unknown as Element)
  let props = initialProps
  let mounted = true
  let cleaned = false
  const render = async (changes: Partial<P> = {}) => {
    assert.equal(mounted, true, "cannot render an unmounted test component")
    props = { ...props, ...changes }
    await React.act(async () => root.render(React.createElement(component, props)))
  }
  const unmount = async () => {
    if (!mounted) return
    mounted = false
    await React.act(async () => root.unmount())
  }
  t.after(async () => {
    if (cleaned) return
    cleaned = true
    await unmount()
    await browser.happyDOM.close()
    Reflect.deleteProperty(globalThis, mocksKey)
    for (const [key, descriptor] of descriptors) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else Reflect.deleteProperty(globalThis, key)
    }
  })
  await render()

  return {
    container,
    listRequests,
    infoRequests,
    versionRequests,
    errors,
    tables,
    render,
    unmount,
    findButton(label: string) {
      return Array.from(container.querySelectorAll("button")).find((element) => element.textContent === label)
    },
    async click(element: { click(): void } | undefined) {
      assert.ok(element)
      await React.act(async () => element.click())
    },
  }
}

const listProps = (path: string): ObjectListProps => ({
  bucket: "bucket",
  path,
  onOpenInfo() {},
  onUploadClick() {},
  onPreview() {},
})
const viewProps: ObjectViewProps = { bucketName: "bucket", objectKey: "file.txt" }
const versionProps: ObjectVersionsProps = {
  bucketName: "bucket",
  objectKey: "file.txt",
  visible: true,
  onClose() {},
  onPreview() {},
  onRefreshParent() {},
}

for (const path of ["reports%2F2026/", "100%/"]) {
  test(`object listing preserves the literal decoded prefix ${path}`, async (t) => {
    const ui = await mount(t, ObjectList, listProps(path))
    assert.equal(ui.listRequests.length, 1)
    assert.deepEqual(ui.listRequests[0]?.slice(0, 2), ["bucket", path])
  })
}

test("object details expose loading, failure and a successful retry", async (t) => {
  const first = deferred<Record<string, unknown>>()
  let requestCount = 0
  const ui = await mount(t, ObjectView, viewProps, {
    getObjectInfo: () => {
      requestCount += 1
      return requestCount === 1
        ? first.promise
        : Promise.resolve({ Key: "file.txt", ContentLength: 12, ContentType: "text/plain" })
    },
  })

  assert.equal(ui.container.querySelector('[role="status"]')?.textContent, "Loading")
  await React.act(async () => {
    first.reject(new Error("denied"))
    await Promise.resolve()
  })
  assert.match(ui.container.querySelector('[role="alert"]')?.textContent ?? "", /Failed to fetch object info/)
  await ui.click(ui.findButton("Retry"))
  assert.equal(ui.infoRequests.length, 2)
  assert.equal(ui.container.querySelector('[role="alert"]'), null)
  assert.equal(ui.container.querySelector("dl dd bdi")?.textContent, "file.txt")
})

test("object details ignore a stale response from the previous object key", async (t) => {
  const oldResponse = deferred<Record<string, unknown>>()
  const currentResponse = deferred<Record<string, unknown>>()
  const ui = await mount(t, ObjectView, viewProps, {
    getObjectInfo: (key) => (key === "file.txt" ? oldResponse.promise : currentResponse.promise),
  })
  await ui.render({ objectKey: "current.txt" })
  await React.act(async () => {
    currentResponse.resolve({ Key: "current.txt", ContentLength: 2 })
    await currentResponse.promise
  })
  assert.equal(ui.container.querySelector("dl dd bdi")?.textContent, "current.txt")

  await React.act(async () => {
    oldResponse.resolve({ Key: "file.txt", ContentLength: 1 })
    await oldResponse.promise
  })
  assert.equal(ui.container.querySelector("dl dd bdi")?.textContent, "current.txt")
})

test("object details fetch once with a fresh hook object and render accessible metadata", async (t) => {
  let requestCount = 0
  const pending = deferred<Record<string, unknown>>()
  const ui = await mount(t, ObjectView, viewProps, {
    freshObjectApi: true,
    getObjectInfo: () => {
      requestCount += 1
      if (requestCount > 1) return pending.promise
      return Promise.resolve({
        ContentLength: 42,
        ContentType: "text/plain",
        ETag: '"abc"',
        LastModified: new Date("2026-01-02T03:04:05Z"),
      })
    },
  })

  assert.equal(ui.infoRequests.length, 1)
  assert.equal(ui.container.querySelector("dl dd bdi")?.textContent, "file.txt")
  const list = ui.container.querySelector("dl")!
  assert.equal(list.className, "grid gap-x-4 gap-y-1 sm:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]")
  assert.equal(list.querySelectorAll("dt").length, 5)
  assert.equal(list.querySelectorAll("dd").length, 5)
  assert.ok(list.querySelector("dt")?.className.includes("font-medium text-muted-foreground"))
  for (const value of list.querySelectorAll("dd")) {
    assert.ok(value.className.includes("[overflow-wrap:anywhere]"))
    assert.ok(value.className.includes("sm:text-end"))
  }
  assert.equal(ui.container.querySelector("time")?.getAttribute("dir"), "ltr")
  const download = ui.findButton("Download")!
  assert.ok(download.parentElement?.className.includes("min-w-0"))
  assert.equal(download.parentElement?.className.includes("flex-wrap"), false)
})

test("version-list permission failures stay inline and can be retried", async (t) => {
  let allowed = false
  const ui = await mount(t, ObjectVersions, versionProps, {
    checkCapability: async (capability) => capability !== "objects.version.list" || allowed,
  })

  assert.match(ui.container.querySelector('[role="alert"]')?.textContent ?? "", /Access Denied/)
  assert.deepEqual(ui.errors, [])
  assert.equal(ui.container.textContent?.includes("Versions:"), false)
  allowed = true
  await ui.click(ui.findButton("Retry"))
  assert.equal(ui.versionRequests.length, 1)
  assert.equal(ui.container.querySelector('[role="alert"]'), null)
  assert.match(ui.container.textContent ?? "", /Versions:/)
})

test("version-list request failures replace toast errors with an inline retry", async (t) => {
  let attempts = 0
  const ui = await mount(t, ObjectVersions, versionProps, {
    listObjectVersions: async () => {
      attempts += 1
      if (attempts === 1) throw new Error("offline")
      return { Versions: [{ Key: "file.txt", VersionId: "v1", Size: 12 }] }
    },
  })

  assert.match(ui.container.querySelector('[role="alert"]')?.textContent ?? "", /Failed to fetch versions/)
  assert.deepEqual(ui.errors, [])
  await ui.click(ui.findButton("Retry"))
  assert.equal(ui.versionRequests.length, 2)
  assert.equal(ui.container.querySelector('[role="alert"]'), null)
  assert.match(ui.container.textContent ?? "", /Versions:/)
})

test("version statistics wait for loading and an empty object key resets the dialog", async (t) => {
  const response = deferred<Record<string, unknown>>()
  const ui = await mount(t, ObjectVersions, versionProps, { listObjectVersions: () => response.promise })
  assert.ok(ui.container.querySelector('[role="status"]'))
  assert.equal(ui.container.textContent?.includes("Versions:"), false)

  await React.act(async () => {
    response.resolve({ Versions: [{ Key: "file.txt", VersionId: "v1", Size: 12 }] })
    await response.promise
  })
  assert.match(ui.container.textContent ?? "", /Versions:/)
  await ui.render({ objectKey: "" })
  assert.equal(ui.container.textContent?.includes("Versions:"), false)
  assert.equal(ui.container.querySelector('[role="status"]'), null)
  assert.equal(ui.container.querySelector('[role="alert"]'), null)
  assert.equal(ui.tables.at(-1)?.data.length, 0)
})

test("version size cells use the reviewed end alignment and fixed width", async (t) => {
  const ui = await mount(t, ObjectVersions, versionProps)
  assert.deepEqual(ui.tables.at(-1)?.columns.find((column) => column.id === "size")?.meta, {
    align: "end",
    width: 140,
  })
  const body = Array.from(ui.container.querySelectorAll("div")).find((element) =>
    element.className.includes("space-y-5"),
  )
  assert.ok(body?.className.includes("min-w-0"))
})
