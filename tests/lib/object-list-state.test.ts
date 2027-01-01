import test from "node:test"
import assert from "node:assert/strict"
import {
  createObjectListScope,
  shouldResetObjectListSearch,
  resolveObjectListDisplayState,
  shouldApplyObjectListResponse,
  shouldResetObjectListPagination,
} from "../../lib/object-list-state"

test("resolveObjectListDisplayState distinguishes loading, empty, partial and filtered states", () => {
  assert.equal(
    resolveObjectListDisplayState({ searchTerm: "", filteredCount: 0, loadedCount: 0, hasMore: false, loading: true }),
    "loading",
  )
  assert.equal(
    resolveObjectListDisplayState({ searchTerm: "", filteredCount: 0, loadedCount: 0, hasMore: false, loading: false }),
    "empty",
  )
  assert.equal(
    resolveObjectListDisplayState({ searchTerm: "", filteredCount: 0, loadedCount: 10, hasMore: true, loading: false }),
    "partial",
  )
  assert.equal(
    resolveObjectListDisplayState({
      searchTerm: "x",
      filteredCount: 0,
      loadedCount: 10,
      hasMore: true,
      loading: false,
    }),
    "filtered-partial",
  )
  assert.equal(
    resolveObjectListDisplayState({
      searchTerm: "x",
      filteredCount: 0,
      loadedCount: 10,
      hasMore: false,
      loading: false,
    }),
    "filtered-empty",
  )
})

test("shouldResetObjectListSearch returns true only when the bucket or prefix changes", () => {
  const make = (bucket: string, prefix: string, pageSize = 25) => createObjectListScope({ bucket, prefix, pageSize })
  assert.equal(shouldResetObjectListSearch(make("bucket-a", ""), make("bucket-a", "folder/")), true)
  assert.equal(shouldResetObjectListSearch(make("bucket-a", "folder/"), make("bucket-b", "folder/")), true)
  assert.equal(shouldResetObjectListSearch(make("bucket-a", "folder/"), make("bucket-a", "folder/", 50)), false)
})

test("pagination resets only when the listing scope changes", () => {
  const scope = createObjectListScope({ bucket: "bucket-a", prefix: "folder/", pageSize: 25 })
  assert.equal(shouldResetObjectListPagination(scope, { ...scope }), false)
  assert.equal(shouldResetObjectListPagination(scope, { ...scope, prefix: "" }), true)
  assert.equal(shouldResetObjectListPagination(scope, { ...scope, bucket: "bucket-b" }), true)
})

test("stale list responses are rejected", () => {
  const scope = createObjectListScope({ bucket: "bucket-a", prefix: "", pageSize: 25 })
  assert.equal(
    shouldApplyObjectListResponse({ requestId: 2, activeRequestId: 3, requestScope: scope, activeScope: scope }),
    false,
  )
  assert.equal(
    shouldApplyObjectListResponse({
      requestId: 3,
      activeRequestId: 3,
      requestScope: scope,
      activeScope: { ...scope, prefix: "other/" },
    }),
    false,
  )
  assert.equal(
    shouldApplyObjectListResponse({ requestId: 3, activeRequestId: 3, requestScope: scope, activeScope: scope }),
    true,
  )
})
