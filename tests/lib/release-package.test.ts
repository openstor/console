import test from "node:test"
import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { execFileSync, spawnSync } from "node:child_process"

function packageZip(tag = "dev") {
  const temporary = mkdtempSync(path.join(tmpdir(), "openstor-console-package-"))
  const exportRoot = path.join(temporary, "export")
  const output = path.join(temporary, "dist")
  mkdirSync(exportRoot, { recursive: true })
  writeFileSync(path.join(exportRoot, "index.html"), "<!doctype html><title>OpenStor test</title>\n")
  const commit = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim()
  const result = spawnSync(
    "python3",
    ["scripts/package-release.py", "--skip-build", "--static-root", exportRoot, "--tag", tag, "--out", output],
    {
      cwd: process.cwd(),
      encoding: "utf8",
      env: {
        ...process.env,
        OPENSTOR_CONSOLE_BUILD_VERSION: tag,
        OPENSTOR_CONSOLE_BUILD_COMMIT: commit,
      },
    },
  )
  return { temporary, output, result, commit }
}

test("release archive contains font and npm notices, an SBOM, provenance and a matching SHA-256", (t) => {
  const { temporary, output, result, commit } = packageZip()
  t.after(() => rmSync(temporary, { recursive: true, force: true }))
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`)
  const zip = path.join(output, "openstor-console-dev.zip")
  const digest = createHash("sha256").update(readFileSync(zip)).digest("hex")
  assert.match(result.stdout, new RegExp(`SHA256 ${digest}`))
  assert.equal(readFileSync(`${zip}.sha256`, "utf8"), `${digest}  openstor-console-dev.zip\n`)

  const inspection = spawnSync(
    "python3",
    [
      "-c",
      `import json, sys, zipfile
with zipfile.ZipFile(sys.argv[1]) as archive:
    names = archive.namelist()
    sbom = json.loads(archive.read("sbom.json"))
    provenance = json.loads(archive.read("provenance.json"))
    notices = archive.read("THIRD_PARTY_NOTICES.txt").decode()
    fonts = [archive.read(name).decode() for name in (
        "licenses/Archivo-OFL.txt",
        "licenses/Geist-OFL.txt",
        "licenses/Geist-Mono-OFL.txt",
    )]
    print(json.dumps({
        "missing": [name for name in (
            "index.html", "LICENSE", "NOTICE", "CREDITS", "provenance.json",
            "sbom.json", "THIRD_PARTY_NOTICES.txt",
            "licenses/Archivo-OFL.txt", "licenses/Geist-OFL.txt", "licenses/Geist-Mono-OFL.txt",
        ) if name not in names],
        "bomFormat": sbom.get("bomFormat"),
        "components": {component["name"]: component["version"] for component in sbom["components"]},
        "commit": provenance["build"]["commit"],
        "mitNotice": "MIT License" in notices,
        "oflTexts": all("SIL OPEN FONT LICENSE" in text and "DISCLAIMER" in text for text in fonts),
    }))`,
      zip,
    ],
    { encoding: "utf8" },
  )
  assert.equal(inspection.status, 0, inspection.stderr)
  const evidence = JSON.parse(inspection.stdout)
  assert.deepEqual(evidence.missing, [])
  assert.equal(evidence.bomFormat, "CycloneDX")
  assert.equal(evidence.components.next, "16.4.6")
  assert.equal(evidence.components.react, "19.2.7")
  assert.equal(evidence.components["@aws-sdk/client-s3"], "3.1108.0")
  assert.equal(evidence.commit, commit)
  assert.equal(evidence.mitNotice, true)
  assert.equal(evidence.oflTexts, true)
})

for (const tag of ["latest", "definitely-not-an-existing-openstor-tag"]) {
  test(`packaging rejects floating or unverified release tag ${tag}`, (t) => {
    const { temporary, result } = packageZip(tag)
    t.after(() => rmSync(temporary, { recursive: true, force: true }))
    assert.notEqual(result.status, 0)
    assert.match(`${result.stdout}\n${result.stderr}`, /tag|commit/i)
  })
}

test("package-release clean worktree guard rejects dirty source by default for non-dev tags unless allow-dirty-source is set", () => {
  const script = `import importlib.util, sys
sys.path.insert(0, "scripts")
spec = importlib.util.spec_from_file_location("pkg", "scripts/package-release.py")
m = importlib.util.module_from_spec(spec)
spec.loader.exec_module(m)
# Current Console repo working tree has uncommitted v3 changes: helper must raise SystemExit.
try:
    m.ensure_clean_worktree()
    sys.exit(1)
except SystemExit as exc:
    if not isinstance(exc.code, str):
        sys.exit(2)
# Simulate clean worktree status: must pass.
m.git_commit = lambda *args: ""
m.ensure_clean_worktree()
print("DIRTY_GUARD_OK")
`
  const res = spawnSync("python3", ["-B", "-c", script], { cwd: process.cwd(), encoding: "utf8" })
  assert.equal(
    res.status,
    0,
    `${res.stdout}
${res.stderr}`,
  )
  assert.match(res.stdout, /DIRTY_GUARD_OK/)
})
