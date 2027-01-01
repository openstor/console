import { ADMIN_V3_ENDPOINTS, type AdminV3Client } from "./admin-v3-client"

export type ServiceAccountAdmin = Pick<AdminV3Client, "putEncryptedJson" | "postEncryptedJson">

export interface ServiceAccountCredentials {
  accessKey?: string
  secretKey?: string
}

function parsePolicy(value: unknown): Record<string, unknown> | null {
  if (value == null || (typeof value === "string" && !value.trim())) return null
  const invalid = () => new Error("Service account policy must be valid JSON")
  if (typeof value === "string") {
    let parsed: unknown
    try {
      parsed = JSON.parse(value)
    } catch {
      throw invalid()
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw invalid()
    return parsed as Record<string, unknown>
  }
  if (typeof value !== "object" || Array.isArray(value)) throw invalid()
  return value as Record<string, unknown>
}

export async function createServiceAccount(
  admin: ServiceAccountAdmin,
  data: Record<string, unknown>,
): Promise<ServiceAccountCredentials> {
  const policy = parsePolicy(data.policy)
  const body = {
    accessKey: data.accessKey,
    secretKey: data.secretKey,
    ...(typeof data.targetUser === "string" && data.targetUser ? { targetUser: data.targetUser } : {}),
    ...(policy ? { policy } : {}),
  }
  const response = await admin.putEncryptedJson<{
    credentials?: { accessKey?: string; secretKey?: string }
  }>(ADMIN_V3_ENDPOINTS.addServiceAccount, body, { response: "encrypted-json" })
  return {
    accessKey: response?.credentials?.accessKey ?? (typeof data.accessKey === "string" ? data.accessKey : undefined),
    secretKey: response?.credentials?.secretKey ?? (typeof data.secretKey === "string" ? data.secretKey : undefined),
  }
}

export async function updateServiceAccount(
  admin: ServiceAccountAdmin,
  accessKey: string,
  data: Record<string, unknown>,
): Promise<void> {
  const policy = parsePolicy(data.newPolicy)
  const body: Record<string, unknown> = {}
  if (policy) body.newPolicy = policy
  if (typeof data.newSecretKey === "string" && data.newSecretKey) body.newSecretKey = data.newSecretKey
  if (typeof data.newStatus === "string" && data.newStatus) body.newStatus = data.newStatus
  await admin.postEncryptedJson(ADMIN_V3_ENDPOINTS.updateServiceAccount, body, {
    params: { accessKey },
  })
}
