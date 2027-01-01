import test from "node:test"
import assert from "node:assert/strict"
import { mutateGroupRelationship, replacePolicyBindings } from "../../lib/admin-iam"
import { loadRuntimeConfig, resetRuntimeConfigForTests } from "../../lib/runtime-config"
import type { AdminV3Client } from "../../lib/admin-v3-client"

interface Call {
  method: string
  path: string
  body?: unknown
  options?: unknown
}

function createFakeAdmin(handlers?: { getJson?: (path: string, options?: unknown) => Promise<unknown> }) {
  const calls: Call[] = []
  const admin = {
    async getJson(path: string, options?: unknown) {
      calls.push({ method: "GET", path, options })
      if (handlers?.getJson) return handlers.getJson(path, options)
      return {}
    },
    async putJson(path: string, body: unknown, options?: unknown) {
      calls.push({ method: "PUT", path, body, options })
      return { ok: true }
    },
    async putEncryptedJson(path: string, body: unknown, options?: unknown) {
      calls.push({ method: "PUT_ENC", path, body, options })
      return null
    },
    async deleteJson(path: string, options?: unknown) {
      calls.push({ method: "DELETE", path, options })
      return {}
    },
  } as unknown as AdminV3Client
  return { admin, calls }
}

async function seedRuntimeCapabilities(distributedErasure: boolean) {
  resetRuntimeConfigForTests()
  await loadRuntimeConfig(async () =>
    Response.json({
      adminUrl: "https://console.example.com:9001",
      s3Url: "https://s3.example.com:9000",
      stsUrl: "https://s3.example.com:9000",
      sessionDurationSeconds: 3600,
      deploymentId: "deploy-1",
      region: "us-east-1",
      version: "RELEASE.2026-12-31T00-00-00Z",
      capabilities: { distributedErasure },
    }),
  )
}

test("Distributed Erasure uses classic non-CAS Admin endpoints for policy bindings and group deletion", async () => {
  await seedRuntimeCapabilities(true)
  try {
    const { admin, calls } = createFakeAdmin()

    const userBinding = await replacePolicyBindings(admin, "user", "alice", ["writeonly", "readonly", "readonly"])
    assert.deepEqual(userBinding, {
      kind: "user",
      target: "alice",
      policies: ["readonly", "writeonly"],
      revision: "",
      conditional: false,
    })

    await replacePolicyBindings(admin, "group", "devs", [])
    await mutateGroupRelationship(admin, "group.delete", "devs")
    await mutateGroupRelationship(admin, "group.add-members", "devs", ["alice"])

    assert.deepEqual(calls, [
      {
        method: "PUT",
        path: "/set-user-or-group-policy",
        body: {},
        options: { params: { policyName: "readonly,writeonly", userOrGroup: "alice", isGroup: "false" } },
      },
      {
        method: "PUT",
        path: "/set-user-or-group-policy",
        body: {},
        options: { params: { policyName: "", userOrGroup: "devs", isGroup: "true" } },
      },
      {
        method: "PUT",
        path: "/update-group-members",
        body: { group: "devs", members: [], isRemove: true },
        options: undefined,
      },
      {
        method: "PUT",
        path: "/update-group-members",
        body: { group: "devs", members: ["alice"], isRemove: false },
        options: undefined,
      },
    ])
  } finally {
    resetRuntimeConfigForTests()
  }
})

test("non-distributed topologies retain conditional CAS IAM endpoints", async () => {
  await seedRuntimeCapabilities(false)
  try {
    const rev = "a".repeat(64)
    const expiresAt = "2026-12-31T12:00:00Z"
    const { admin, calls } = createFakeAdmin({
      async getJson(path) {
        if (path === "/iam-policy-bindings") {
          return { kind: "user", target: "alice", policies: [], revision: rev, conditional: true }
        }
        if (path === "/iam-relationships") {
          return { kind: "group", target: "devs", state: "enabled", revision: rev, expiresAt, affectedAccessKeys: [] }
        }
        return {}
      },
    })

    await replacePolicyBindings(admin, "user", "alice", ["readonly"])
    await mutateGroupRelationship(admin, "group.delete", "devs")

    assert.deepEqual(calls, [
      {
        method: "GET",
        path: "/iam-policy-bindings",
        options: { params: { kind: "user", target: "alice" } },
      },
      {
        method: "PUT",
        path: "/iam-policy-bindings",
        body: { policies: ["readonly"] },
        options: { params: { kind: "user", target: "alice" }, headers: { "X-OpenStor-IAM-If-Match": rev } },
      },
      {
        method: "GET",
        path: "/iam-relationships",
        options: { params: { kind: "group", target: "devs" } },
      },
      {
        method: "PUT",
        path: "/iam-relationship-groups",
        body: { action: "group.delete", target: "devs" },
        options: {
          params: { kind: "group", target: "devs" },
          headers: { "X-OpenStor-IAM-Impact-If-Match": rev, "X-OpenStor-IAM-Impact-Expires": expiresAt },
        },
      },
    ])
  } finally {
    resetRuntimeConfigForTests()
  }
})

test("replacePolicyBindings with expectedRevision sends original If-Match without refreshing revision", async () => {
  const { admin, calls } = createFakeAdmin()
  const originalRev = "1".repeat(64)
  await replacePolicyBindings(admin, "user", "alice", ["audit"], {
    distributedErasure: false,
    expectedRevision: originalRev,
  })
  assert.equal(calls.length, 1)
  assert.equal(calls[0].method, "PUT")
  assert.equal(calls[0].path, "/iam-policy-bindings")
  assert.deepEqual((calls[0].options as { headers?: Record<string, string> } | undefined)?.headers, {
    "X-OpenStor-IAM-If-Match": originalRev,
  })
})
