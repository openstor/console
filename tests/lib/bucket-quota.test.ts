import test from "node:test"
import assert from "node:assert/strict"
import {
  buildBucketQuotaPayload,
  formatQuotaFormFields,
  parseQuotaBytes,
  resolveBucketQuotaUsage,
} from "../../lib/bucket-quota"

test("buildBucketQuotaPayload uses OpenStor admin.BucketQuota JSON contract", () => {
  const hard = buildBucketQuotaPayload(1024 * 1024 * 1024)
  assert.deepEqual(hard, { quota: 1024 * 1024 * 1024, quotatype: "hard" })
  assert.equal("quota_type" in hard, false)

  const cleared = buildBucketQuotaPayload(0, "hard")
  assert.deepEqual(cleared, { quota: 0, quotatype: "hard" })
})

test("resolveBucketQuotaUsage avoids NaN% when get-bucket-quota omits size", () => {
  assert.equal(resolveBucketQuotaUsage({ quota: 1024, quotatype: "hard" }), null)
  assert.equal(resolveBucketQuotaUsage({ quota: 1024, size: Number.NaN }), null)
  assert.equal(resolveBucketQuotaUsage({ quota: 0, size: 100 }), null)
  assert.equal(resolveBucketQuotaUsage({ quota: null, size: 100 }), null)
})

test("resolveBucketQuotaUsage uses real bucket size from AccountInfo when available", () => {
  assert.deepEqual(resolveBucketQuotaUsage({ quota: 1000, quotatype: "hard" }, 250), {
    sizeBytes: 250,
    percent: 25,
  })
  assert.deepEqual(resolveBucketQuotaUsage({ quota: 1000, quotatype: "hard" }, 0), {
    sizeBytes: 0,
    percent: 0,
  })
  assert.deepEqual(resolveBucketQuotaUsage({ quota: 1000, size: 500 }, 250), {
    sizeBytes: 500,
    percent: 50,
  })
})

test("parseQuotaBytes rejects empty, zero, negative, non-integer-byte and non-finite values", () => {
  for (const bad of ["", "   ", "0", "-5", "abc", "NaN", "Infinity", "1e400"]) {
    assert.equal(parseQuotaBytes(bad, "GiB"), null, `expected null for ${bad}`)
  }
  assert.equal(parseQuotaBytes("0.1", "B"), null)
  assert.equal(parseQuotaBytes("1.5", "GiB"), 1610612736)
  assert.equal(parseQuotaBytes("10", "MiB"), 10485760)
})

test("formatQuotaFormFields round-trips bytes losslessly through MiB/GiB/TiB/PiB options", () => {
  for (const bytes of [1610612736, 1073741824, 10485760, 12345, 1536, 1, Number.MAX_SAFE_INTEGER, 8589934592000]) {
    const fields = formatQuotaFormFields(bytes)
    assert.ok(["MiB", "GiB", "TiB", "PiB"].includes(fields.unit), fields.unit)
    assert.equal(
      parseQuotaBytes(fields.size, fields.unit),
      bytes,
      `round-trip failed for ${bytes} -> ${fields.size} ${fields.unit}`,
    )
  }
})
