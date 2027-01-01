import test from "node:test"
import assert from "node:assert/strict"
import { createServiceAccount, updateServiceAccount, type ServiceAccountAdmin } from "../../lib/service-account-api"

function adminRecorder() {
  const calls: Array<{ method: string; endpoint: string; body: unknown; options: unknown }> = []
  const admin = {
    async putEncryptedJson(endpoint: string, body: unknown, options: unknown) {
      calls.push({ method: "PUT", endpoint, body, options })
      return { credentials: { accessKey: "server-access", secretKey: "server-secret" } }
    },
    async postEncryptedJson(endpoint: string, body: unknown, options: unknown) {
      calls.push({ method: "POST", endpoint, body, options })
      return null
    },
  } as unknown as ServiceAccountAdmin
  return { admin, calls }
}

test("create sends only target, access, secret and policy to the Admin API", async () => {
  const { admin, calls } = adminRecorder()
  const result = await createServiceAccount(admin, {
    targetUser: "alice",
    accessKey: "service-access",
    secretKey: "service-secret",
    policy: '{"Version":"2012-10-17","Statement":[]}',
    name: "silently-discarded",
    description: "silently-discarded",
    expiration: "2030-01-01T00:00:00.000Z",
  })

  assert.deepEqual(calls, [
    {
      method: "PUT",
      endpoint: "/add-service-account",
      body: {
        accessKey: "service-access",
        secretKey: "service-secret",
        targetUser: "alice",
        policy: { Version: "2012-10-17", Statement: [] },
      },
      options: { response: "encrypted-json" },
    },
  ])
  assert.deepEqual(result, { accessKey: "server-access", secretKey: "server-secret" })
})

test("malformed policy JSON is rejected before any Admin request", async () => {
  const { admin, calls } = adminRecorder()
  await assert.rejects(
    createServiceAccount(admin, {
      accessKey: "service-access",
      secretKey: "service-secret",
      policy: "{not-json",
    }),
    /policy.*JSON/i,
  )
  assert.deepEqual(calls, [])
})

test("update sends only policy, secret and status to the Admin API", async () => {
  const { admin, calls } = adminRecorder()
  await updateServiceAccount(admin, "service-access", {
    newPolicy: '{"Version":"2012-10-17","Statement":[]}',
    newSecretKey: "replacement-secret",
    newStatus: "off",
    newName: "silently-discarded",
    newDescription: "silently-discarded",
    newExpiration: "2030-01-01T00:00:00.000Z",
  })

  assert.deepEqual(calls, [
    {
      method: "POST",
      endpoint: "/update-service-account",
      body: {
        newPolicy: { Version: "2012-10-17", Statement: [] },
        newSecretKey: "replacement-secret",
        newStatus: "off",
      },
      options: { params: { accessKey: "service-access" } },
    },
  ])
})
