import test from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"

const source = fs.readFileSync(".github/workflows/ci.yml", "utf8")
const checkJob = source.match(/  check:\n[\s\S]*?(?=\n  [a-z])/)?.[0] ?? source

test("formatting CI checks Prettier without running lint fixes", () => {
  assert.match(checkJob, /- name: Format check\n\s+run: pnpm format:check/)
  assert.doesNotMatch(checkJob, /pnpm run lint:fix/)
  assert.doesNotMatch(checkJob, /Auto-fix formatting/)
})
