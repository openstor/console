import test from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import { readFileSync } from "node:fs"
import * as React from "react"
import { renderToStaticMarkup } from "react-dom/server"
import ts from "typescript"

const moduleUrl = (source: string) => `data:text/javascript,${encodeURIComponent(source)}`

function withBasePath(href: string): string {
  return href.startsWith("/") ? `/openstor/console${href}` : href
}

async function importAccountPage() {
  const imports: Record<string, string> = {
    react: import.meta.resolve("react"),
    "react/jsx-runtime": import.meta.resolve("react/jsx-runtime"),
    "next/link": moduleUrl(
      `import React from "${import.meta.resolve("react")}";
      export default function Link({ href, children, ...props }) {
        const resolved = typeof href === "string" && href.startsWith("/") ? "/openstor/console" + href : href;
        return React.createElement("a", { href: resolved, ...props }, children);
      }`,
    ),
    "react-i18next": moduleUrl("export const useTranslation = () => ({ t: (key) => key });"),
    "@remixicon/react": moduleUrl(
      `import React from "${import.meta.resolve("react")}";
      export const RiRefreshLine = () => React.createElement("span");
      export const RiShieldKeyholeLine = () => React.createElement("span");
      export const RiArrowLeftLine = () => React.createElement("span");`,
    ),
    "@/components/ui/alert": moduleUrl(
      `import React from "${import.meta.resolve("react")}";
      export const Alert = ({ children }) => React.createElement("div", null, children);
      export const AlertDescription = ({ children }) => React.createElement("div", null, children);`,
    ),
    "@/components/ui/badge": moduleUrl(
      `import React from "${import.meta.resolve("react")}";
      export const Badge = ({ children }) => React.createElement("span", null, children);`,
    ),
    "@/components/ui/button": moduleUrl(
      `import React from "${import.meta.resolve("react")}";
      export const Button = ({ render, children, ...props }) => render ? React.cloneElement(render, props) : React.createElement("button", props, children);`,
    ),
    "@/components/ui/skeleton": moduleUrl(
      `import React from "${import.meta.resolve("react")}";
      export const Skeleton = () => React.createElement("div");`,
    ),
    "@/components/page": moduleUrl(
      `import React from "${import.meta.resolve("react")}";
      export const Page = ({ children }) => React.createElement("main", null, children);`,
    ),
    "@/components/page-header": moduleUrl(
      `import React from "${import.meta.resolve("react")}";
      export const PageHeader = ({ actions, children }) => React.createElement("header", null, children, actions);`,
    ),
    "@/hooks/use-account": moduleUrl("export const useAccount = () => ({ getAccountInfo: async () => null });"),
    "@/lib/account-display": new URL("../../lib/account-display.ts", import.meta.url).href,
    "@/components/user/identity-display": new URL("../../components/user/identity-display.ts", import.meta.url).href,
  }

  const transpile = async (relPath: string) => {
    const raw = readFileSync(new URL(relPath, import.meta.url), "utf8")
    const transpiled = ts
      .transpileModule(raw, {
        compilerOptions: { module: ts.ModuleKind.ESNext, jsx: ts.JsxEmit.ReactJSX },
      })
      .outputText.replace(/from "([^"]+)"/g, (_, specifier: string) => {
        assert.ok(imports[specifier], `Unexpected import ${specifier} in ${relPath}`)
        return `from "${imports[specifier]}"`
      })
    return (await import(moduleUrl(transpiled))).default
  }

  return {
    AccountPage: await transpile("../../app/(dashboard)/account/page.tsx"),
    AccountSecurityPage: await transpile("../../app/(dashboard)/account/security/page.tsx"),
  }
}

test("Account and Security pages pass app-relative hrefs to next/link without doubling basePath", async () => {
  const { AccountPage, AccountSecurityPage } = await importAccountPage()

  const accountHtml = renderToStaticMarkup(React.createElement(AccountPage))
  assert.ok(accountHtml.includes(`href="${withBasePath("/account/security")}"`), accountHtml)
  assert.equal(accountHtml.includes("/openstor/console/openstor/console"), false)

  const securityHtml = renderToStaticMarkup(React.createElement(AccountSecurityPage))
  assert.ok(securityHtml.includes(`href="${withBasePath("/account")}"`), securityHtml)
  assert.equal(securityHtml.includes("/openstor/console/openstor/console"), false)
})

test("no next/link component passes buildRoute or links to the removed /config route", () => {
  const files: string[] = []
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = `${dir}/${entry.name}`
      if (entry.isDirectory()) walk(full)
      else if (/\.(ts|tsx)$/.test(entry.name)) files.push(full)
    }
  }
  walk("app")
  walk("components")

  for (const file of files) {
    const source = fs.readFileSync(file, "utf8")
    assert.doesNotMatch(source, /<Link\b[^>]*href=\{buildRoute\(/, `${file} must not pass buildRoute to next/link`)
    assert.doesNotMatch(source, /<Link\b[^>]*href=["']\/config["']/, `${file} must not link to removed /config route`)
  }
  assert.equal(fs.existsSync("app/(dashboard)/settings/page.tsx"), true)
})
