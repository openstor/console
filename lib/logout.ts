import { sha256 } from "@noble/hashes/sha2.js"
import { AwsClient } from "@/lib/aws4fetch"
import { bytesToHex } from "@/lib/admin-crypto"
import { ADMIN_V3_ENDPOINTS } from "@/lib/admin-v3-client"
import type { SiteConfig } from "@/types/config"
import type { StoredSession } from "@/lib/auth-session"

export interface LogoutOutcome {
  revoked: boolean
  skipped?: boolean
  error?: string
}

export const LOGOUT_REVOCATION_NOTICE_KEY = "openstor.console.logout-revocation-notice"

type LogoutNoticeStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">

function defaultNoticeStorage(): LogoutNoticeStorage | undefined {
  return typeof sessionStorage === "undefined" ? undefined : sessionStorage
}

/** Persist only a non-secret outcome so a full-document login redirect cannot erase it. */
export function preserveLogoutRevocationNotice(
  outcome: LogoutOutcome,
  storage: LogoutNoticeStorage | undefined = defaultNoticeStorage(),
): void {
  if (!storage) return
  try {
    if (outcome.revoked || outcome.skipped) storage.removeItem(LOGOUT_REVOCATION_NOTICE_KEY)
    else storage.setItem(LOGOUT_REVOCATION_NOTICE_KEY, JSON.stringify({ revoked: false }))
  } catch {
    // Storage failure must never block local session cleanup.
  }
}

export function consumeLogoutRevocationNotice(
  storage: LogoutNoticeStorage | undefined = defaultNoticeStorage(),
): LogoutOutcome | null {
  if (!storage) return null
  try {
    const raw = storage.getItem(LOGOUT_REVOCATION_NOTICE_KEY)
    storage.removeItem(LOGOUT_REVOCATION_NOTICE_KEY)
    if (!raw) return null
    const value: unknown = JSON.parse(raw)
    if (!value || typeof value !== "object" || (value as { revoked?: unknown }).revoked !== false) return null
    return { revoked: false }
  } catch {
    return null
  }
}

function emptyPayloadHash(): string {
  return bytesToHex(sha256(new Uint8Array(0)))
}

export async function revokeSelfSession(
  session: StoredSession,
  config: SiteConfig,
  fetcher: typeof fetch = globalThis.fetch,
  now = Date.now(),
): Promise<LogoutOutcome> {
  const expiration = Date.parse(session.Expiration ?? "")
  if (!Number.isFinite(expiration) || expiration <= now) {
    return { revoked: false, skipped: true, error: "Session already expired; server expiry is the final bound" }
  }
  if (!session.AccessKeyId || !session.SecretAccessKey || !session.SessionToken) {
    return { revoked: false, error: "Session credentials are incomplete" }
  }
  try {
    const client = new AwsClient({
      accessKeyId: session.AccessKeyId,
      secretAccessKey: session.SecretAccessKey,
      sessionToken: session.SessionToken,
      region: config.s3.region || "us-east-1",
      service: "s3",
    })
    const url = `${config.adminUrl.replace(/\/$/, "")}/openstor/admin/v3${ADMIN_V3_ENDPOINTS.revokeTokensSelf}`
    const signedRequest = await client.sign(url, {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
        "X-Amz-Content-Sha256": emptyPayloadHash(),
      },
    })
    const response = await fetcher(new Request(signedRequest, { credentials: "omit" }))
    if (!response.ok) {
      return {
        revoked: false,
        error: `Server rejected session revocation (${response.status})`,
      }
    }
    return { revoked: true }
  } catch (error) {
    return {
      revoked: false,
      error: error instanceof Error ? error.message : "Session revocation failed",
    }
  }
}
