import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import * as React from "react"
import { renderToStaticMarkup } from "react-dom/server"
import ts from "typescript"
import { buildListUserServiceAccountsRequest, createUserServiceAccount } from "../../lib/user-service-account-api"
import type { ServiceAccountAdmin } from "../../lib/service-account-api"

const moduleUrl = (source: string) => `data:text/javascript,${encodeURIComponent(source)}`

async function loadUserNotice() {
  const imports: Record<string, string> = {
    react: import.meta.resolve("react"),
    "react/jsx-runtime": import.meta.resolve("react/jsx-runtime"),
    "react-i18next": moduleUrl("export const useTranslation = () => ({ t: (key) => key });"),
    "@remixicon/react": moduleUrl(
      `import React from "${import.meta.resolve("react")}";
      export const RiDownloadLine = () => React.createElement("span");
      export const RiErrorWarningLine = () => React.createElement("span");`,
    ),
    "@/components/dialog": moduleUrl(
      `import React from "${import.meta.resolve("react")}";
      export const Dialog = ({ children }) => React.createElement("div", null, children);
      export const DialogBody = ({ children }) => React.createElement("div", null, children);
      export const DialogContent = ({ children }) => React.createElement("div", null, children);
      export const DialogFooter = ({ children }) => React.createElement("div", null, children);
      export const DialogHeader = ({ children }) => React.createElement("div", null, children);
      export const DialogTitle = ({ children }) => React.createElement("h2", null, children);`,
    ),
    "@/components/ui/button": moduleUrl(
      `import React from "${import.meta.resolve("react")}";
      export const Button = ({ children, ...props }) => React.createElement("button", props, children);`,
    ),
    "@/components/ui/field": moduleUrl(
      `import React from "${import.meta.resolve("react")}";
      export const Field = ({ children }) => React.createElement("div", null, children);
      export const FieldContent = ({ children }) => React.createElement("div", null, children);
      export const FieldLabel = ({ children, ...props }) => React.createElement("label", props, children);`,
    ),
    "@/components/copy-input": moduleUrl(
      `import React from "${import.meta.resolve("react")}";
      export const CopyInput = ({ id, value }) => React.createElement("input", { id, defaultValue: value, readOnly: true });`,
    ),
    "@/lib/export-file": moduleUrl("export const download = () => {};"),
  }
  const raw = readFileSync(new URL("../../components/user/notice.tsx", import.meta.url), "utf8")
  const transpiled = ts
    .transpileModule(raw, { compilerOptions: { module: ts.ModuleKind.ESNext, jsx: ts.JsxEmit.ReactJSX } })
    .outputText.replace(/from "([^"]+)"/g, (_, specifier: string) => {
      assert.ok(imports[specifier], `Unexpected import: ${specifier}`)
      return `from "${imports[specifier]}"`
    })
  const mod = (await import(moduleUrl(transpiled))) as { UserNotice: React.ComponentType<Record<string, unknown>> }
  return mod.UserNotice
}

test("buildListUserServiceAccountsRequest targets the shared list endpoint with a user query", () => {
  assert.deepEqual(buildListUserServiceAccountsRequest("testuser"), {
    url: "/list-service-accounts",
    params: { user: "testuser" },
  })
})

test("createUserServiceAccount returns { credentials } consumed by UserNotice without losing secretKey", async () => {
  const admin = {
    async putEncryptedJson(_endpoint: string, body: Record<string, unknown>) {
      assert.equal(body.targetUser, "bob")
      return { credentials: { accessKey: "AKIA-BOB-1", secretKey: "SECRET-ONE-TIME-VALUE" } }
    },
    async postEncryptedJson() {
      return null
    },
  } as unknown as ServiceAccountAdmin

  const result = await createUserServiceAccount(admin, "bob", {
    accessKey: "AKIA-BOB-1",
    secretKey: "SECRET-ONE-TIME-VALUE",
  })

  assert.deepEqual(result, {
    credentials: { accessKey: "AKIA-BOB-1", secretKey: "SECRET-ONE-TIME-VALUE" },
  })

  const UserNotice = await loadUserNotice()
  const html = renderToStaticMarkup(
    React.createElement(UserNotice, {
      open: true,
      onOpenChange: () => {},
      data: result,
    }),
  )
  assert.ok(html.includes('value="AKIA-BOB-1"'), html)
  assert.ok(html.includes('value="SECRET-ONE-TIME-VALUE"'), html)
  assert.equal(html.includes("disabled"), false)
})
