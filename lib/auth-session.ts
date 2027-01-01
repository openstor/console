export interface SessionCredentials {
  AccessKeyId?: string
  SecretAccessKey?: string
  SessionToken?: string
  Expiration?: string
}

export type SessionKind = "root" | "iam" | "oidc" | "unclassified"

export interface SessionEndpoints {
  adminUrl: string
  s3Url: string
  stsUrl: string
}

export interface StoredSession extends SessionCredentials {
  kind: SessionKind
  deploymentId: string
  endpoints: SessionEndpoints
}

export interface SessionScope {
  deploymentId: string
  adminUrl: string
  s3Url: string
  stsUrl: string
  basePath?: string
}

export function getSessionExpiration(credentials: SessionCredentials | undefined): number | undefined {
  if (
    !credentials?.AccessKeyId ||
    !credentials.SecretAccessKey ||
    !credentials.SessionToken ||
    !credentials.Expiration
  ) {
    return undefined
  }
  const expiration = Date.parse(credentials.Expiration)
  return Number.isFinite(expiration) ? expiration : undefined
}

export function isValidCredentials(credentials: SessionCredentials | undefined, now = Date.now()): boolean {
  const expiration = getSessionExpiration(credentials)
  return expiration !== undefined && expiration > now
}

export function isSameSession(
  current: SessionCredentials | StoredSession | undefined,
  expected: SessionCredentials | StoredSession,
): boolean {
  if (
    !current?.AccessKeyId ||
    current.AccessKeyId !== expected.AccessKeyId ||
    current.SecretAccessKey !== expected.SecretAccessKey ||
    current.SessionToken !== expected.SessionToken ||
    current.Expiration !== expected.Expiration
  ) {
    return false
  }
  if ("kind" in expected || "kind" in current) {
    const a = current as StoredSession
    const b = expected as StoredSession
    return (
      a.kind === b.kind &&
      a.deploymentId === b.deploymentId &&
      a.endpoints?.adminUrl === b.endpoints?.adminUrl &&
      a.endpoints?.s3Url === b.endpoints?.s3Url &&
      a.endpoints?.stsUrl === b.endpoints?.stsUrl
    )
  }
  return true
}

export function isSessionError(code: string | undefined): boolean {
  return ["invalidaccesskeyid", "expiredtoken"].includes(code?.toLowerCase() ?? "")
}

export function isCompleteSessionRecord(value: unknown, expectedKind?: SessionKind): value is StoredSession {
  if (!value || typeof value !== "object") return false
  const record = value as Partial<StoredSession> & Record<string, unknown>
  if (typeof record.kind !== "string" || !["root", "iam", "oidc", "unclassified"].includes(record.kind)) return false
  if (expectedKind && record.kind !== expectedKind) return false
  if (typeof record.AccessKeyId !== "string" || !record.AccessKeyId) return false
  if (typeof record.SecretAccessKey !== "string" || !record.SecretAccessKey) return false
  if (typeof record.SessionToken !== "string" || !record.SessionToken) return false
  if (typeof record.Expiration !== "string" || !Number.isFinite(Date.parse(record.Expiration))) return false
  if (typeof record.deploymentId !== "string" || !record.deploymentId) return false
  const endpoints = record.endpoints as Partial<SessionEndpoints> | undefined
  if (
    !endpoints ||
    typeof endpoints.adminUrl !== "string" ||
    typeof endpoints.s3Url !== "string" ||
    typeof endpoints.stsUrl !== "string"
  ) {
    return false
  }
  return true
}
