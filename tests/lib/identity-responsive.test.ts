import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"

const read = (file: string) => readFileSync(file, "utf8")

test("long account and dialog identities wrap instead of overflowing narrow containers", () => {
  const account = read("app/(dashboard)/account/page.tsx")
  assert.match(account, /<section className="min-w-0 border p-4">/)
  assert.match(account, /<dd className="break-all font-medium">\{displayName \|\| "-"\}<\/dd>/)

  for (const file of ["components/user/edit-form.tsx", "components/user-group/edit-form.tsx"]) {
    assert.match(read(file), /<DialogTitle className="break-all">/)
  }
})

test("identity tables localize their empty states instead of using shared English defaults", () => {
  for (const [file, caption] of [
    ["components/user-group/members.tsx", "Members"],
    ["components/user-group/policies.tsx", "Policies"],
    ["components/user-group/set-policies-multiple.tsx", "Policies"],
  ] as const) {
    const source = read(file)
    assert.match(source, new RegExp(`caption=\\{t\\("${caption}"\\)\\}`), file)
    assert.match(source, /emptyTitle=\{t\("No Data"\)\}/, file)
    assert.match(source, /emptyDescription=""/, file)
  }
})

test("identity pages wire localized statuses and search-aware empty copy into their tables", () => {
  const account = read("app/(dashboard)/account/page.tsx")
  const users = read("app/(dashboard)/users/page.tsx")
  assert.match(account, /localizeIdentityStatus\(info\.status, t\)/)
  assert.match(users, /localizeIdentityStatus\(row\.original\.status, t\)/)

  for (const file of [
    "app/(dashboard)/access-keys/page.tsx",
    "app/(dashboard)/policies/page.tsx",
    "app/(dashboard)/user-groups/page.tsx",
    "app/(dashboard)/users/page.tsx",
    "components/user/edit/access-keys.tsx",
  ]) {
    const source = read(file)
    assert.match(source, /resolveIdentityEmptyState\(/, file)
    assert.match(source, /emptyTitle=\{emptyState\.title\}/, file)
    assert.match(source, /emptyDescription=\{emptyState\.description\}/, file)
  }
})
