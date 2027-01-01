import { sha256 } from "@noble/hashes/sha2.js"
import { AwsClient } from "@/lib/aws4fetch"
import { bytesToHex } from "@/lib/admin-crypto"
import { ADMIN_V3_ENDPOINTS } from "@/lib/admin-v3-client"
import type { SessionKind } from "@/lib/auth-session"

export interface TempCredentials {
  AccessKeyId?: string
  SecretAccessKey?: string
  SessionToken?: string
  Expiration?: Date | string
}

export interface SessionClassificationConfig {
  adminUrl: string
  region: string
}

function emptyPayloadHash(): string {
  return bytesToHex(sha256(new Uint8Array(0)))
}

export async function classifyNativeSessionKind(
  credentials: TempCredentials,
  config: SessionClassificationConfig,
  fetcher: typeof fetch = globalThis.fetch,
): Promise<SessionKind> {
  if (!credentials.AccessKeyId || !credentials.SecretAccessKey || !credentials.SessionToken) {
    return "unclassified"
  }
  try {
    const client = new AwsClient({
      accessKeyId: credentials.AccessKeyId,
      secretAccessKey: credentials.SecretAccessKey,
      sessionToken: credentials.SessionToken,
      region: config.region || "us-east-1",
      service: "s3",
    })
    const url = `${config.adminUrl.replace(/\/$/, "")}/openstor/admin/v3${ADMIN_V3_ENDPOINTS.selfCredentials}`
    const signed = await client.sign(url, {
      method: "GET",
      headers: {
        Accept: "application/json",
        "X-Amz-Content-Sha256": emptyPayloadHash(),
      },
    })
    const response = await fetcher(new Request(signed, { credentials: "omit" }))
    if (!response.ok) return "unclassified"
    const data = (await response.json()) as { kind?: unknown }
    if (data?.kind === "iam" || data?.kind === "service") return "iam"
    if (data?.kind === "root") return "root"
    return "unclassified"
  } catch {
    // Fail closed: an unclassified temporary session is memory-only and never receives root authority.
    return "unclassified"
  }
}
