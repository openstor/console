import test from "node:test"
import assert from "node:assert/strict"
import {
  capabilityCheckGroups,
  hasConsoleCapability,
  nonConditionalListBucketContext,
} from "../../lib/permission-capabilities"
import type { ConsolePolicy } from "../../lib/console-policy-parser"

const putOnlyPolicy: ConsolePolicy = {
  Version: "2012-10-17",
  Statement: [
    { Effect: "Allow", Action: ["s3:PutObject", "s3:GetObject", "s3:DeleteObject"], Resource: ["arn:aws:s3:::dest/*"] },
  ],
}
const putAndListPolicy: ConsolePolicy = {
  Version: "2012-10-17",
  Statement: [
    { Effect: "Allow", Action: ["s3:PutObject", "s3:GetObject", "s3:DeleteObject"], Resource: ["arn:aws:s3:::dest/*"] },
    { Effect: "Allow", Action: ["s3:ListBucket"], Resource: ["arn:aws:s3:::dest"] },
  ],
}

test("nonConditionalListBucketContext only requests ListBucket when conditionalWrites is false", () => {
  assert.equal(
    nonConditionalListBucketContext("objects.transferDestination", { bucket: "dest", conditionalWrites: true }),
    null,
  )
  assert.equal(nonConditionalListBucketContext("objects.transferDestination", { bucket: "dest" }), null)
  assert.deepEqual(
    nonConditionalListBucketContext("objects.transferDestination", { bucket: "dest", conditionalWrites: false }),
    {
      bucket: "dest",
    },
  )
  assert.deepEqual(
    nonConditionalListBucketContext("objects.rename", { bucket: "dest", objectKey: "a", conditionalWrites: false }),
    {
      bucket: "dest",
    },
  )
  assert.equal(nonConditionalListBucketContext("objects.copy", { bucket: "dest", conditionalWrites: false }), null)
})

test("transferDestination and rename permission checks require destination ListBucket on non-conditional topologies", () => {
  for (const cap of ["objects.transferDestination", "objects.rename"] as const) {
    const ctx = { bucket: "dest", objectKey: "src", targetObjectKey: "dst", conditionalWrites: false }
    const groups = capabilityCheckGroups(cap, ctx)
    const listChecks = groups.flatMap((g) => g.checks).filter((c) => c.action === "s3:ListBucket")
    assert.equal(listChecks.length, 1)
    assert.equal(listChecks[0].context?.bucket, "dest")
    assert.equal(listChecks[0].context?.objectKey, undefined)

    const atomicGroups = capabilityCheckGroups(cap, { ...ctx, conditionalWrites: true })
    assert.equal(
      atomicGroups.flatMap((g) => g.checks).some((c) => c.action === "s3:ListBucket"),
      false,
    )

    assert.equal(hasConsoleCapability(putOnlyPolicy, cap, { ...ctx, conditionalWrites: true }), true)
    assert.equal(hasConsoleCapability(putOnlyPolicy, cap, ctx), false)
    assert.equal(hasConsoleCapability(putAndListPolicy, cap, ctx), true)
  }
})

test("non-conditional capability aligns with ListObjectsV2 absence proof contract for leading-slash keys", () => {
  // ListBucket is required to prove absence on missing keys (403 is never treated as absent).
  const ctx = { bucket: "dest", objectKey: "/fresh.txt", conditionalWrites: false }
  assert.equal(hasConsoleCapability(putOnlyPolicy, "objects.transferDestination", ctx), false)
  assert.equal(hasConsoleCapability(putAndListPolicy, "objects.transferDestination", ctx), true)
})
