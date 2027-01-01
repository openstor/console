import test from "node:test"
import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"

test("root icon16.png and icon32.png referenced by HTML exist and match app icon files", () => {
  for (const name of ["icon16.png", "icon32.png"]) {
    const pub = readFileSync(`public/${name}`)
    const src = readFileSync(`app/${name}`)
    assert.ok(pub.length > 0)
    assert.equal(createHash("sha256").update(pub).digest("hex"), createHash("sha256").update(src).digest("hex"))
  }
})
