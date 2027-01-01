import test from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"

const read = (file) => fs.readFileSync(file, "utf8")

test("new user dialog distinguishes assignment loading errors and keeps actions fixed", () => {
  const source = read("components/user/new-form.tsx")

  assert.match(source, /const \[loading, setLoading\] = React\.useState\(false\)/)
  assert.match(source, /const \[loadError, setLoadError\] = React\.useState\(""\)/)
  assert.match(source, /let cancelled = false/)
  assert.match(source, /grid-rows-\[auto_minmax\(0,1fr\)_auto\]/)
  assert.match(source, /<form\s+className="contents"\s+onSubmit=/)
  assert.match(source, /min-h-0[^\"]*overflow-y-auto overscroll-contain/)
  assert.match(source, /className="min-h-10 w-full min-w-0 justify-between gap-2"/)
  assert.match(source, /<FieldError id="new-user-access-key-error">/)
  assert.doesNotMatch(source, /max-h-\[80vh\]/)
})

test("credential result prevents accidental dismissal and names copy actions", () => {
  const notice = read("components/user/notice.tsx")
  const copyInput = read("components/copy-input.tsx")

  assert.match(notice, /showCloseButton=\{false\}/)
  assert.match(notice, /The secret key is shown only once\. Copy or export it before closing\./)
  assert.match(notice, /copyLabel=\{`\$\{t\("Copy"\)\} \$\{t\("Access Key"\)\}`\}/)
  assert.match(notice, /t\("Close"\)/)
  assert.match(notice, /t\("Download"\)/)
  assert.match(copyInput, /copyLabel\?: string/)
  assert.match(copyInput, /const resolvedCopyLabel = copyLabel \?\? t\("Copy"\)/)
})

test("batch policy dialog loads safely and cannot submit an empty selection", () => {
  const source = read("components/user-group/set-policies-multiple.tsx")

  assert.match(source, /const \[loading, setLoading\] = React\.useState\(false\)/)
  assert.match(source, /const \[loadError, setLoadError\] = React\.useState\(""\)/)
  assert.match(source, /let cancelled = false/)
  assert.match(source, /grid-rows-\[auto_minmax\(0,1fr\)_auto\]/)
  assert.match(source, /<form\s+className="contents"\s+onSubmit=/)
  assert.match(
    source,
    /disabled=\{\s*!canManageAction\s*\|\|\s*!checked\.length\s*\|\|\s*!checkedKeys\.length\s*\|\|\s*loading\s*\|\|\s*Boolean\(loadError\)\s*\|\|\s*submitting\s*\}/,
  )
  assert.match(source, /<DialogFooter>/)
})
