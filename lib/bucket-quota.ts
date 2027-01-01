export type BucketQuotaType = "hard" | "fifo"

export interface BucketQuotaPayload {
  quota: number
  quotatype: BucketQuotaType
}

export interface BucketQuotaInfo {
  quota: number | null
  quotatype?: string
  size?: number
}

export function buildBucketQuotaPayload(quota: number, quotatype: BucketQuotaType = "hard"): BucketQuotaPayload {
  return { quota, quotatype }
}

export function resolveBucketQuotaUsage(
  quotaInfo: BucketQuotaInfo | null | undefined,
  fallbackSizeBytes?: number,
): { sizeBytes: number; percent: number } | null {
  const quota = quotaInfo?.quota
  if (typeof quota !== "number" || !Number.isFinite(quota) || quota <= 0) return null
  const sizeBytes =
    typeof quotaInfo?.size === "number" && Number.isFinite(quotaInfo.size) && quotaInfo.size >= 0
      ? quotaInfo.size
      : typeof fallbackSizeBytes === "number" && Number.isFinite(fallbackSizeBytes) && fallbackSizeBytes >= 0
        ? fallbackSizeBytes
        : undefined
  if (sizeBytes === undefined) return null
  return {
    sizeBytes,
    percent: (sizeBytes / quota) * 100,
  }
}

const QUOTA_UNIT_FACTORS: Record<string, number> = {
  B: 1,
  KiB: 1024,
  MiB: 1024 ** 2,
  GiB: 1024 ** 3,
  TiB: 1024 ** 4,
  PiB: 1024 ** 5,
}

/** Parse a positive safe-integer byte quantity from form inputs; returns null on invalid input. */
export function parseQuotaBytes(sizeValue: string, unit: string): number | null {
  const factor = QUOTA_UNIT_FACTORS[unit]
  if (!factor) return null
  const trimmed = sizeValue.trim()
  if (!trimmed) return null
  const amount = Number(trimmed)
  if (!Number.isFinite(amount) || amount <= 0) return null
  const bytes = amount * factor
  if (!Number.isSafeInteger(bytes) || bytes <= 0) return null
  return bytes
}

/**
 * Format byte quota for the MiB/GiB/TiB/PiB unit controls without lossy rounding.
 * Uses an exact larger unit when divisible; otherwise returns an exact decimal
 * MiB string (division by 2^20 is exact in IEEE-754) that round-trips via parseQuotaBytes.
 */
export function formatQuotaFormFields(quotaBytes: number): { size: string; unit: string } {
  const candidates: Array<{ unit: string; factor: number }> = [
    { unit: "PiB", factor: 1024 ** 5 },
    { unit: "TiB", factor: 1024 ** 4 },
    { unit: "GiB", factor: 1024 ** 3 },
    { unit: "MiB", factor: 1024 ** 2 },
  ]
  if (Number.isSafeInteger(quotaBytes) && quotaBytes > 0) {
    for (const c of candidates) {
      if (quotaBytes % c.factor === 0) {
        return { size: String(quotaBytes / c.factor), unit: c.unit }
      }
    }
    return { size: String(quotaBytes / 1024 ** 2), unit: "MiB" }
  }
  return { size: "1", unit: "GiB" }
}
