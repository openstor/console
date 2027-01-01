import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { act, createElement } from "react"
import { createRoot } from "react-dom/client"
import { Window } from "happy-dom"
import ts from "typescript"

const path = new URL("../../contexts/storage-unit-context.tsx", import.meta.url)
const source = ts
  .transpileModule(readFileSync(path, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.ESNext, jsx: ts.JsxEmit.ReactJSX },
  })
  .outputText.replace(
    /from "(react(?:\/jsx-runtime)?|react-i18next)"/g,
    (_, specifier: string) => `from "${import.meta.resolve(specifier)}"`,
  )
  .replace(
    /from "react-i18next"/g,
    `from "data:text/javascript,${encodeURIComponent('export const useTranslation = () => ({i18n: {resolvedLanguage: "en-US"}});')}"`,
  )
const { StorageUnitProvider, useStorageUnitSystem, useFormatBytes } = (await import(
  `data:text/javascript,${encodeURIComponent(source)}`
)) as typeof import("../../contexts/storage-unit-context")

function SaveControl() {
  const { save } = useStorageUnitSystem()
  return createElement("button", { onClick: () => void save("decimal") }, "Save storage units")
}

function Display({ bytes }: { bytes: number }) {
  const formatBytes = useFormatBytes()
  return createElement("output", null, formatBytes(bytes))
}

test("storage unit preference is a non-secret localStorage UI preference", async (t) => {
  const browser = new Window({ url: "https://console.example.test" })
  const globals = {
    window: browser,
    document: browser.document,
    localStorage: browser.localStorage,
    IS_REACT_ACT_ENVIRONMENT: true,
  }
  const previous = Object.keys(globals).map(
    (name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const,
  )
  for (const [name, value] of Object.entries(globals)) {
    Object.defineProperty(globalThis, name, { value, writable: true, configurable: true })
  }
  const host = browser.document.createElement("div")
  browser.document.body.append(host)
  const root = createRoot(host as unknown as Element)
  t.after(async () => {
    await act(async () => root.unmount())
    await browser.happyDOM.close()
    for (const [name, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor)
      else Reflect.deleteProperty(globalThis, name)
    }
  })
  const view = (key: string) =>
    createElement(
      StorageUnitProvider,
      { key },
      createElement(SaveControl),
      createElement(Display, { bytes: 1000 }),
      createElement(Display, { bytes: 1024 }),
    )
  const formatted = () => [...host.querySelectorAll("output")].map((output) => output.textContent)

  browser.localStorage.setItem("openstor.console.storage-units", "binary")
  await act(async () => root.render(view("initial")))
  assert.deepEqual(formatted(), ["1,000 B", "1.0 KiB"])

  await act(async () => host.querySelector("button")!.click())
  assert.deepEqual(formatted(), ["1.0 KB", "1.0 KB"])
  assert.equal(browser.localStorage.getItem("openstor.console.storage-units"), "decimal")
})
