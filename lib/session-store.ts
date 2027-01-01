import {
  isCompleteSessionRecord,
  isSameSession,
  isValidCredentials,
  type SessionCredentials,
  type SessionScope,
  type StoredSession,
} from "./auth-session"

export const SESSION_KEY_PREFIX = "openstor.console.session"
export const LEGACY_CREDENTIAL_KEYS = [
  "auth.credentials",
  "auth.permanent",
  "auth.isAdmin",
  "auth.oidcSession",
] as const
export const CONSOLE_SESSION_BASE_PATH = "/openstor/console"

// Root-derived and unclassified credentials are memory-only and reset on every document load.
let rootSession: StoredSession | null = null

function storageAvailable(storage: Storage | undefined): storage is Storage {
  return Boolean(storage)
}

export function sessionStorageKey(scope: SessionScope): string {
  const basePath = scope.basePath ?? CONSOLE_SESSION_BASE_PATH
  return [
    SESSION_KEY_PREFIX,
    encodeURIComponent(basePath),
    encodeURIComponent(scope.deploymentId),
    encodeURIComponent(scope.adminUrl),
    encodeURIComponent(scope.s3Url),
    encodeURIComponent(scope.stsUrl),
  ].join(":")
}

export function purgeLegacyCredentialKeys(storage: Storage | undefined): void {
  if (!storageAvailable(storage)) return
  for (const key of LEGACY_CREDENTIAL_KEYS) {
    try {
      storage.removeItem(key)
    } catch {
      // Ignore storage access errors; never revive legacy keys.
    }
  }
}

export function scopeMatches(session: StoredSession, scope: SessionScope): boolean {
  return (
    session.deploymentId === scope.deploymentId &&
    session.endpoints.adminUrl === scope.adminUrl &&
    session.endpoints.s3Url === scope.s3Url &&
    session.endpoints.stsUrl === scope.stsUrl
  )
}

export function saveSession(
  session: StoredSession,
  scope: SessionScope,
  storage: Storage | undefined = typeof sessionStorage === "undefined" ? undefined : sessionStorage,
  now = Date.now(),
): void {
  unlessValidSession(session, now)
  if (!scopeMatches(session, scope)) throw new Error("Session scope does not match runtime configuration")
  if (session.kind === "root" || session.kind === "unclassified") {
    rootSession = { ...session, endpoints: { ...session.endpoints } }
    if (storageAvailable(storage)) storage.removeItem(sessionStorageKey(scope))
    return
  }
  rootSession = null
  if (!storageAvailable(storage)) throw new Error("sessionStorage is unavailable for temporary session persistence")
  storage.setItem(sessionStorageKey(scope), JSON.stringify(session))
}

function unlessValidSession(session: StoredSession, now: number): void {
  if (!isCompleteSessionRecord(session) || !isValidCredentials(session, now)) {
    throw new Error("Malformed or expired session record")
  }
}

export function loadSession(
  scope: SessionScope,
  storage: Storage | undefined = typeof sessionStorage === "undefined" ? undefined : sessionStorage,
  now = Date.now(),
): StoredSession | null {
  if (rootSession) {
    if (
      scopeMatches(rootSession, scope) &&
      isValidCredentials(rootSession, now) &&
      (rootSession.kind === "root" || rootSession.kind === "unclassified") &&
      isCompleteSessionRecord(rootSession, rootSession.kind)
    ) {
      return rootSession
    }
    rootSession = null
  }
  if (!storageAvailable(storage)) return null
  const key = sessionStorageKey(scope)
  try {
    const staleKeys: string[] = []
    for (let index = 0; index < storage.length; index++) {
      const candidate = storage.key(index)
      if (candidate && candidate.startsWith(`${SESSION_KEY_PREFIX}:`) && candidate !== key) staleKeys.push(candidate)
    }
    for (const stale of staleKeys) storage.removeItem(stale)
  } catch {
    // Best-effort cleanup of stale deployment/endpoint scoped sessions.
  }
  let raw: string | null = null
  try {
    raw = storage.getItem(key)
  } catch {
    return null
  }
  if (!raw) return null
  try {
    const parsed: unknown = JSON.parse(raw)
    if (
      !isCompleteSessionRecord(parsed) ||
      (parsed.kind !== "iam" && parsed.kind !== "oidc") ||
      !scopeMatches(parsed, scope) ||
      !isValidCredentials(parsed, now)
    ) {
      storage.removeItem(key)
      return null
    }
    return parsed
  } catch {
    storage.removeItem(key)
    return null
  }
}

export function clearSession(
  scope: SessionScope,
  storage: Storage | undefined = typeof sessionStorage === "undefined" ? undefined : sessionStorage,
): void {
  rootSession = null
  if (!storageAvailable(storage)) return
  try {
    storage.removeItem(sessionStorageKey(scope))
  } catch {
    // Clearing best-effort storage must not prevent memory cleanup.
  }
}

export function currentSession(scope: SessionScope, storage?: Storage, now = Date.now()): StoredSession | null {
  return loadSession(scope, storage, now)
}

export function clearSessionIfCurrent(
  expected: StoredSession | SessionCredentials,
  scope: SessionScope,
  storage: Storage | undefined = typeof sessionStorage === "undefined" ? undefined : sessionStorage,
  now = Date.now(),
): boolean {
  // Match stored identity without rejecting already-expired records so timer
  // expiry, revocation cleanup and pageshow restore can all complete cleanup.
  void now
  // 1. Root/unclassified sessions live in memory (not sessionStorage).
  if (rootSession && scopeMatches(rootSession, scope) && isSameSession(rootSession, expected)) {
    rootSession = null
    return true
  }
  // 2. IAM/OIDC sessions in sessionStorage: remove ONLY the matching storage key
  // so an unrelated in-memory root session is never wiped.
  if (!storageAvailable(storage)) return false
  let raw: string | null = null
  try {
    raw = storage.getItem(sessionStorageKey(scope))
  } catch {
    return false
  }
  if (!raw) return false
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!isCompleteSessionRecord(parsed) || !scopeMatches(parsed, scope) || !isSameSession(parsed, expected)) {
      return false
    }
    storage.removeItem(sessionStorageKey(scope))
    return true
  } catch {
    return false
  }
}

export function clearRootSessionMemory(): void {
  rootSession = null
}

export function getRootSessionMemory(): StoredSession | null {
  return rootSession
}

export function isSessionCurrent(
  expected: StoredSession | SessionCredentials,
  scope: SessionScope,
  storage?: Storage,
  now = Date.now(),
): boolean {
  const current = loadSession(scope, storage, now)
  return Boolean(current && isSameSession(current, expected))
}

export function readSessionStorageSecrets(storage: Storage | undefined): string[] {
  if (!storageAvailable(storage)) return []
  const values: string[] = []
  for (let index = 0; index < storage.length; index++) {
    const key = storage.key(index)
    if (!key) continue
    const value = storage.getItem(key) ?? ""
    if (/SecretAccessKey|SessionToken|SecretKey/i.test(key) || /SecretAccessKey|SessionToken/.test(value)) {
      values.push(value)
    }
  }
  return values
}
