"use client"

import { useCallback } from "react"
import {
  CreateBucketCommand,
  DeleteBucketCommand,
  GetBucketLifecycleConfigurationCommand,
  GetBucketPolicyCommand,
  GetBucketPolicyStatusCommand,
  GetBucketTaggingCommand,
  GetBucketVersioningCommand,
  GetObjectLockConfigurationCommand,
  GetObjectRetentionCommand,
  HeadBucketCommand,
  type ListBucketsCommandOutput,
  PutBucketLifecycleConfigurationCommand,
  PutBucketPolicyCommand,
  PutBucketTaggingCommand,
  PutBucketVersioningCommand,
  PutObjectLockConfigurationCommand,
  PutObjectRetentionCommand,
  DeleteBucketTaggingCommand,
  DeleteBucketLifecycleCommand,
  DeleteBucketPolicyCommand,
  BucketVersioningStatus,
  type S3Client,
} from "@aws-sdk/client-s3"
import { useS3 } from "@/contexts/s3-context"
import { useAdmin } from "@/contexts/api-context"
import { ADMIN_V3_ENDPOINTS } from "@/lib/admin-v3-client"
import { buildBucketQuotaPayload, type BucketQuotaPayload } from "@/lib/bucket-quota"
import { listAllBuckets } from "@/lib/list-all-buckets"
import { getBucketNameError } from "@/lib/bucket-name"

const BUCKETS_CACHE_DURATION = 10000
let listBucketsCache: ListBucketsCommandOutput | null = null
let listBucketsCacheTime = 0
let listBucketsPromise: Promise<ListBucketsCommandOutput> | null = null
let listBucketsClient: S3Client | null = null

const invalidateBucketsCache = () => {
  listBucketsCache = null
  listBucketsCacheTime = 0
}

const ensureBucketsClient = (client: S3Client) => {
  if (listBucketsClient !== client) {
    listBucketsClient = client
    listBucketsCache = null
    listBucketsCacheTime = 0
    listBucketsPromise = null
  }
}

export function useBucket() {
  const client = useS3()
  const admin = useAdmin()

  const listBuckets = useCallback(
    async (options?: { force?: boolean }) => {
      ensureBucketsClient(client)
      if (options?.force) invalidateBucketsCache()
      const now = Date.now()
      if (!options?.force && listBucketsCache && now - listBucketsCacheTime < BUCKETS_CACHE_DURATION) {
        return listBucketsCache
      }
      if (listBucketsPromise) return listBucketsPromise
      const request = listAllBuckets((command) => client.send(command))
      listBucketsPromise = request
      try {
        const result = await request
        if (listBucketsClient === client && listBucketsPromise === request) {
          listBucketsCache = result
          listBucketsCacheTime = Date.now()
        }
        return result
      } finally {
        if (listBucketsPromise === request) listBucketsPromise = null
      }
    },
    [client],
  )

  const createBucket = useCallback(
    async (params: { Bucket: string; ObjectLockEnabledForBucket?: boolean }) => {
      const nameError = getBucketNameError(params.Bucket)
      if (nameError) throw new Error(nameError)
      const result = await client.send(new CreateBucketCommand({ ...params, Bucket: params.Bucket.trim() }))
      invalidateBucketsCache()
      return result
    },
    [client],
  )

  const headBucket = useCallback(
    async (bucket: string) => client.send(new HeadBucketCommand({ Bucket: bucket })),
    [client],
  )

  const deleteBucket = useCallback(
    async (bucket: string) => {
      const result = await client.send(new DeleteBucketCommand({ Bucket: bucket }))
      invalidateBucketsCache()
      return result
    },
    [client],
  )

  const getBucketTagging = useCallback(
    async (bucket: string) => client.send(new GetBucketTaggingCommand({ Bucket: bucket })),
    [client],
  )
  const putBucketTagging = useCallback(
    async (bucket: string, tagging: unknown) =>
      client.send(new PutBucketTaggingCommand({ Bucket: bucket, Tagging: tagging as never })),
    [client],
  )
  const deleteBucketTagging = useCallback(
    async (bucket: string) => client.send(new DeleteBucketTaggingCommand({ Bucket: bucket })),
    [client],
  )

  const putBucketVersioning = useCallback(
    async (bucket: string, status: string) =>
      client.send(
        new PutBucketVersioningCommand({
          Bucket: bucket,
          VersioningConfiguration: {
            Status: status === "Enabled" ? BucketVersioningStatus.Enabled : BucketVersioningStatus.Suspended,
          },
        }),
      ),
    [client],
  )
  const getBucketVersioning = useCallback(
    async (bucket: string) => client.send(new GetBucketVersioningCommand({ Bucket: bucket })),
    [client],
  )

  const getBucketPolicy = useCallback(
    async (bucket: string) => client.send(new GetBucketPolicyCommand({ Bucket: bucket })),
    [client],
  )
  const getBucketPolicyStatus = useCallback(
    async (bucket: string) => client.send(new GetBucketPolicyStatusCommand({ Bucket: bucket })),
    [client],
  )
  const putBucketPolicy = useCallback(
    async (bucket: string, policy: string) =>
      client.send(new PutBucketPolicyCommand({ Bucket: bucket, Policy: policy })),
    [client],
  )
  const deleteBucketPolicy = useCallback(
    async (bucket: string) => client.send(new DeleteBucketPolicyCommand({ Bucket: bucket })),
    [client],
  )

  const getObjectLockConfiguration = useCallback(
    async (bucket: string) => client.send(new GetObjectLockConfigurationCommand({ Bucket: bucket })),
    [client],
  )
  const putObjectLockConfiguration = useCallback(
    async (bucket: string, objectLockConfiguration: unknown) =>
      client.send(
        new PutObjectLockConfigurationCommand({
          Bucket: bucket,
          ObjectLockConfiguration: objectLockConfiguration as never,
        }),
      ),
    [client],
  )
  const getBucketLifecycleConfiguration = useCallback(
    async (bucket: string) => client.send(new GetBucketLifecycleConfigurationCommand({ Bucket: bucket })),
    [client],
  )
  const putBucketLifecycleConfiguration = useCallback(
    async (bucket: string, lifecycleConfiguration: unknown) =>
      client.send(
        new PutBucketLifecycleConfigurationCommand({
          Bucket: bucket,
          LifecycleConfiguration: lifecycleConfiguration as never,
        }),
      ),
    [client],
  )
  const deleteBucketLifecycle = useCallback(
    async (bucket: string) => client.send(new DeleteBucketLifecycleCommand({ Bucket: bucket })),
    [client],
  )
  const putObjectRetention = useCallback(
    async (bucket: string, key: string, retention: unknown) =>
      client.send(new PutObjectRetentionCommand({ Bucket: bucket, Key: key, Retention: retention as never })),
    [client],
  )
  const getObjectRetention = useCallback(
    async (bucket: string, key: string) => client.send(new GetObjectRetentionCommand({ Bucket: bucket, Key: key })),
    [client],
  )

  const getBucketQuota = useCallback(
    async (bucket: string) =>
      admin.getJson(ADMIN_V3_ENDPOINTS.getBucketQuota, { params: { bucket }, suppress403Redirect: true }),
    [admin],
  )
  const putBucketQuota = useCallback(
    async (bucket: string, quota: BucketQuotaPayload) =>
      admin.putJson(ADMIN_V3_ENDPOINTS.setBucketQuota, quota, { params: { bucket } }),
    [admin],
  )
  const deleteBucketQuota = useCallback(
    async (bucket: string) =>
      admin.putJson(ADMIN_V3_ENDPOINTS.setBucketQuota, buildBucketQuotaPayload(0, "hard"), { params: { bucket } }),
    [admin],
  )

  return {
    listBuckets,
    createBucket,
    headBucket,
    deleteBucket,
    getBucketTagging,
    putBucketTagging,
    deleteBucketTagging,
    putBucketVersioning,
    getBucketVersioning,
    getBucketPolicy,
    getBucketPolicyStatus,
    putBucketPolicy,
    deleteBucketPolicy,
    getObjectLockConfiguration,
    putObjectLockConfiguration,
    getBucketLifecycleConfiguration,
    putBucketLifecycleConfiguration,
    deleteBucketLifecycle,
    putObjectRetention,
    getObjectRetention,
    getBucketQuota,
    putBucketQuota,
    deleteBucketQuota,
  }
}
