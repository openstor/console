import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import ts from "typescript"

const moduleUrl = (source: string) => `data:text/javascript,${encodeURIComponent(source)}`

async function loadMapKind() {
  const raw = readFileSync(new URL("../../hooks/use-account.ts", import.meta.url), "utf8")
  const imports: Record<string, string> = {
    react: import.meta.resolve("react"),
    "@/contexts/api-context": moduleUrl("export const useAdminOptional = () => null;"),
    "@/lib/admin-v3-client": new URL("../../lib/admin-v3-client.ts", import.meta.url).href,
  }
  const transpiled = ts
    .transpileModule(raw, { compilerOptions: { module: ts.ModuleKind.ESNext } })
    .outputText.replace(/from "([^"]+)"/g, (_, specifier: string) => {
      assert.ok(imports[specifier], `Unexpected import: ${specifier}`)
      return `from "${imports[specifier]}"`
    })
  const mod = (await import(moduleUrl(transpiled))) as { mapKind: (kind: string | undefined) => string }
  return mod.mapKind
}

async function loadFormatDisplayVersion() {
  const raw = readFileSync(new URL("../../components/sidebars/version.tsx", import.meta.url), "utf8")
  const imports: Record<string, string> = {
    react: import.meta.resolve("react"),
    "react/jsx-runtime": import.meta.resolve("react/jsx-runtime"),
    "@/lib/config": moduleUrl("export const configManager = { loadConfig: async () => ({}) };"),
    "@/lib/utils": moduleUrl("export const cn = (...args) => args.filter(Boolean).join(' ');"),
    "@/components/ui/sidebar": moduleUrl("export const useSidebar = () => ({ state: 'expanded' });"),
    "@/lib/theme/manifest": moduleUrl("export const getThemeShortName = () => 'OpenStor';"),
  }
  const transpiled = ts
    .transpileModule(raw, { compilerOptions: { module: ts.ModuleKind.ESNext, jsx: ts.JsxEmit.ReactJSX } })
    .outputText.replace(/from "([^"]+)"/g, (_, specifier: string) => {
      assert.ok(imports[specifier], `Unexpected import: ${specifier}`)
      return `from "${imports[specifier]}"`
    })
  const mod = (await import(moduleUrl(transpiled))) as {
    formatDisplayVersion: (version: string | null | undefined) => string
  }
  return mod.formatDisplayVersion
}

test("mapKind preserves OIDC identity kind instead of mislabeling it as IAM", async () => {
  const mapKind = await loadMapKind()
  assert.equal(mapKind("oidc"), "oidc")
  assert.equal(mapKind("root"), "root")
  assert.equal(mapKind("service"), "service-account")
  assert.equal(mapKind("sts"), "sts")
  assert.equal(mapKind("iam"), "iam")
  assert.equal(mapKind(undefined), "iam")
})

test("formatDisplayVersion does not prefix v before OpenStor RELEASE tags", async () => {
  const formatDisplayVersion = await loadFormatDisplayVersion()
  assert.equal(formatDisplayVersion("RELEASE.2026-12-31T00-00-00Z"), "RELEASE.2026-12-31T00-00-00Z")
  assert.equal(formatDisplayVersion("1.2.3"), "v1.2.3")
  assert.equal(formatDisplayVersion("v1.2.3"), "v1.2.3")
  assert.equal(formatDisplayVersion("dev"), "dev")
  assert.equal(formatDisplayVersion(null), "")
  assert.equal(formatDisplayVersion("   "), "")
})
