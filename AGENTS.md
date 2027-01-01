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
