# RELEASE.2026-12-28T08-34-26Z

This is the OpenStor Dashboard release RELEASE.2026-12-28T08-34-26Z,
shipping the `dashboard` executable and container image for the matched
OpenStor Server release RELEASE.2026-12-28T08-34-26Z.

## Highlights

- Independent browser management application with native IAM and OIDC login
  over HTTPS.
- Storage browsing, settings, IAM relationship management, version copy,
  diagnostics, and ZIP download workflows.
- Four launch targets: `linux/amd64`, `linux/arm64`, `darwin/arm64`, and
  `windows/amd64`.
- Container images are published only to GHCR
  (`ghcr.io/openstor/dashboard`) with `dashboard` as the entrypoint.

## Compatibility

`openstor/dashboard` uses the OpenStor SDK `/v8` module and its pinned
`openstor-kits` primitives plus third-party dependencies; it never imports the
server or CLI modules. SDK and kits are internal libraries without independent
release tags or artifacts; release manifests and evidence record the tested SDK
and kits commits. Release tags use the immutable timestamp format
`RELEASE.YYYY-MM-DDTHH-MM-SSZ`.

## Publication

The dashboard draft is validated and published unchanged. Triple draft
acceptance for dashboard, CLI and server is hosted in this repository, and
publication follows the explicit dashboard -> openstor-cli -> openstor order.
