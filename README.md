# OpenStor Dashboard

OpenStor Dashboard is the standalone browser management service for OpenStor.
It is built as the `dashboard` binary, published as
`ghcr.io/openstor/dashboard`, and supports exactly two independent
authentication profiles:

- `native` (default): browser users sign in with their own enabled native IAM
  access key and secret. Each browser session is isolated; the dashboard is
  read-only by default.
- `oidc`: browser users sign in through a fixed HTTPS OIDC identity provider
  and receive their own STS credentials. OIDC IAM management remains read-only.

Both profiles require a fixed HTTPS `--public-url`, fixed HTTPS S3/Admin
endpoints, and independent user sessions over HTTPS. Plain browser HTTP,
insecure endpoints, and unknown legacy profiles are rejected. The dashboard
does not read CLI aliases or `OPENSTOR_CLI_*` configuration, and environment
variables use the `OPENSTOR_DASHBOARD_*` prefix.

## HTTPS termination

Direct TLS is the default. Supply browser `--tls-cert` and `--tls-key` so the
dashboard terminates HTTPS itself.

For deployments where an external Gateway or Ingress terminates HTTPS, use the
explicit, fail-closed trusted-proxy mode:

- Set `--trusted-proxy` or `OPENSTOR_DASHBOARD_TRUSTED_PROXY` to a
  comma-separated list of literal IPv4/IPv6 addresses and/or CIDR prefixes that
  match the actual ingress pod or node source IPs. Whitespace and empty
  segments are rejected; there is no trust-all boolean mode. An explicitly
  passed flag overrides the environment variable.
- Omit `--tls-cert` and `--tls-key` (or leave both empty) to serve plain
  internal HTTP on the literal IP:port in `--address`. Container deployments
  can bind `0.0.0.0` explicitly. Supplying both certificate flags together
  keeps the direct-TLS listener behavior; supplying only one is rejected.
- The trusted proxy must terminate TLS, preserve the configured public `Host`
  header or send exactly one `X-Forwarded-Host` equal to the public host, and
  send exactly one `X-Forwarded-Proto: https` value.

Forwarded headers are considered only when the direct peer address from
`RemoteAddr` matches a configured trusted address/prefix. IPv4-mapped IPv6
peers and `host:port` remote addresses are handled. Requests from untrusted
peers, missing/`http`/multiple forwarded-proto values, and mismatched or
multiple forwarded-host values are rejected. `--public-url`, the OIDC callback
URL `<public-url>/api/oidc/callback`, and secure `__Host-` cookie semantics
remain fixed to the configured HTTPS origin and are never derived from request
headers. Origin, CSRF, and `Sec-Fetch-Site` checks remain enforced against that
fixed origin.

Example behind a trusted ingress:

```sh
dashboard --auth-mode native \
  --s3-url https://s3.example.com \
  --admin-url https://admin.example.com \
  --public-url https://dashboard.example.com \
  --address 0.0.0.0:9090 \
  --trusted-proxy 10.0.0.0/8,fd00::/8
```

## Flags

| Flag | Default | Purpose |
| --- | --- | --- |
| `--auth-mode` | `native` | Select `native` IAM or `oidc` login |
| `--s3-url` | required | Fixed HTTPS storage root URL |
| `--s3-ca` | unset | S3 PEM CA file |
| `--admin-url` | `--s3-url` | Independent OpenStor management root URL |
| `--admin-ca` | unset | Independent management PEM CA file |
| `--public-url` | required | Browser HTTPS origin |
| `--address` | `127.0.0.1:9090` | Literal IP and port for the browser listener |
| `--tls-cert` | required unless `--trusted-proxy` | Browser HTTPS certificate PEM |
| `--tls-key` | required unless `--trusted-proxy` | Browser HTTPS private key PEM |
| `--trusted-proxy` | unset (`OPENSTOR_DASHBOARD_TRUSTED_PROXY`) | Comma-separated trusted reverse-proxy IP addresses/CIDR prefixes |
| `--data-dir` | `$HOME/.openstor-dashboard` | Writable application data directory |
| `--session-ttl` | `30m` | Session lifetime for native and OIDC login (`1m` to `24h`) |
| `--allow-writes` | `false` | Enable confirmed storage writes/settings and protocol-protected native IAM changes |
| `--allow-sharing` | `false` | Enable explicitly requested time-limited download links |
| `--share-url` | unset | HTTPS S3 root URL reachable by download-link recipients |
| `--archive-dir` | system temporary directory | Temporary directory for complete ZIP downloads |
| `--max-upload-size` | 1 GiB | Maximum file size in bytes |
| `--max-archive-size` | 5 GiB | Maximum source bytes in one archive |
| `--version` | | Print version and exit |

OIDC-only flags: `--oidc-issuer`, `--oidc-client-id`, `--oidc-ca`, and
`--oidc-client-secret-file`.

## Development and verification

```sh
gofmt -l .
go vet ./...
go build ./...
go test -count=1 ./...
python3 -m unittest discover -s buildscripts -p 'test_release_*.py' -v
```

See [`deploy/README.md`](deploy/README.md) for the local Docker Compose
quickstart and [`docs/releasing.md`](docs/releasing.md) for release identity,
publication order, and evidence requirements.
