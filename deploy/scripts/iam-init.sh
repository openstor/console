#!/bin/sh
set -eu

fail() {
  printf 'iam-init: %s\n' "$*" >&2
  exit 1
}

require_secret() {
  name=$1
  eval "value=\${$name-}"
  [ -n "$value" ] || fail "$name is required"
  case "$value" in
    replace-with-*|change-me*|openstoradmin)
      fail "$name still contains a placeholder or default value; edit .env and rerun"
      ;;
  esac
  [ "${#value}" -ge 16 ] || fail "$name must be at least 16 characters"
}

[ -n "${OPENSTOR_ROOT_USER-}" ] || fail "OPENSTOR_ROOT_USER is required"
[ -n "${DASHBOARD_IAM_USER-}" ] || fail "DASHBOARD_IAM_USER is required"
[ "$OPENSTOR_ROOT_USER" != "$DASHBOARD_IAM_USER" ] || fail "DASHBOARD_IAM_USER must differ from OPENSTOR_ROOT_USER"
require_secret OPENSTOR_ROOT_PASSWORD
require_secret DASHBOARD_IAM_SECRET

POLICY_NAME=${DASHBOARD_IAM_POLICY:-dashboard-full-access}
case "$POLICY_NAME" in
  ""|*[!A-Za-z0-9._-]*) fail "DASHBOARD_IAM_POLICY contains unsupported characters" ;;
esac

CONFIG_DIR=/tmp/openstor-dashboard-quickstart-cli
mkdir -p "$CONFIG_DIR/certs/CAs"
cp /certs/ca.crt "$CONFIG_DIR/certs/CAs/openstor-local-dev-ca.crt"

cli() {
  openstor-cli --config-dir "$CONFIG_DIR" "$@"
}

cli alias set root https://openstor:9444 \
  "$OPENSTOR_ROOT_USER" "$OPENSTOR_ROOT_PASSWORD" \
  --api S3v4 --path on \
  --admin-url https://openstor:9445 \
  --admin-ca /certs/ca.crt >/dev/null

attempt=0
until cli admin info root >/dev/null 2>&1 && cli admin user list root >/dev/null 2>&1; do
  attempt=$((attempt + 1))
  if [ "$attempt" -ge 120 ]; then
    fail "openstor server did not become ready within 240 seconds"
  fi
  sleep 2
done

# Policy add is an upsert on the server, so restarting converges the policy document.
cli admin policy add root "$POLICY_NAME" /scripts/dashboard-policy.json >/dev/null

# User add rewrites the same access key with the .env credential and enabled status,
# so restarts converge without failing when the user already exists.
cli admin user add root "$DASHBOARD_IAM_USER" "$DASHBOARD_IAM_SECRET" >/dev/null

# Policy attachment is idempotent for an existing user.
cli admin policy set root "$POLICY_NAME" "user=$DASHBOARD_IAM_USER" >/dev/null

printf '%s\n' "iam-init: dashboard IAM user $DASHBOARD_IAM_USER and policy $POLICY_NAME are ready"
