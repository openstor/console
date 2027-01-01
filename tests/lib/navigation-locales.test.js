import test from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"

const localeDir = path.resolve("i18n/locales")
const labels = [
  "Data Management",
  "Identity",
  "Operations",
  "Administration",
  "Buckets",
  "Lifecycle",
  "Access Keys",
  "Policies",
  "User Groups",
  "Users",
  "OIDC Settings",
  "Running Status",
  "System Setting",
]

function readLocale(file) {
  return JSON.parse(fs.readFileSync(path.join(localeDir, file), "utf8"))
}

test("every locale translates the retained OpenStor navigation labels", () => {
  const enUS = readLocale("en-US.json")
  for (const file of fs.readdirSync(localeDir).filter((file) => file.endsWith(".json"))) {
    const locale = readLocale(file)
    for (const key of labels) {
      assert.equal(typeof locale[key], "string", `${file}: ${key}`)
      assert.ok(locale[key].trim(), `${file}: ${key}`)
    }
    assert.equal(typeof locale["Main navigation"], "string", file)
  }
  assert.ok(enUS["Main navigation"])
})
