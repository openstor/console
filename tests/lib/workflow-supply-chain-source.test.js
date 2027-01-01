import test from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"

const WORKFLOWS_DIR = ".github/workflows"
const workflowFiles = fs
  .readdirSync(WORKFLOWS_DIR)
  .filter((name) => name.endsWith(".yml") || name.endsWith(".yaml"))
  .sort()

function readWorkflow(name) {
  return fs.readFileSync(path.join(WORKFLOWS_DIR, name), "utf8")
}

test("all GitHub Actions external uses are pinned to 40-char commit SHAs", () => {
  assert.ok(workflowFiles.length > 0, "expected at least one workflow file")
  for (const file of workflowFiles) {
    const lines = readWorkflow(file).split("\n")
    for (const [index, line] of lines.entries()) {
      const match = line.match(/^\s*(?:-\s+)?uses:\s*([^\s#]+)/)
      if (!match) continue
      const ref = match[1]
      if (ref.startsWith("./")) continue
      assert.match(
        ref,
        /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)*@[0-9a-f]{40}$/,
        `${file}:${index + 1} must pin external action ${ref} to a 40-char commit SHA`,
      )
      assert.match(line, /#\s*v\d+/, `${file}:${index + 1} should include an inline version comment`)
    }
  }
})

test("all workflows default to empty top-level permissions and explicit job permissions", () => {
  for (const file of workflowFiles) {
    const content = readWorkflow(file)
    assert.match(content, /^permissions:\s*\{\}\s*$/m, `${file} must declare top-level permissions: {}`)
    const jobsSection = content.split(/^jobs:\s*$/m)[1] ?? ""
    const jobBlocks = jobsSection
      .split(/\n(?=  [a-zA-Z0-9_-]+:\s*$)/)
      .filter((block) => /^  [a-zA-Z0-9_-]+:/m.test(block))
    assert.ok(jobBlocks.length > 0, `${file} must define at least one job`)
    for (const block of jobBlocks) {
      const jobName = block.match(/^  ([a-zA-Z0-9_-]+):/m)?.[1] ?? "unknown"
      assert.match(
        block,
        /^    permissions:(?:\s*\{\}|\n(?:      [a-z-]+:\s*(?:read|write|none)\n?)+)/m,
        `${file} job "${jobName}" must declare explicit minimal permissions`,
      )
    }
  }
})

test("workflows do not execute unpinned runtime pnpm dlx/add installs or auto-PR bots", () => {
  for (const file of workflowFiles) {
    const content = readWorkflow(file)
    assert.doesNotMatch(content, /\bpnpm\s+dlx\b/, `${file} must not execute runtime pnpm dlx`)
    assert.doesNotMatch(content, /\bpnpm\s+add\b/, `${file} must not install packages at runtime via pnpm add`)
    assert.doesNotMatch(content, /peter-evans\/create-pull-request/, `${file} must not open automated PRs`)
  }
})

test("build jobs are read-only and only the confirmed release job can publish", () => {
  for (const file of workflowFiles) {
    const content = readWorkflow(file)
    const buildContent = file === "release.yml" ? content.split(/^  publish:\s*$/m)[0] : content
    assert.doesNotMatch(buildContent, /contents:\s*write/, file)
    assert.doesNotMatch(content, /R2_SECRET_ACCESS_KEY|GHCR_TOKEN|docker\s+login/, file)
    assert.doesNotMatch(content, /rustfs-console-latest|console-latest\.zip/i, file)
  }
  const release = readWorkflow("release.yml")
  const publish = release.split(/^  publish:\s*$/m)[1] ?? ""
  assert.match(publish, /if:\s*\$\{\{\s*inputs\.publish_release\s*\}\}/)
  assert.match(publish, /contents:\s*write/)
  assert.match(publish, /gh release create/)
})
