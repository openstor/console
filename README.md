# OpenStor Console

OpenStor Console is the pure static browser frontend embedded by the OpenStor
server management listener. It is built with Next.js static export, React and
TypeScript and derived from RustFS Console `v0.1.52` (commit
`dea797f2e4e38a1295a9612aef96d7b9d3dacda7`, Apache-2.0). See `NOTICE`, `CREDITS`
and the packaged `provenance.json` for attribution and OpenStor modifications.

This repository contains only frontend source, build configuration, frontend
tests, static release automation and licensing/provenance files. There is no
Console backend, Go service, Docker image, deployment controller or standalone
runtime release train. The OpenStor server embeds the static export under
`/openstor/console/` and serves `/openstor/admin/v3/*` from the same management
listener.

## Architecture

- Static base path: `/openstor/console`.
- Admin API: `/openstor/admin/v3/*` on the management origin.
- Browser S3/STS calls use short-lived temporary credentials and SigV4 directly
  against the real S3/STS endpoint. There is no proxy or second session service.
- Runtime bootstrap: `GET /openstor/console/runtime-config.json` (unauthenticated,
  `Cache-Control: no-store`) is awaited before any Admin/S3/STS client or
  presigner is constructed. Missing or malformed bootstrap fails closed to a
  `3600` second session duration, never `43200` seconds. Out-of-range durations
  outside `900..43200` also fail closed to `3600`.

Expected bootstrap shape:

```json
{
  "adminUrl": "https://storage.example.com:9001",
  "s3Url": "https://storage.example.com:9000",
  "stsUrl": "https://storage.example.com:9000",
  "sessionDurationSeconds": 3600,
  "deploymentId": "deployment-identity",
  "region": "us-east-1",
  "version": "version-string",
  "capabilities": {
    "oidcProviders": [{ "provider_id": "default", "display_name": "Identity Provider" }]
  }
}
```

All URLs must be absolute HTTP(S) origins without credentials, query or
fragment. HTTP is accepted only when the Console origin and the Admin/S3/STS
origins are validated literal loopback URLs (`127.0.0.0/8` or `::1`); every
other deployment requires HTTPS.

## Authentication and browser session lifecycle

- Native login sends the entered root/IAM long-term key once in an STS
  `AssumeRole` request using the runtime session duration. The long-term secret
  stays in login component memory and is never stored. After AssumeRole, the
  temporary session is classified as root or IAM through the signed
  `GET /openstor/admin/v3/self-credentials` Admin v3 endpoint. Missing,
  malformed, unknown or unavailable classifications produce a memory-only,
  non-admin `unclassified` session; only an exact `kind: "root"` grants root UI
  authority.
- Root temporary credentials are memory-only and are cleared on full document
  load/reload/session restore. IAM and OIDC temporary credentials are stored in
  `sessionStorage` only. `localStorage`/IndexedDB are never used for
  `SecretAccessKey` or `SessionToken`; they hold only non-secret UI preferences
  such as theme, language and storage-unit formatting. Legacy `auth.permanent`,
  `auth.credentials` and related keys are rejected and purged.
- OIDC login redirects to
  `/openstor/console/api/oidc/authorize/{provider}`. The server returns the
  one-time temporary credentials in the URL fragment using
  `#accessKey=...&secretKey=...&sessionToken=...&expiration=...&redirect=...`.
  The callback clears the fragment immediately with `history.replaceState`
  before parsing or storing credentials. OIDC logout uses the same local
  exact-self revocation path as native sessions; no interactive logout token is
  retained.
- Expiry is checked before requests, on a timer, and on `visibilitychange` and
  `pageshow`. Sessions clear on exact logout, `ExpiredToken` /
  `InvalidAccessKeyId`, timer expiry, malformed session records and deployment
  or endpoint changes. Stale tabs and responses compare the complete session
  identity before clearing or revoking.
- Logout snapshots the current temporary credentials, performs a best-effort
  signed `POST /openstor/admin/v3/revoke-tokens/self`, and always clears state in
  `finally`. Offline or failed server revocation is reported honestly to the
  user; server expiry remains the final bound. A full-document login redirect
  preserves only a boolean failed-revocation notice in `sessionStorage`, never
  credentials, tokens or request details.
- Session keys are scoped by Console base path, deployment ID and Admin/S3/STS
  endpoints.

## CORS and SigV4 expectations

S3/STS cross-origin requests must be enabled on the server only for the exact
serialized Console origin (`window.location.origin`). The browser sends that
exact `Origin` automatically with SigV4 requests, including:

- Request headers: `Authorization`, `X-Amz-Date`, `X-Amz-Security-Token`,
  `X-Amz-Content-Sha256`, plus required content/checksum/metadata/range/copy
  headers used by the AWS SDK.
- Methods: `GET`, `HEAD`, `PUT`, `POST`, `DELETE` as required by S3 operations.
- Expected preflight: `OPTIONS` responses return the exact allowed origin (no
  wildcard, no suffix reflection and no `null`), `Vary: Origin`, allowed SigV4
  headers and methods, and minimal exposed response headers (`ETag`,
  `x-amz-version-id`, `x-amz-request-id`, object-lock headers as needed).
  Credentialed cookie CORS is not required because SigV4 uses headers.
- Admin and Console are same-origin on the management listener; the management
  listener has no S3 CORS mount.

## Retained product scope

Retained UI: buckets and objects, upload/download, multipart operations,
copy/rename/delete, version history, Object Lock/retention/legal hold, bucket
settings (policy, versioning, Object Lock, tags, quota), lifecycle,
IAM users/groups/policies/bindings, service accounts, account/security,
OIDC settings via Admin v3 config KV, diagnostics (`info`, `storageinfo`,
`datausageinfo`), presigned sharing and browser-side ZIP download.

Unsupported features removed from routes, navigation, components, hooks, API
calls, i18n entries and tests: RustFS branding/links and `/rustfs/*` paths,
Admin V4/V5 calls, license/enterprise, external KMS/KES/SSE, site replication
and federation, bucket replication UI, vectors/table catalog, pool
expansion/rebalance/decommission, on-demand migration, import/export, audit
targets, event destinations, tiered storage and MFA, per-bucket CORS
configuration editors (the server only exposes a compatibility CORS GET
returning `NoSuchCORSConfiguration` and no CORS write API) and OpenStor
event-hold pages (event hold, replication and ILM remain CLI/Admin/S3-owned).

## Build, test and package

```sh
pnpm install --frozen-lockfile
pnpm type-check
pnpm lint
pnpm format:check
pnpm test:run
OPENSTOR_CONSOLE_BASE_PATH=/openstor/console pnpm build
python3 scripts/package-release.py --tag dev --skip-build --out dist
```

`pnpm build` exports the static site with basePath `/openstor/console`.
`scripts/package-release.py` builds (unless `--skip-build`) and packages
`openstor-console-<tag>.zip` containing the static site at the archive root
(`index.html`, `_next/*` and other exported assets), `LICENSE`, `NOTICE`,
`CREDITS`, `provenance.json`, CycloneDX `sbom.json`,
`THIRD_PARTY_NOTICES.txt`, and the full bundled-font OFL texts under
`licenses/`. The packager also emits and prints a matching `.zip.sha256` file.
No floating `latest` artifact is produced. Non-`dev` tags must already exist
and resolve to the checked-out `HEAD`. The manually dispatched release workflow
only creates the durable GitHub release when `publish_release` is explicitly
set to `true`.

## License and provenance

Upstream source: `https://github.com/rustfs/console`, tag `v0.1.52`, commit
`dea797f2e4e38a1295a9612aef96d7b9d3dacda7`, Apache-2.0. OpenStor modifications
are recorded in `NOTICE`, `CREDITS` and `provenance.json`.
