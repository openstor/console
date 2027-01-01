import test from "node:test"
import assert from "node:assert/strict"
import { existsSync } from "node:fs"

const displayModuleUrl = new URL("../../components/user/identity-display.ts", import.meta.url)

async function loadIdentityDisplay() {
  assert.ok(existsSync(displayModuleUrl), "identity display helpers must exist")
  return import(displayModuleUrl.href)
}

test("known identity statuses use localized labels while unknown statuses remain visible", async () => {
  const { localizeIdentityStatus } = await loadIdentityDisplay()
  const translations: Record<string, string> = { Enabled: "已启用", Disabled: "已禁用" }
  const translate = (key: string) => translations[key] ?? key

  assert.equal(localizeIdentityStatus("enabled", translate), "已启用")
  assert.equal(localizeIdentityStatus("disabled", translate), "已禁用")
  assert.equal(localizeIdentityStatus("pending", translate), "pending")
})

test("filtered empty collections do not show creation copy", async () => {
  const { resolveIdentityEmptyState } = await loadIdentityDisplay()
  const copy = {
    emptyTitle: "No Access Keys",
    emptyDescription: "Create a new access key to get started.",
    noDataTitle: "No Data",
  }

  assert.deepEqual(resolveIdentityEmptyState("missing-key", copy), {
    title: "No Data",
    description: "",
  })
  assert.deepEqual(resolveIdentityEmptyState("   ", copy), {
    title: "No Data",
    description: "",
  })
  assert.deepEqual(resolveIdentityEmptyState("", copy), {
    title: "No Access Keys",
    description: "Create a new access key to get started.",
  })
})
