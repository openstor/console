import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import * as React from "react"
import { renderToStaticMarkup } from "react-dom/server"
import ts from "typescript"
import type { UserEditPolicies as UserEditPoliciesComponent } from "../../components/user/edit/policies"

const source = ts.transpileModule(readFileSync("components/user/edit/policies.tsx", "utf8"), {
  compilerOptions: { module: ts.ModuleKind.ESNext, jsx: ts.JsxEmit.ReactJSX },
}).outputText
const dom = `import { createElement as h, forwardRef } from "${import.meta.resolve("react")}";`
const mocks: Record<string, string> = {
  "react-i18next": "export const useTranslation = () => ({ t: (key) => key });",
  "@remixicon/react": "export const RiArrowDownSLine = () => null, RiCheckLine = () => null;",
  "@/components/ui/button":
    dom +
    'export const Button = forwardRef(({variant, size, ...props}, ref) => h("button", {...props, ref}, props.children));',
  "@/components/ui/badge": dom + 'export const Badge = ({variant, ...props}) => h("span", props, props.children);',
  "@/components/ui/field":
    dom +
    'export const Field = (props) => h("div", props, props.children); export const FieldContent = (props) => h("div", props, props.children); export const FieldLabel = (props) => h("label", props, props.children);',
  "@/components/ui/popover":
    dom +
    'export const Popover = (props) => h("div", null, props.children); export const PopoverTrigger = ({render}) => render; export const PopoverContent = ({children, ...props}) => h("div", props, children);',
  "@/components/ui/command":
    dom +
    'export const Command = (props) => h("div", null, props.children); export const CommandEmpty = (props) => h("div", null, props.children); export const CommandGroup = (props) => h("div", null, props.children); export const CommandInput = (props) => h("input", props); export const CommandItem = (props) => h("div", props, props.children); export const CommandList = (props) => h("div", props, props.children);',
  "@/components/user/multi-select-command-item":
    dom +
    'export const MultiSelectCommandItem = ({selected, onSelect, ...props}) => h("div", {...props, role: "option", "aria-selected": selected}, props.children);',
  "@/lib/utils": 'export const cn = (...values) => values.filter(Boolean).join(" ");',
}
const rewritten = source.replace(/from "([^"]+)"/g, (_, specifier: string) => {
  const replacement = mocks[specifier]
    ? `data:text/javascript,${encodeURIComponent(mocks[specifier])}`
    : import.meta.resolve(specifier)
  return `from "${replacement}"`
})
const { UserEditPolicies } = (await import(`data:text/javascript,${encodeURIComponent(rewritten)}`)) as {
  UserEditPolicies: typeof UserEditPoliciesComponent
}

function renderSelector(disabled = false) {
  return renderToStaticMarkup(
    React.createElement(UserEditPolicies, {
      value: ["readonly"],
      options: [
        { label: "readonly", value: "readonly" },
        { label: "a-policy-name-that-does-not-fit-a-narrow-screen", value: "long-policy" },
      ],
      disabled,
      onChange: () => {},
    }),
  )
}

test("user policy selector exposes multi-select semantics and its current selection", () => {
  const html = renderSelector()
  assert.match(html, /aria-haspopup="listbox"/)
  assert.match(html, /aria-multiselectable="true"/)
  assert.match(html, /role="listbox"/)
  assert.match(html, /aria-label="Policy: readonly"/)
  assert.match(html, /aria-label="Search Policy"/)
  assert.match(html, /aria-selected="true"/)
})

test("user policy selector constrains its trigger, popover, and selected badges to narrow screens", () => {
  const html = renderSelector()
  assert.match(html, /w-full min-w-0 justify-between/)
  assert.match(html, /w-\(--anchor-width\) max-w-\(--available-width\)/)
  assert.match(html, /max-w-full whitespace-normal/)
  assert.match(html, /break-all/)
})
