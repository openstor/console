import test from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import { createHash } from "node:crypto"

test("old Go backend, deployment and unsupported product surfaces are absent", () => {
  for (const path of [
    "cmd",
    "internal",
    "deploy",
    "buildscripts",
    "go.mod",
    "go.sum",
    "Dockerfile.release",
    "app/(dashboard)/license",
    "app/(dashboard)/sse",
    "app/(dashboard)/site-replication",
    "app/(dashboard)/vectors",
    "app/(dashboard)/table-catalog",
    "app/(dashboard)/pool-expand",
    "app/(dashboard)/rebalance",
    "app/(dashboard)/pool-decommission",
    "app/(dashboard)/on-demand-migration",
    "app/(dashboard)/import-export",
    "app/(dashboard)/audit-target",
    "app/(dashboard)/events-target",
    "app/(dashboard)/tiers",
    "app/(dashboard)/events",
    "app/(dashboard)/replication",
    "app/(auth)/config",
    "components/tiers",
    "components/sse",
    "components/site-replication",
    "components/vectors",
    "components/table-catalog",
    "components/pools",
    "components/on-demand-migration",
    "components/events",
    "components/events-target",
    "components/audit-target",
    "components/license",
    "components/account/change-password-dialog.tsx",
    "hooks/use-tiers.ts",
    "hooks/use-sse.ts",
    "hooks/use-site-replication.ts",
    "hooks/use-vectors.ts",
    "hooks/use-table-catalog.ts",
    "hooks/use-pool-operations.ts",
    "hooks/use-pool-expansion.ts",
    "hooks/use-on-demand-migration.ts",
    "hooks/use-module-switches.ts",
    "hooks/use-runtime-capabilities.ts",
    "lib/permission-endpoint.ts",
    "lib/runtime-capabilities.ts",
    "lib/vectors",
    "lib/sse",
    ".github/workflows/triple-release-acceptance.yml",
    ".github/workflows/publish-release.yml",
    ".github/workflows/prepare-release.yml",
    ".github/workflows/promote-release.yml",
  ]) {
    assert.equal(fs.existsSync(path), false, `${path} must be removed`)
  }
})

test("STS-only account security has no long-term password rotation controls", () => {
  const security = fs.readFileSync("app/(dashboard)/account/security/page.tsx", "utf8")
  const account = fs.readFileSync("hooks/use-account.ts", "utf8")
  const permissions = fs.readFileSync("hooks/use-permissions.tsx", "utf8")
  for (const source of [security, account, permissions]) {
    assert.doesNotMatch(source, /ChangePassword|changePassword|canRotateSecret|canChangePassword|mutable\.password/)
  }
})

test("OIDC logout retains only local exact-self revocation", () => {
  for (const file of [
    "lib/oidc.ts",
    "lib/auth-session.ts",
    "contexts/auth-context.tsx",
    "components/user/dropdown.tsx",
    "app/(auth)/auth/oidc-callback/page.tsx",
  ]) {
    const source = fs.readFileSync(file, "utf8")
    assert.doesNotMatch(source, /logoutToken|logout_token|buildOidcLogoutUrl|logoutWithOidcRedirect|api\/oidc\/logout/)
  }
})

test("navigation exposes only retained OpenStor routes", () => {
  const source = fs.readFileSync("config/navs.ts", "utf8")
  for (const route of [
    "/browser",
    "/lifecycle",
    "/access-keys",
    "/policies",
    "/user-groups",
    "/users",
    "/oidc",
    "/status",
    "/settings",
  ]) {
    assert.ok(source.includes(`"${route}"`) || source.includes(`'${route}'`), route)
  }
  for (const removed of [
    "/license",
    "/sse",
    "/site-replication",
    "/vectors",
    "/table-catalog",
    "/pool-expand",
    "/rebalance",
    "/pool-decommission",
    "/on-demand-migration",
    "/import-export",
    "/audit-target",
    "/events-target",
    "/tiers",
    "/events",
    "/replication",
  ]) {
    assert.equal(source.includes(`"${removed}"`), false, removed)
  }
})

test("branding and active source do not expose RustFS runtime identities", () => {
  const manifest = JSON.parse(fs.readFileSync("themes/default/manifest.json", "utf8"))
  assert.equal(manifest.brand.name, "OpenStor")
  assert.equal(manifest.brand.shortName, "OpenStor")
  assert.equal(
    JSON.stringify(manifest.links ?? {})
      .toLowerCase()
      .includes("rustfs"),
    false,
  )
  const webManifest = JSON.parse(fs.readFileSync("app/manifest.webmanifest", "utf8"))
  assert.equal(webManifest.name, "OpenStor Console")

  const sourceRoots = ["app", "components", "contexts", "hooks", "lib", "config", "types", "themes", "styles"]
  const files: string[] = []
  const walk = (path: string) => {
    const stat = fs.statSync(path)
    if (stat.isDirectory()) for (const entry of fs.readdirSync(path)) walk(`${path}/${entry}`)
    else if (!/\.(png|ico|ttf|jpg|webp)$/.test(path)) files.push(path)
  }
  for (const root of sourceRoots) walk(root)
  for (const file of files) {
    const source = fs.readFileSync(file, "utf8")
    assert.doesNotMatch(source, /rustfs/i, file)
  }
})

test("runtime images do not contain the reviewed RustFS artwork", () => {
  const rustfsHashes: Record<string, string> = {
    "public/img/userAvatar.png": "2814123bd12d8459f55bec16fafb0f0364fdf7bd8f1e66a701e2e7dd8a4eccb7",
    "public/img/userAvatar-dark.png": "2814123bd12d8459f55bec16fafb0f0364fdf7bd8f1e66a701e2e7dd8a4eccb7",
    "app/icon16.png": "e3dbfacad5ac11e97c5ae3768d95d0709f16e06b17c66b9c6f4d15ee4ec12235",
    "app/icon32.png": "5cf64ddd0dc322b59dea1fb8b744531406e20373d7b92791bbea842eccef6d63",
    "app/apple-icon.png": "2bd11fcf1f79eba045e1e5ae8acb8e08f7b8f4bdb6ae9b3c9dfaa1846765dc2c",
    "app/favicon.ico": "d595766edba4831a240516a77ba011aa3bb3a68d1b1ca0014daeef4175766d93",
    "public/android-chrome-192x192.png": "554ce76aee187c3bb2d4efb418d38baca2f20d7faf93333bbd2e3940bc79fbc1",
    "public/android-chrome-512x512.png": "43166c2f5eba52f237410f25ef3332172c3ed8875e985746a943b570b3f84df0",
  }
  for (const [file, rustfsHash] of Object.entries(rustfsHashes)) {
    const bytes = fs.readFileSync(file)
    const hash = createHash("sha256").update(bytes).digest("hex")
    assert.notEqual(hash, rustfsHash, `${file} still contains the RustFS raster asset`)
  }
  assert.equal(fs.readFileSync("app/icon.svg", "utf8"), fs.readFileSync("assets/logo-symbol.svg", "utf8"))
})

test("OpenStor compact and dark logos have distinct, usable artwork", () => {
  const light = fs.readFileSync("assets/logo.svg", "utf8")
  const dark = fs.readFileSync("assets/logo-dark.svg", "utf8")
  const symbol = fs.readFileSync("assets/logo-symbol.svg", "utf8")
  const symbolDark = fs.readFileSync("assets/logo-symbol-dark.svg", "utf8")
  assert.notEqual(light, dark)
  assert.notEqual(symbol, symbolDark)
  for (const source of [symbol, symbolDark]) {
    assert.match(source, /viewBox="0 0 44 44"/)
    assert.doesNotMatch(source, /<text\b/)
  }
  assert.match(dark, /#F9FAFB/i)
  assert.match(symbolDark, /#F9FAFB/i)
  for (const name of ["logo.svg", "logo-dark.svg", "logo-symbol.svg", "logo-symbol-dark.svg"]) {
    assert.equal(
      fs.readFileSync(`assets/${name}`, "utf8"),
      fs.readFileSync(`themes/default/assets/${name}`, "utf8"),
      `${name} must match the canonical theme asset after overrides are applied`,
    )
  }
  const manifest = JSON.parse(fs.readFileSync("themes/default/manifest.json", "utf8"))
  assert.equal(manifest.assets.logoCompact, "/themes/default/assets/logo-symbol.svg")
})

test("workflows publish frontend checks and versioned static zips without floating latest", () => {
  const ci = fs.readFileSync(".github/workflows/ci.yml", "utf8")
  for (const command of ["pnpm type-check", "pnpm lint", "pnpm test:run", "pnpm build", "package-release.py"]) {
    assert.ok(ci.includes(command), command)
  }
  const release = fs.readFileSync(".github/workflows/release.yml", "utf8")
  assert.match(release, /openstor-console-\$\{\{\s*inputs\.tag\s*\}\}\.zip/)
  assert.match(release, /pnpm format:check/)
  assert.match(release, /refs\/tags\/\$\{RELEASE_TAG\}\^\{commit\}/)
  assert.match(release, /publish_release:/)
  assert.match(release, /sha256sum -c/)
  assert.match(release, /steps\.verify\.outputs\.commit/)
  assert.doesNotMatch(release, /OPENSTOR_CONSOLE_BUILD_COMMIT:\s*"\$\{\{\s*github\.sha\s*\}\}"/)
  assert.match(ci, /OPENSTOR_CONSOLE_BUILD_VERSION:\s*"dev"/)
  assert.match(ci, /OPENSTOR_CONSOLE_BUILD_COMMIT:\s*"\$\{\{\s*github\.sha\s*\}\}"/)
  assert.equal(
    /rustfs-console-latest|console-latest\.zip|R2_SECRET|ghcr\.io\/openstor\/dashboard/i.test(`${ci}\n${release}`),
    false,
  )
  const packageJson = JSON.parse(fs.readFileSync("package.json", "utf8"))
  assert.equal(packageJson.name, "@openstor/console")
  assert.ok(packageJson.scripts["release:package"])
})
