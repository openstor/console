# OpenStor Console Engineering Guide

This file governs `openstor/console` and describes the final pure-frontend
architecture embedded by the OpenStor server.

## 1. Repository boundary

- `openstor/console` is an independent frontend source/build repository derived
  from `rustfs/console` tag `v0.1.52`, commit
  `dea797f2e4e38a1295a9612aef96d7b9d3dacda7` (Apache-2.0).
- The repository contains only frontend source, build config, frontend tests,
  static release automation and license/provenance files. There is no Go
  service, backend binary, Dockerfile, deployment recipe, service image, console
  cookie/session backend or standalone runtime release train.
- The OpenStor server embeds the static export under `/openstor/console/` on
  its management listener and serves `/openstor/admin/v3/*` and
  `/openstor/console/api/oidc/*` from that same listener.
- Browser code talks directly to the real Admin v3, S3 and STS APIs with
  short-lived STS credentials and SigV4. There is no Console proxy, SDK
  self-client or second credential/session registry.

## 2. Identity, routes and branding

- UI brand: OpenStor. Keep upstream attribution in `LICENSE`, `NOTICE`,
  `CREDITS`, source provenance and release `provenance.json`; do not keep
  RustFS logos, trademarks, product/community links or `/rustfs/*` runtime
  paths in the application.
- Static base path: `/openstor/console`.
- Admin API: `/openstor/admin/v3/*` only. No Admin V4/V5 calls or response
  schemas.
- OIDC browser routes: `/openstor/console/api/oidc/authorize/{provider}` and
  the callback route under `/openstor/console/api/oidc/*`. Interactive logout
  is local exact-self revocation through Admin v3; the frontend retains no
  interactive OIDC logout token or RP-initiated logout path.
- Runtime bootstrap: `GET /openstor/console/runtime-config.json`.
- Environment variables use `OPENSTOR_*` (for example
  `OPENSTOR_CONSOLE_BASE_PATH`, `OPENSTOR_CONSOLE_BUILD_VERSION`,
  `OPENSTOR_CONSOLE_BUILD_COMMIT`). No `RUSTFS_*`, `OPENSTOR_DASHBOARD_*`,
  `OPENSTOR_CLI_*` or `NEXT_PUBLIC_*` runtime configuration.

## 3. Runtime bootstrap and endpoints

- Await `/openstor/console/runtime-config.json` before constructing Admin, S3 or
  STS clients or presigners.
- Bootstrap fields: `adminUrl`, `s3Url`, `stsUrl`, `sessionDurationSeconds`,
  `deploymentId`, `region`, `version`, `capabilities` (including optional
  non-secret `oidcProviders` for login buttons).
- Missing, malformed or out-of-range session duration fails closed to `3600`
  seconds, never `43200`. Accepted range is `900..43200` seconds. Never derive
  session duration from persistent preferences.
- Require HTTPS unless the Console, Admin and S3/STS public endpoints are all
  validated literal loopback HTTP URLs (`127.0.0.0/8` or `::1`). Reject
  non-literal hostnames such as `localhost` for the HTTP exception.

## 4. Browser authentication and sessions

- Native login uses the entered root/IAM long-term key once for STS
  `AssumeRole`; the long-term secret stays in login memory only.
- Root temporary credentials are memory-only and cleared on full document
  load/reload/session restore. IAM and OIDC temporary credentials use
  `sessionStorage` only. Never store `SecretAccessKey` or `SessionToken` in
  `localStorage` or IndexedDB; persistent storage is limited to non-secret UI
  preferences.
- OIDC callback consumes the credential fragment once and clears it with
  `history.replaceState` before storing credentials.
- Clear sessions on exact logout, `ExpiredToken`/`InvalidAccessKeyId`, timer
  expiry, malformed records and deployment/endpoint changes. Check expiry
  before requests, on a timer and on `visibilitychange`/`pageshow`.
- Stale tabs and responses compare the complete session identity before
  clearing or revoking.
- Logout performs best-effort signed `POST /openstor/admin/v3/revoke-tokens/self`
  with temporary credentials, always clears state in `finally`, and reports
  offline/failed revocation honestly.

## 5. Product scope

- Retain: buckets/objects, upload/download, multipart, copy/rename/delete,
  versions, Object Lock/retention/legal hold, bucket policy/versioning/
  tags/quota, lifecycle, IAM users/groups/policies/bindings/service accounts,
  account/security, OIDC settings through Admin v3 config KV, diagnostics
  (`info`, `storageinfo`, `datausageinfo`), presigned sharing and browser-side
  ZIP download.
- Removed surface must not reappear in routes, navigation, components, hooks,
  API calls, i18n, tests or documentation: license/enterprise, external
  KMS/KES/SSE, site replication/federation, bucket replication UI,
  vectors/table catalog, RustFS-only pool operations/decommission/expand/
  rebalance, on-demand migration, import/export, audit targets, event
  destinations, tiers, MFA and Admin V4/V5 calls, per-bucket CORS
  configuration editors (server S3 exposes only a compatibility GET returning
  NoSuchCORSConfiguration and no CORS write API) and OpenStor event hold pages
  (event hold, replication and ILM remain CLI/Admin/S3-owned).

## 6. Build, test and release

- Run with Node >= 22 and pnpm `12.3.4` (pinned in `package.json`).
- Required gates: `pnpm type-check`, `pnpm lint`, `pnpm format:check`,
  `pnpm test:run`, `OPENSTOR_CONSOLE_BASE_PATH=/openstor/console pnpm build`.
- Tests must cover runtime bootstrap fail-closed `3600`, root memory-only
  reload behavior, IAM/OIDC `sessionStorage` restore, absence of persistent
  secrets, stale-session cleanup, endpoint loopback HTTP vs HTTPS validation,
  OIDC fragment cleanup, logout revocation, unsupported feature/route absence
  and Admin v3 endpoint contracts.
- Release packaging uses `python3 scripts/package-release.py --tag <tag>` and
  produces `openstor-console-<tag>.zip` containing `index.html`, exported
  assets, `LICENSE`, `NOTICE`, `CREDITS`, `provenance.json`, CycloneDX
  `sbom.json`, `THIRD_PARTY_NOTICES.txt` and the bundled font OFL texts. The
  packager emits a matching `.zip.sha256`, rejects floating tags and binds
  release tags to the checked-out commit. Durable GitHub release upload is
  restricted to an explicitly confirmed `workflow_dispatch`. No floating
  `latest` artifact or runtime image is produced. Every packaged asset records
  the upstream repository/tag/commit and OpenStor modifications.
- A test or scenario not actually run is reported as "not verified", never
  "passed".

## 7. Mandatory pre-commit and CI failure prevention checklist

Run and record this checklist before every `git commit`, before every `git push`, and again before pushing any release tag or dispatching `release.yml`. Unexecuted checks are `not verified`, never "passed". All rules below come from real CI/audit failures in this repository.

### 7.1 Failures already observed (never repeat them)

1. **Test passed on dirty local worktree under Node 26 and failed on clean CI checkout under Node 22.**
   - `tests/lib/release-package.test.ts` asserted that the real repository working tree had uncommitted changes; on clean CI checkout that assumption was false.
   - Its helper script placed `sys.exit(1)` inside `try:` and caught its own `SystemExit` in `except SystemExit`, turning intended exit code `1` into `2` (CI failure `2 !== 0`).
   - CI `release.yml` pins `NODE_VERSION: "22"`, while local development may default to newer Node (e.g. v26). A green run on a different Node major or dirty worktree is not proof CI will pass.
2. **Missing or partial `node_modules` broke tests or triggered silent auto-install.** Running `pnpm exec <tool>` when `node_modules` does not exist caused pnpm to auto-download packages into ignored `node_modules` unexpectedly. Conversely, interrupted `node_modules` left `.pnpm/<pkg>` directories without `package.json`, causing `package-release.py` / `release_evidence.py` `FileNotFoundError` after tests had passed.
3. **Dead UI controls for unimplemented server APIs (audit finding).** The bucket details page kept a CORS editor, hooks, capabilities, and "browser origins" section copy even though the server only implements a dummy `GET ?cors` returning `NoSuchCORSConfiguration` and no `PUT`/`DELETE` CORS routes. Keeping guaranteed-to-fail controls with leftover copy/hooks/locales caused a multi-round audit failure and required removing `lib/bucket-cors.ts`, three `useBucket` methods, capability entry, modal/row, locale keys across all 16 locales, and dead `"cors"` union member together.
4. **Hook dependency arrays and unused imports broke `eslint`/`tsc` after deleting features.** Deleting callbacks/usages without cleaning `useCallback` dependency arrays produced `react-hooks/exhaustive-deps` unnecessary-dependency warnings, and leftover destructured variables failed lint.

### 7.2 Mandatory pre-commit commands

Use `pnpm` version `12.3.4` (pinned in `package.json` `mise.packageManager`) and run gates on Node 22 (`NODE_VERSION` in `.github/workflows/release.yml`) before release-bound pushes. Do not rely only on a newer local default Node without verifying runtime parity.

```sh
# Clean, complete dependency install (never rely on partial node_modules or implicit pnpm exec download)
if [ ! -f node_modules/.modules.yaml ]; then pnpm install --frozen-lockfile; fi
# If any .pnpm/<pkg> lacks package.json, remove node_modules and reinstall cleanly with --frozen-lockfile.

pnpm type-check
pnpm lint
pnpm format:check
pnpm test:run

# Before release commits, also verify the static export build
OPENSTOR_CONSOLE_BASE_PATH=/openstor/console pnpm build
```

Format changed files with Prettier before committing rather than letting CI `format:check` fail first. **`prettier --check .` also checks Markdown files, including `AGENTS.md` itself** — adding an unformatted section to `AGENTS.md` fails `format:check` (`[warn] AGENTS.md`) even when all code is formatted. After editing any Markdown file (including this guide), run `pnpm exec prettier --write <file>.md` before committing. Clean up any local build artifacts inside ignored paths only if they would interfere with packaging cleanliness checks (packaging checks `--untracked-files=all`, which ignores `.gitignore`d outputs).

After any cleanup or edit, verify:

- `git status --porcelain` shows only intended files; untracked `.pyc` files are cleaned via `git ls-files --others` only, with Python invoked via `python3 -B` / `PYTHONDONTWRITEBYTECODE=1`.
- Stage every new source/test/locale/script file — untracked local files are absent in CI checkout. Locale files must round-trip byte-identically to `json.dumps(obj, ensure_ascii=False, indent=2) + "\n"`, and all 16 locale JSON files must have identical key sets (verified by `tests/lib/i18n-locales.test.js`). Never rename or delete an existing locale key without checking all references and the canonical hash test.

### 7.3 Test-writing and cross-boundary contract rules

- **Tests must never depend on ambient repository or machine state**: no assertions that the repo worktree is dirty or clean, no assumptions about current branch/local tags/ambient env vars, and no dependence on `/tmp` symlink layout or host-specific paths. Use isolated `mkdtemp` fixtures outside the repo and inject/mocked boundaries (for example pass a mock `git_commit` returning `None` to exercise the dirty-tree branch instead of requiring a dirty repo).
- **Never place `sys.exit(...)` inside a `try` block caught by `except SystemExit`** (or `BaseException`). Keep `try` strictly around the function under test and call `sys.exit` outside the handler. Subprocess Python calls in tests must pass `['python3', '-B', ...]` and env `PYTHONDONTWRITEBYTECODE=1` so tests never write `__pycache__` into the repository.
- **Cross-check every UI/CLI-visible feature against the real server before commit**:
  - Admin calls must match actual `openstor` routes, query parameters, content types, encryption expectations, and error codes on the management listener (`/openstor/admin/v3/*`), and S3 calls must match server S3 routes/capabilities. Never ship a button, modal, hook, capability entry, section description, or i18n key for an API or sub-feature the server does not implement.
  - When removing a UI capability: remove its page/row/modal/hooks/state/`useCallback` dependencies, capability flags and their negative tests, `lib/` helper, unused `lib/bucket-configuration.ts`-style enums, all 16 locale keys, and docs/README claims in the same change; update tests with negative contract assertions (pattern: `tests/lib/removed-bucket-cors.test.ts`) and verify extracted static bundles (`verify_extracted`) contain none of the removed UI strings.
  - After removing hooks/methods/variables, `grep` every importer and run `pnpm type-check` and `pnpm lint` so zero dangling destructures or `useCallback` stale deps remain.
  - Keep product scope aligned with `openstor/AGENTS.md` §7 and `openstor` spec §8/§11: standard S3 Object Lock (retention/legal hold) belongs in Console; OpenStor event hold, replication, and ILM belong to `openstor-cli`, Admin APIs, and S3 APIs — do not add or retain Console pages/buttons claiming to manage them, and keep `AGENTS.md`, `README.md`, `openstor` spec/plan, and website EN/ZH descriptions consistent.

### 7.4 Mandatory packaging and release checks

- `package-release.py` requires a completely clean `git status --porcelain --untracked-files=all` **both before and after** `pnpm build` for any non-`dev` tag, and for non-`dev` tags requires `git rev-parse HEAD` to equal `git rev-parse <tag>^{commit}`. Only `--allow-dirty-source` skips those checks and is for local rehearsal only (`release.yml` never uses it).
  - Every build-required untracked-looking file (`package.json`, `tsconfig.json`, `pnpm-lock.yaml`, source, locales, scripts, assets) must be committed — local presence is not CI presence.
  - Because the post-build clean-tree check runs after `pnpm build`, every file/directory created by `next build` (`out/`, `.next/`, `.theme-runtime`, `*.tsbuildinfo`, `next-env.d.ts`, etc.) must be covered by `.gitignore` (verify with `git status --ignored` in a temp copy).
  - Preserve ordering inside `package-release.py`: create output `artifacts` directories only **after** the post-build clean-worktree check so the script's own output directory never trips `ensure_clean_worktree()`.
- CI `release.yml` runs `type-check`, `lint`, `format:check`, `test:run`, clean-tree check, package, provenance/SBOM verification, and asset upload for tag pushes and for `workflow_dispatch` only when `publish_release == 'true'`. Release tags use `RELEASE.YYYY-MM-DDTHH-MM-SSZ` and the GitHub release title must equal the tag. Never move or reuse a failed tag name (`RELEASE.2027-01-01T01-18-41Z` failed CI without producing a release and its fix shipped under a fresh tag; published release tags are immutable).
- After `console` publishes a release zip, `openstor` must pin that exact tag, official download URL, SHA-256, and real `console_commit` (`console` `HEAD` commit, not a local rebuild hash) in `openstor/buildscripts/console-asset.json` and re-extract/verify embedded static assets before releasing `openstor`. Local pre-release candidate SHA-256 hashes are never valid server pins.
