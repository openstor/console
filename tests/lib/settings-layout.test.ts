import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import * as React from "react"
import { createRoot } from "react-dom/client"
import { renderToStaticMarkup } from "react-dom/server"
import { Window } from "happy-dom"
import ts from "typescript"

const settingsPage = readFileSync(new URL("../../app/(dashboard)/settings/page.tsx", import.meta.url), "utf8")
const storageUnitsSource = readFileSync(
  new URL("../../components/settings/storage-units-setting.tsx", import.meta.url),
  "utf8",
)
const moduleUrl = (source: string) => `data:text/javascript,${encodeURIComponent(source)}`
const dom = `import { createElement as h, Children, cloneElement, isValidElement } from "${import.meta.resolve("react")}";`
const mocks = {
  "react-i18next": moduleUrl("export const useTranslation = () => ({ t: (key) => key });"),
  "@/components/ui/field": moduleUrl(
    dom +
      `
      export const Field = ({ orientation, ...props }) => h("div", props);
      export const FieldTitle = (props) => h("div", props);
      export const FieldDescription = (props) => h("p", props);
      `,
  ),
  "@/components/ui/spinner": moduleUrl(dom + 'export const Spinner = (props) => h("span", props);'),
  "@/components/ui/toggle-group": moduleUrl(
    dom +
      `
      export const ToggleGroup = ({ children, onValueChange, value, variant, ...props }) => h(
        "div",
        props,
        Children.map(children, (child) => isValidElement(child)
          ? cloneElement(child, { onClick: () => onValueChange([child.props.value]) })
          : child),
      );
      export const ToggleGroupItem = ({ children, value, ...props }) => h("button", { type: "button", ...props }, children);
      `,
  ),
}
const transpiled = ts
  .transpileModule(storageUnitsSource, {
    compilerOptions: { module: ts.ModuleKind.ESNext, jsx: ts.JsxEmit.ReactJSX },
  })
  .outputText.replace(
    /from "([^"]+)"/g,
    (_, specifier: string) => `from "${mocks[specifier as keyof typeof mocks] ?? import.meta.resolve(specifier)}"`,
  )
const { StorageUnitsSetting } = (await import(
  moduleUrl(transpiled)
)) as typeof import("../../components/settings/storage-units-setting")

test("system settings sections share outer padding and have explicit accessible headings", () => {
  assert.match(settingsPage, /<div className="divide-y border \[&>section\]:p-4">/)
  assert.match(settingsPage, /<section aria-labelledby="runtime-bootstrap-label">/)
  assert.match(
    settingsPage,
    /<h2 id="runtime-bootstrap-label" className="mb-3 font-heading font-semibold tracking-tight">/,
  )
  assert.match(
    storageUnitsSource,
    /<section\s+aria-labelledby="storage-units-label"\s+className="grid items-center gap-4 sm:grid-cols-\[minmax\(0,1fr\)_auto\]"\s*>/,
  )
  assert.doesNotMatch(storageUnitsSource, /@\/components\/ui\/field/)
})

test("storage units render a labelled section with semantic heading and description", (t) => {
  const browser = new Window()
  t.after(() => browser.happyDOM.close())
  browser.document.body.innerHTML = renderToStaticMarkup(
    React.createElement(StorageUnitsSetting, {
      selected: "binary",
      status: "ready",
      editable: true,
      disabled: false,
      onChange: () => {},
    }),
  )

  const section = browser.document.querySelector('section[aria-labelledby="storage-units-label"]')
  assert.ok(section)
  const heading = section.querySelector("h2#storage-units-label")!
  assert.equal(heading.textContent, "Storage Units")
  assert.equal(heading.className, "mb-3 font-heading font-semibold tracking-tight")
  const description = section.querySelector("p#storage-units-description")!
  assert.equal(description.textContent, "Uses powers of 1,024 (KiB, MiB, GiB).")
  assert.equal(description.className, "text-sm text-muted-foreground")
  assert.ok(section.querySelector('[aria-labelledby="storage-units-label"]'))
  assert.ok(section.querySelector('[aria-describedby="storage-units-description"]'))
})

test("storage unit toggle still reports the selected system", async (t) => {
  const browser = new Window()
  const globals = { window: browser, document: browser.document, IS_REACT_ACT_ENVIRONMENT: true }
  const previous = Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const)
  for (const [key, value] of Object.entries(globals)) {
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value })
  }
  const container = browser.document.createElement("div")
  browser.document.body.appendChild(container)
  const root = createRoot(container as unknown as Element)
  t.after(async () => {
    await React.act(async () => root.unmount())
    await browser.happyDOM.close()
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else Reflect.deleteProperty(globalThis, key)
    }
  })

  const changes: string[] = []
  await React.act(async () => {
    root.render(
      React.createElement(StorageUnitsSetting, {
        selected: "binary",
        status: "ready",
        editable: true,
        disabled: false,
        onChange: (next) => changes.push(next),
      }),
    )
  })
  const decimal = Array.from(container.querySelectorAll("button")).find(
    (button) => button.textContent === "Decimal (SI)",
  )!
  await React.act(async () => decimal.click())
  assert.deepEqual(changes, ["decimal"])
})
