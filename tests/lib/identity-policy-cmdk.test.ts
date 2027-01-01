import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import * as React from "react"
import { createRoot } from "react-dom/client"
import { Window } from "happy-dom"
import ts from "typescript"
import type { Command as CommandComponent, CommandList as CommandListComponent } from "@/components/ui/command"
import type { MultiSelectCommandItem as MultiSelectItemComponent } from "@/components/user/multi-select-command-item"

const moduleUrl = (source: string) => `data:text/javascript,${encodeURIComponent(source)}`
const dom = `import { createElement as h } from "${import.meta.resolve("react")}";`
const commandMocks: Record<string, string> = {
  "@/lib/utils": 'export const cn = (...values) => values.filter(Boolean).join(" ");',
  "@/components/ui/dialog":
    dom +
    'export const Dialog = (props) => h("div", props, props.children); export const DialogContent = (props) => h("div", props, props.children); export const DialogDescription = (props) => h("p", props, props.children); export const DialogHeader = (props) => h("div", props, props.children); export const DialogTitle = (props) => h("h2", props, props.children);',
  "@/components/ui/input-group":
    dom +
    'export const InputGroup = (props) => h("div", props, props.children); export const InputGroupAddon = (props) => h("div", props, props.children);',
  "@remixicon/react": dom + "export const RiSearchLine = () => null, RiCheckLine = () => null;",
}

function transpile(relativePath: string, mocks: Record<string, string>) {
  return ts
    .transpileModule(readFileSync(new URL(relativePath, import.meta.url), "utf8"), {
      compilerOptions: { module: ts.ModuleKind.ESNext, jsx: ts.JsxEmit.ReactJSX },
    })
    .outputText.replace(/from "([^"]+)"/g, (_, specifier: string) => {
      const mock = mocks[specifier]
      const replacement = mock
        ? mock.startsWith("data:")
          ? mock
          : `data:text/javascript,${encodeURIComponent(mock)}`
        : import.meta.resolve(specifier)
      return `from "${replacement}"`
    })
}

const commandUrl = moduleUrl(transpile("../../components/ui/command.tsx", commandMocks))
const { Command, CommandGroup, CommandList } = (await import(commandUrl)) as {
  Command: typeof CommandComponent
  CommandGroup: React.ComponentType<React.ComponentProps<typeof CommandComponent> & { children?: React.ReactNode }>
  CommandList: typeof CommandListComponent
}
const { MultiSelectCommandItem } = (await import(
  moduleUrl(transpile("../../components/user/multi-select-command-item.tsx", { "@/components/ui/command": commandUrl }))
)) as { MultiSelectCommandItem: typeof MultiSelectItemComponent }

test("real cmdk keeps every selected policy selected in a named multi-select listbox", async (t) => {
  const browser = new Window()
  const globals = { window: browser, document: browser.document, IS_REACT_ACT_ENVIRONMENT: true }
  const descriptors = Object.keys(globals).map(
    (key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const,
  )
  for (const [key, value] of Object.entries(globals)) {
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value })
  }
  // cmdk observes layout in real browsers; happy-dom lacks these APIs.
  const resizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  Object.defineProperty(globalThis, "ResizeObserver", { configurable: true, writable: true, value: resizeObserver })
  Object.defineProperty(globalThis, "MutationObserver", {
    configurable: true,
    writable: true,
    value: browser.MutationObserver,
  })
  for (const name of ["requestAnimationFrame", "cancelAnimationFrame"] as const) {
    Object.defineProperty(globalThis, name, {
      configurable: true,
      writable: true,
      value: browser[name].bind(browser),
    })
  }
  Object.defineProperty(browser.HTMLElement.prototype, "scrollIntoView", {
    configurable: true,
    writable: true,
    value: () => {},
  })
  const container = browser.document.createElement("div")
  browser.document.body.appendChild(container)
  const root = createRoot(container as unknown as Element)
  t.after(async () => {
    await React.act(async () => root.unmount())
    await browser.happyDOM.close()
    for (const [key, descriptor] of descriptors) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else Reflect.deleteProperty(globalThis, key)
    }
  })

  await React.act(async () => {
    root.render(
      React.createElement(
        Command,
        null,
        React.createElement(
          CommandList,
          { role: "listbox", "aria-multiselectable": "true", label: "Policies" },
          React.createElement(
            CommandGroup,
            null,
            ["readonly", "second"].map((name) =>
              React.createElement(MultiSelectCommandItem, { key: name, value: name, selected: true }, name),
            ),
            React.createElement(MultiSelectCommandItem, { value: "third", selected: false }, "third"),
          ),
        ),
      ),
    )
  })

  const list = container.querySelector('[role="listbox"]')
  assert.ok(list)
  assert.equal(list.getAttribute("aria-label"), "Policies")
  assert.equal(list.getAttribute("aria-multiselectable"), "true")
  const selected = container.querySelectorAll('[role="option"][aria-selected="true"]')
  assert.equal(selected.length, 2)
  assert.deepEqual(
    [...selected].map((item) => item.textContent),
    ["readonly", "second"],
  )
  assert.equal(container.querySelector('[role="option"][aria-selected="false"]')?.textContent, "third")
})
