# OpenStor + Dashboard Docker Compose quickstart

This directory contains the canonical local-development full-stack example for
the OpenStor server and OpenStor Dashboard:

- `compose.full.yaml` — one-shot certificate and IAM initialization plus the
  OpenStor server and Dashboard.
- `.env.example` — credential template with placeholders that the init scripts
  reject until replaced.
- `scripts/certs-init.sh` — idempotent local development CA and certificate
  generator (OpenSSL in a small Alpine container).
- `scripts/iam-init.sh` — waits for the HTTPS server, then creates/updates the
  dashboard IAM policy and user from `.env` with `ghcr.io/openstor/openstor-cli`.
- `scripts/dashboard-policy.json` — local-development IAM policy (`admin:*` and
  `s3:*`) attached to the dashboard user.

The website copies these files byte-for-byte under
`static/docs-assets/quickstart/dashboard/` (serving `.env.example` as the
non-hidden `env.example` download); update both repositories together.

> This example is for local development only. It uses a self-signed CA, broad
> IAM permissions, and credentials stored in a local `.env` file. Do not use it
> for production.

## Start the stack

Requirements: Docker Engine or Docker Desktop with Linux containers and Docker
Compose v2.

1. Copy the environment file and replace every placeholder with a strong
   secret. The init script rejects placeholders, default passwords, short
   secrets, and reusing the root user as the browser user:

   ```sh
   cd deploy
   cp .env.example .env
   openssl rand -hex 32
   # Edit .env: set OPENSTOR_ROOT_USER, OPENSTOR_ROOT_PASSWORD,
   # DASHBOARD_IAM_USER, and DASHBOARD_IAM_SECRET.
   ```

2. Start the stack with one command:

   ```sh
   docker compose -f compose.full.yaml up -d
   ```

   Compose runs `certs-init`, starts the OpenStor server over HTTPS, waits for
   its health check, runs `iam-init`, and then starts the Dashboard.

3. Export and trust the local development CA, then open
   <https://localhost:9443> and sign in with `DASHBOARD_IAM_USER` and
   `DASHBOARD_IAM_SECRET` (not the root credentials):

   ```sh
   docker compose -f compose.full.yaml cp certs-init:/certs/ca.crt ./openstor-local-ca.crt
   ```

   Import `./openstor-local-ca.crt` as a trusted root certificate in the
   browser/OS you use (for example, macOS Keychain, Windows certificate store,
   or your Linux browser/NSS store), then visit <https://localhost:9443>.
   Alternatively, trust the file only in the browser profile used for local
   development and remove it afterwards.

If the Compose copy command is unavailable on your version, extract the CA from
the same named volume:

```sh
docker compose -f compose.full.yaml run --rm --no-deps --entrypoint cat \
  certs-init /certs/ca.crt > openstor-local-ca.crt
```

## Services and published endpoints

All published ports bind to `127.0.0.1` only:

| Service | Purpose | Host endpoint |
| --- | --- | --- |
| `certs-init` | Generates CA, server leaf, and dashboard leaf in the `certs` named volume | one-shot |
| `openstor` | HTTPS S3 API on container port 9444 and HTTPS Admin API on 9445, with `--certs-dir /certs/server` and persistent `openstor-data` | <https://localhost:9444> (S3), <https://localhost:9445> (Admin) |
| `iam-init` | Waits for readiness, upserts the `dashboard-full-access` policy, converges the IAM user, attaches the policy | one-shot |
| `dashboard` | Native IAM login over HTTPS, `--public-url https://localhost:9443`, internal endpoints `https://openstor:9444` / `https://openstor:9445`, `--s3-ca` / `--admin-ca /certs/ca.crt`, persistent `dashboard-data` | <https://localhost:9443> |

The generated certificates include `DNS:localhost`, `IP:127.0.0.1`,
`DNS:openstor`, and `DNS:dashboard` subject alternative names. `certs-init` is
idempotent: if a valid CA and matching keypairs already exist in the named
volume, it leaves them unchanged. Removing the volume regenerates them.

`iam-init` uses the root credentials only inside the one-shot provisioning
container over HTTPS with the development CA. Browsers sign in only with the
provisioned `DASHBOARD_IAM_USER` native IAM account. Re-running `docker compose
-f compose.full.yaml up -d` reruns the one-shot services safely: the policy is
upserted, the IAM user credential is rewritten from `.env`, and the policy
attachment is set again.

## Full-feature vs read-only dashboard

`compose.full.yaml` passes `--allow-writes`, `--allow-sharing`, and
`--share-url https://localhost:9444`, so the Dashboard exercises confirmed
storage writes, settings, native IAM changes, and time-limited download links.
The attached policy grants full local-development S3 and Admin access for those
features.

To run the Dashboard read-only, remove `--allow-writes`, `--allow-sharing`, and
`--share-url https://localhost:9444` from the `dashboard` service command in
`compose.full.yaml` before starting. The Dashboard is read-only by default, and
`--allow-sharing` requires an explicit `--share-url`.

Sharing links are signed for the host stored in `--share-url`
(`https://localhost:9444`). Recipients must trust the same development CA and
reach the host's loopback-published S3 port.

## Inspect, reset, and credentials

```sh
docker compose -f compose.full.yaml ps
docker compose -f compose.full.yaml logs openstor dashboard iam-init certs-init
docker compose -f compose.full.yaml down
```

`down` keeps the named volumes (`certs`, `openstor-data`, `dashboard-data`).
`down -v` deletes certificates, server data, and dashboard preferences. Apply
`.env` credential changes by recreating the stack with `up -d --force-recreate`
while keeping the same volumes.

Do not expose these ports beyond loopback, reuse this CA or `.env` outside local
development, or commit `.env`. For production, use trusted TLS certificates,
restricted per-user IAM policies, explicit hostnames, and secret management
outside this example.

This local example keeps direct TLS (`--tls-cert`/`--tls-key`) as the default.
For production behind an external HTTPS-terminating Gateway or Ingress, omit
the certificate pair, keep `--public-url` fixed to the external HTTPS origin,
bind `--address 0.0.0.0:<port>` explicitly in the container, and set
`--trusted-proxy` (or `OPENSTOR_DASHBOARD_TRUSTED_PROXY`) to the actual ingress
pod or node source IPs/CIDR prefixes. The proxy must terminate TLS, preserve
or set the configured public Host (`X-Forwarded-Host`), and send exactly one
`X-Forwarded-Proto: https`. Untrusted peers and malformed or mismatched
forwarded headers are rejected without a trust-all mode.
