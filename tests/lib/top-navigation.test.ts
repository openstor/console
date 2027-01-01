import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import * as React from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { Window } from "happy-dom"
import ts from "typescript"
import type { NavItem } from "../../types/app-config"

const moduleUrl = (source: string) => `data:text/javascript,${encodeURIComponent(source)}`
const reactUrl = import.meta.resolve("react")

function transpile(relativePath: string, mocks: Record<string, string> = {}) {
  const source = ts.transpileModule(readFileSync(new URL(relativePath, import.meta.url), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.ESNext, jsx: ts.JsxEmit.ReactJSX },
  }).outputText
  return source.replace(/from "([^"]+)"/g, (_, specifier: string) => {
    const resolved = mocks[specifier] ?? import.meta.resolve(specifier)
    return `from "${resolved}"`
  })
}

const { getIconComponent } = (await import(
  moduleUrl(transpile("../../lib/icon-map.tsx"))
)) as typeof import("../../lib/icon-map")
const navsModule = (await import(moduleUrl(transpile("../../config/navs.ts")))) as {
  default: NavItem[]
  footerNavs: NavItem[]
}

const pageHeaderMocks = {
  "react-i18next": moduleUrl(
    'export const useTranslation = () => ({ t: (key) => key, i18n: { resolvedLanguage: "en" } });',
  ),
  "@/lib/utils": moduleUrl('export const cn = (...values) => values.filter(Boolean).join(" ");'),
}
const { PageHeader } = (await import(
  moduleUrl(transpile("../../components/page-header.tsx", pageHeaderMocks))
)) as typeof import("../../components/page-header")

const mobileUrl = moduleUrl(
  "let mobile = false; export const setMobile = (value) => { mobile = value; }; export const useIsMobile = () => mobile;",
)
const breadcrumbStateUrl = moduleUrl(
  "let items = []; export const setBreadcrumbs = (value) => { items = value; }; export const getNavigationBreadcrumbs = () => items;",
)
const dom = `import { createElement as h, cloneElement, Fragment } from "${reactUrl}";`
const topNavMocks = {
  "next/link": moduleUrl(
    dom + 'export default function Link({ href, children, ...props }) { return h("a", { href, ...props }, children); }',
  ),
  "next/navigation": moduleUrl(
    'export const usePathname = () => "/browser"; export const useSearchParams = () => new URLSearchParams();',
  ),
  "react-i18next": moduleUrl("export const useTranslation = () => ({ t: (key) => key });"),
  "@/components/ui/breadcrumb": moduleUrl(
    dom +
      `
      export const Breadcrumb = (props) => h("nav", props);
      export const BreadcrumbList = (props) => h("ol", { ...props, "data-slot": "breadcrumb-list" });
      export const BreadcrumbItem = (props) => h("li", { ...props, "data-slot": "breadcrumb-item" });
      export const BreadcrumbLink = ({ render, ...props }) => cloneElement(render, { ...props, "data-slot": "breadcrumb-link" });
      export const BreadcrumbPage = (props) => h("span", { ...props, "data-slot": "breadcrumb-page", "aria-current": "page" });
      export const BreadcrumbSeparator = () => h("li", { "data-slot": "breadcrumb-separator", "aria-hidden": "true" }, "/");
      export const BreadcrumbEllipsis = () => h("span", { "data-slot": "breadcrumb-ellipsis", "aria-hidden": "true" }, "…");
      `,
  ),
  "@/components/ui/dropdown-menu": moduleUrl(
    dom +
      `
      export const DropdownMenu = ({ children }) => h(Fragment, null, children);
      export const DropdownMenuTrigger = ({ children, ...props }) => h("button", props, children);
      export const DropdownMenuContent = ({ children, align, side, ...props }) => h("div", { ...props, "data-slot": "dropdown-menu-content" }, children);
      export const DropdownMenuItem = ({ render, children, ...props }) => {
        if (!render) return h("div", props, children);
        return cloneElement(render, props, children === undefined ? render.props.children : children);
      };
      `,
  ),
  "@/config/navs": moduleUrl("export default []; export const footerNavs = [];"),
  "@/hooks/use-permissions": moduleUrl("export const usePermissions = () => ({ canAccessPath: () => true });"),
  "@/lib/navigation-breadcrumbs": breadcrumbStateUrl,
  "@/hooks/use-mobile": mobileUrl,
}
const { TopNavBreadcrumb } = (await import(
  moduleUrl(transpile("../../components/top-nav-breadcrumb.tsx", topNavMocks))
)) as typeof import("../../components/top-nav-breadcrumb")
const mobileControls = (await import(mobileUrl)) as { setMobile: (value: boolean) => void }
const breadcrumbControls = (await import(breadcrumbStateUrl)) as {
  setBreadcrumbs: (items: { label: string; href?: string }[]) => void
}

function renderBreadcrumbs(items: { label: string; href?: string }[], isMobile: boolean) {
  breadcrumbControls.setBreadcrumbs(items)
  mobileControls.setMobile(isMobile)
  return renderToStaticMarkup(React.createElement(TopNavBreadcrumb))
}

function inlineLabels(root: unknown) {
  const trail = (root as Element).querySelector('[data-slot="breadcrumb-list"]')!.cloneNode(true) as Element
  trail.querySelectorAll('[data-slot="dropdown-menu-content"]').forEach((menu) => menu.remove())
  return Array.from(trail.querySelectorAll('[data-slot="breadcrumb-link"], [data-slot="breadcrumb-page"]')).map(
    (item) => item.textContent,
  )
}

test("every configured navigation icon resolves, including footer children", () => {
  const visit = (items: NavItem[]) => {
    for (const item of items) {
      if (item.icon) assert.ok(getIconComponent(item.icon), `Missing icon component for ${item.icon}`)
      if (item.children) visit(item.children)
    }
  }
  visit([...navsModule.default, ...navsModule.footerNavs])
})

test("PageHeader gives plain string titles an h1 and preserves explicit heading content", () => {
  const stringTitle = renderToStaticMarkup(React.createElement(PageHeader, { title: "System Setting" }))
  assert.match(stringTitle, /<h1>System Setting<\/h1>/)

  const nodeTitle = renderToStaticMarkup(
    React.createElement(PageHeader, { title: React.createElement("h2", null, "Custom title") }),
  )
  assert.match(nodeTitle, /<h2>Custom title<\/h2>/)
  assert.doesNotMatch(nodeTitle, /<h1>/)

  const children = renderToStaticMarkup(
    React.createElement(PageHeader, { title: "Ignored" }, React.createElement("h2", null, "Explicit children")),
  )
  assert.match(children, /<h2>Explicit children<\/h2>/)
  assert.doesNotMatch(children, /Ignored|<h1>/)
})

test("wide breadcrumbs keep the complete trail inline", (t) => {
  const browser = new Window()
  t.after(() => browser.happyDOM.close())
  browser.document.body.innerHTML = renderBreadcrumbs(
    [
      { label: "Buckets", href: "/browser" },
      { label: "bucket", href: "/browser?bucket=bucket" },
      { label: "folder", href: "/browser?bucket=bucket&key=folder" },
      { label: "current" },
    ],
    false,
  )
  assert.equal(browser.document.querySelector('[aria-label="Path"]'), null)
  assert.deepEqual(inlineLabels(browser.document.body), ["Buckets", "bucket", "folder", "current"])
})

test("mobile breadcrumbs collapse middle links into an accessible titled path menu", (t) => {
  const browser = new Window()
  t.after(() => browser.happyDOM.close())
  browser.document.body.innerHTML = renderBreadcrumbs(
    [
      { label: "Buckets", href: "/browser" },
      { label: "bucket", href: "/browser?bucket=bucket" },
      { label: "folder", href: "/browser?bucket=bucket&key=folder" },
      { label: "a-long-current-object-name" },
    ],
    true,
  )

  const trigger = browser.document.querySelector('button[aria-label="Path"]')
  assert.ok(trigger)
  assert.equal(trigger.getAttribute("type"), "button")
  assert.ok(trigger.querySelector('[data-slot="breadcrumb-ellipsis"]'))
  assert.deepEqual(inlineLabels(browser.document.body), ["Buckets", "a-long-current-object-name"])

  const menuLinks = Array.from(
    browser.document.querySelectorAll('[data-slot="dropdown-menu-content"] a'),
  ) as unknown as HTMLAnchorElement[]
  assert.deepEqual(
    menuLinks.map((link) => link.textContent),
    ["bucket", "folder"],
  )
  assert.deepEqual(
    menuLinks.map((link) => link.getAttribute("title")),
    ["bucket", "folder"],
  )

  const current = browser.document.querySelector('[data-slot="breadcrumb-page"]')!
  assert.equal(current.getAttribute("title"), "a-long-current-object-name")
  for (const token of ["flex-1", "min-w-0", "truncate"]) assert.ok(current.className.includes(token))
  assert.match(browser.document.querySelector('[data-slot="breadcrumb-item"]')!.className, /max-w-1\/4/)
})

test("short mobile breadcrumb trails remain inline", (t) => {
  const browser = new Window()
  t.after(() => browser.happyDOM.close())
  browser.document.body.innerHTML = renderBreadcrumbs(
    [{ label: "Buckets", href: "/browser" }, { label: "bucket", href: "/browser?bucket=bucket" }, { label: "current" }],
    true,
  )
  assert.equal(browser.document.querySelector('[aria-label="Path"]'), null)
  assert.deepEqual(inlineLabels(browser.document.body), ["Buckets", "bucket", "current"])
})
