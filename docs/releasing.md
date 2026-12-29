# Release process

OpenStor Dashboard uses immutable UTC timestamp tags:
`RELEASE.YYYY-MM-DDTHH-MM-SSZ`. SDK and kits are internal libraries with no
independent release tags, artifacts, images, or release workflow; their `main`
CI is the quality gate. At each dashboard release, update the
`github.com/openstor/openstor-sdk/v8` and `github.com/openstor/openstor-kits`
pins to the selected validated commits with `go get <module>@<commit-sha>`,
verify `go.mod`/`go.sum` with `GOWORK=off` and a fresh empty `GOMODCACHE`, run
the suite, and commit `go.mod`/`go.sum`. `release-manifest.json` and
triple-acceptance evidence record the tested SDK commit and kits commit.

The repository builds the `dashboard` executable for `linux/amd64`,
`linux/arm64`, `darwin/arm64`, and `windows/amd64`, and publishes a single
immutable multi-arch image at `ghcr.io/openstor/dashboard:<tag>`. Release
assets are `dashboard-linux-amd64`, `dashboard-linux-arm64`,
`dashboard-darwin-arm64`, `dashboard-windows-amd64.exe`,
`dashboard-<tag>-checksums.txt`, and `release-manifest.json`.

## Draft preparation

1. `prepare-release-tag.py` validates `main`, release notes, and successful
   `go.yml` and `release-checks.yml` runs for the exact commit, creates the
   timestamp tag, and dispatches `release.yml`.
2. `release.yml` builds the four binaries with `build-release.py`, verifies
   their checksums, prepares an isolated image context, pushes only the
   immutable version image, smoke-tests the image by digest, records the tested
   SDK and kits commits plus image digest in `release-manifest.json`, uploads a
   stable draft, and verifies the downloaded bytes. It never publishes or
   updates `latest`.

## Triple draft acceptance and ordered publication

All three repositories first prepare stable drafts and immutable version images
for the same timestamp tag:

- `openstor/dashboard` — `dashboard` binary and `ghcr.io/openstor/dashboard`
- `openstor/openstor-cli` — `openstor-cli` archives and `ghcr.io/openstor/openstor-cli`
- `openstor/openstor` — `openstor` binaries and `ghcr.io/openstor/openstor`

After all three drafts exist, manually dispatch `triple-release-acceptance.yml`
on dashboard `main` with the shared tag. The workflow verifies the actual draft
assets, checksums, manifests, packaged program bytes, source commit identities,
all six platform image manifests (`linux/amd64` and `linux/arm64` for each
repository), that all three release manifests and binaries record the tested
OpenStor SDK and kits pins/commits, and that all three binaries share the same
SDK and kits pinned versions. It records the tested SDK commit and kits commit,
the required profiles (`storage`, `settings`, `features-version-copy`, `native`,
`relationship-iam`, `real-protocol`), and an explicit required OIDC/browser
decision in publishable evidence.

Publication uses the fixed, non-deadlocking order:

1. `openstor/dashboard`
2. `openstor/openstor-cli`
3. `openstor/openstor`

Each repository's `publish-release.yml` takes the tag, the dashboard acceptance
run ID, and the acceptance SHA-256, and uses `RELEASE_ACCEPTANCE_TOKEN` with
draft/artifact read access to all three repositories. `release-stage.py`
refuses publication unless the earlier repositories in the order are already
published, the current repository is still a stable draft, and every later
repository is still an unmodified stable draft matching the accepted bytes,
images, and packaged program hashes. It publishes the unchanged draft without
rebuilding or updating `latest`.

The same `triple_release_evidence.py` validator is kept byte-identical in all
three repositories. Promotion of `latest` is a separate manual workflow
(`promote-release.yml`) that verifies immutable version image digests before
updating aliases, under the `openstor-dashboard-stable-promotion` lock.

## Remaining acceptance workflow work

The draft, checksum, packaged-binary, source-commit, SDK-pin, and platform
image-manifest checks are implemented in `buildscripts/triple_release_acceptance.py`.
The real-server profile and OIDC/browser harnesses are not yet implemented in
this repository. `triple-release-acceptance.yml` must add steps that populate
`$RUNNER_TEMP/profile-reports` with exactly these passed reports before the
acceptance step:

- `storage.json`
- `settings.json`
- `features-version-copy.json`
- `native.json`
- `relationship-iam.json`
- `real-protocol.json`
- `oidc-browser.json`

Their schemas are enforced by `validate_integration`, `validate_protocol`, and
`validate_oidc_browser` in `buildscripts/triple_release_evidence.py`. Until
those harness steps exist, the acceptance script fails closed on missing or
failed reports, so no release can be published from incomplete evidence.
