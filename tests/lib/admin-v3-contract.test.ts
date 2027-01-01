import test from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import { ADMIN_V3_ENDPOINTS } from "../../lib/admin-v3-client"
import { ADMIN_V3_BASE_PATH, RUNTIME_CONFIG_PATH } from "../../lib/runtime-config"

test("ADMIN_V3_ENDPOINTS match the expected frontend endpoint map", () => {
  assert.equal(ADMIN_V3_BASE_PATH, "/openstor/admin/v3")
  assert.equal(RUNTIME_CONFIG_PATH, "/openstor/console/runtime-config.json")
  const expected = {
    info: "/info",
    storageinfo: "/storageinfo",
    datausageinfo: "/datausageinfo",
    healthinfo: "/healthinfo",
    heal: "/heal/",
    backgroundHealStatus: "/background-heal/status",
    config: "/config",
    getConfigKV: "/get-config-kv",
    setConfigKV: "/set-config-kv",
    delConfigKV: "/del-config-kv",
    helpConfigKV: "/help-config-kv",
    listConfigHistory: "/list-config-history-kv",
    clearConfigHistory: "/clear-config-history-kv",
    restoreConfigHistory: "/restore-config-history-kv",
    accountInfo: "/accountinfo",
    selfCredentials: "/self-credentials",
    listUsers: "/list-users",
    addUser: "/add-user",
    userInfo: "/user-info",
    setUserStatus: "/set-user-status",
    removeUser: "/remove-user",
    updateGroupMembers: "/update-group-members",
    groups: "/groups",
    group: "/group",
    setGroupStatus: "/set-group-status",
    addCannedPolicy: "/add-canned-policy",
    listCannedPolicies: "/list-canned-policies",
    infoCannedPolicy: "/info-canned-policy",
    removeCannedPolicy: "/remove-canned-policy",
    setUserOrGroupPolicy: "/set-user-or-group-policy",
    addServiceAccount: "/add-service-account",
    updateServiceAccount: "/update-service-account",
    infoServiceAccount: "/info-service-account",
    listServiceAccounts: "/list-service-accounts",
    deleteServiceAccount: "/delete-service-account",
    iamRelationships: "/iam-relationships",
    iamRelationshipUsers: "/iam-relationship-users",
    iamRelationshipGroups: "/iam-relationship-groups",
    iamRelationshipServiceAccounts: "/iam-relationship-service-accounts",
    iamRelationshipUserSecret: "/iam-relationship-user-secret",
    iamRelationshipBindings: "/iam-relationship-bindings",
    iamPolicyBindings: "/iam-policy-bindings",
    iamCreate: "/iam-create",
    iamUserSecret: "/iam-user-secret",
    getBucketQuota: "/get-bucket-quota",
    setBucketQuota: "/set-bucket-quota",
    revokeTokensSelf: "/revoke-tokens/self",
  }
  for (const [name, path] of Object.entries(expected)) {
    assert.equal(ADMIN_V3_ENDPOINTS[name as keyof typeof ADMIN_V3_ENDPOINTS], path, name)
  }
  for (const removed of ["listRemoteTargets", "setRemoteTarget", "removeRemoteTarget"]) {
    assert.equal(removed in ADMIN_V3_ENDPOINTS, false, removed)
  }
})

test("frontend source contains no Admin v4/v5 calls or RustFS runtime paths", () => {
  const roots = ["app", "components", "contexts", "hooks", "lib", "config", "types", "scripts"]
  const files: string[] = []
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const file = `${dir}/${entry.name}`
      if (entry.isDirectory()) walk(file)
      else if (/\.(ts|tsx|js|mjs|py)$/.test(entry.name)) files.push(file)
    }
  }
  for (const root of roots) walk(root)
  for (const file of files) {
    const source = fs.readFileSync(file, "utf8")
    if (!file.endsWith("scripts/package-release.py")) {
      assert.doesNotMatch(source, /\/rustfs\/(?:admin|console|api)/i, file)
    }
    assert.doesNotMatch(source, /\/openstor\/admin\/v[45]\b/i, file)
    assert.doesNotMatch(source, /RUSTFS_[A-Z_]+\b/, file)
    assert.doesNotMatch(source, /NEXT_PUBLIC_[A-Z_]+\b/, file)
  }
})

test("runtime clients await runtime bootstrap before constructing SDK clients", () => {
  const apiSource = fs.readFileSync("contexts/api-context.tsx", "utf8")
  const s3Source = fs.readFileSync("contexts/s3-context.tsx", "utf8")
  const stsSource = fs.readFileSync("lib/sts.ts", "utf8")
  assert.match(apiSource, /configManager\s*\.loadConfig\(\)\s*\.then\([\s\S]*new AwsClient/)
  assert.match(s3Source, /configManager\s*\.loadConfig\(\)\s*\.then\([\s\S]*new S3Client/)
  assert.match(stsSource, /DEFAULT_ASSUME_ROLE_SECONDS = 3600/)
  assert.doesNotMatch(stsSource, /43200/)
  assert.doesNotMatch(stsSource, /3600 \* 12/)
})
