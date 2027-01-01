import test from "node:test"
import assert from "node:assert/strict"
import { existsSync, readFileSync, readdirSync } from "node:fs"
import { fileURLToPath } from "node:url"
import path from "node:path"

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..")

test("per-bucket CORS editor surface is absent because server only implements compatibility dummy GET", () => {
  const infoSrc = readFileSync(path.join(repoRoot, "components/buckets/info.tsx"), "utf8")
  for (const forbidden of [
    "putBucketCors",
    "deleteBucketCors",
    "getBucketCors",
    "bucket.cors.edit",
    "showCorsModal",
    "bucket-cors",
    't("Bucket CORS")',
    "which browser origins are allowed",
  ]) {
    assert.equal(infoSrc.includes(forbidden), false, `info.tsx still references ${forbidden}`)
  }

  const hookSrc = readFileSync(path.join(repoRoot, "hooks/use-bucket.ts"), "utf8")
  for (const forbidden of ["PutBucketCorsCommand", "DeleteBucketCorsCommand", "putBucketCors", "deleteBucketCors"]) {
    assert.equal(hookSrc.includes(forbidden), false, `use-bucket.ts still references ${forbidden}`)
  }

  const capSrc = readFileSync(path.join(repoRoot, "lib/permission-capabilities.ts"), "utf8")
  assert.equal(capSrc.includes('"bucket.cors.edit"'), false)

  assert.equal(existsSync(path.join(repoRoot, "lib/bucket-cors.ts")), false, "lib/bucket-cors.ts must be deleted")
  const bcHelper = readFileSync(path.join(repoRoot, "lib/bucket-configuration.ts"), "utf8")
  assert.equal(bcHelper.includes("NoSuchCORSConfiguration"), false)
  const readme = readFileSync(path.join(repoRoot, "README.md"), "utf8")
  assert.equal(readme.includes("tags, CORS, quota"), false)
})

test("all 16 locale files share identical key sets and carry no Bucket CORS editor keys", () => {
  const dir = path.join(repoRoot, "i18n/locales")
  const files = readdirSync(dir)
    .filter((f) => f.endsWith(".json"))
    .sort()
  assert.equal(files.length, 16)
  const en = JSON.parse(readFileSync(path.join(dir, "en-US.json"), "utf8")) as Record<string, string>
  const enKeys = Object.keys(en).sort()
  assert.equal("Bucket CORS" in en, false)
  assert.equal("Control who can access this bucket and which browser origins are allowed." in en, false)
  for (const f of files) {
    const obj = JSON.parse(readFileSync(path.join(dir, f), "utf8")) as Record<string, string>
    assert.deepEqual(Object.keys(obj).sort(), enKeys, `locale key mismatch: ${f}`)
  }
})
